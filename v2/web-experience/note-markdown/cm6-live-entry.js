/*
 * Qisi Notes Live-Preview Editor Bundle Entry (MIT)
 * Built on:
 *   - CodeMirror 6 (@codemirror/state, @codemirror/view, @codemirror/commands, @codemirror/language, @codemirror/lang-markdown) - MIT
 *   - Lezer Markdown (@lezer/markdown, @lezer/common, @lezer/highlight) - MIT
 *   - Live-preview decoration & cursor/IME patterns adapted from:
 *       magarcia/silkdown (MIT) & blueberrycongee/codemirror-live-markdown (MIT)
 */
import {
  Compartment,
  EditorSelection,
  EditorState,
  Prec,
  StateEffect,
  StateField,
  Transaction,
} from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  keymap,
  placeholder as cmPlaceholder,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { syntaxTree } from '@codemirror/language';
import {
  deleteMarkupBackward,
  insertNewlineContinueMarkup,
  markdown,
  markdownLanguage,
} from '@codemirror/lang-markdown';

const setDragSelecting = StateEffect.define();
const syncAfterCompose = StateEffect.define();
const setEditorFocused = StateEffect.define();

const dragSelectingField = StateField.define({
  create: () => false,
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(setDragSelecting)) return !!e.value;
    }
    return value;
  },
});

const focusedField = StateField.define({
  create: () => false,
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(setEditorFocused)) return !!e.value;
    }
    return value;
  },
});

const HIDE = Decoration.replace({});
const MUTED_MARK = Decoration.mark({ class: 'qisi-md-mark' });
const STRONG_MARK = Decoration.mark({ class: 'qisi-md-strong' });
const EM_MARK = Decoration.mark({ class: 'qisi-md-em' });
const CODE_MARK = Decoration.mark({ class: 'qisi-md-code' });
const STRIKE_MARK = Decoration.mark({ class: 'qisi-md-strike' });
const LIST_NUM_MARK = Decoration.mark({ class: 'qisi-md-list-num' });
const TASK_DONE_TEXT = Decoration.mark({ class: 'qisi-md-task-done-text' });

const HEADING_LINES = {
  1: Decoration.line({ class: 'qisi-md-heading qisi-md-h1' }),
  2: Decoration.line({ class: 'qisi-md-heading qisi-md-h2' }),
  3: Decoration.line({ class: 'qisi-md-heading qisi-md-h3' }),
  4: Decoration.line({ class: 'qisi-md-heading qisi-md-h4' }),
  5: Decoration.line({ class: 'qisi-md-heading qisi-md-h5' }),
  6: Decoration.line({ class: 'qisi-md-heading qisi-md-h6' }),
};

const BLOCKQUOTE_LINE = Decoration.line({ class: 'qisi-md-blockquote' });
const HR_LINE = Decoration.line({ class: 'qisi-md-hr-line' });
const CODE_BLOCK_LINE = Decoration.line({ class: 'qisi-md-codeblock' });
const CODE_BLOCK_FIRST = Decoration.line({ class: 'qisi-md-codeblock qisi-md-codeblock-first' });
const CODE_BLOCK_LAST = Decoration.line({ class: 'qisi-md-codeblock qisi-md-codeblock-last' });
const CODE_BLOCK_ONLY = Decoration.line({ class: 'qisi-md-codeblock qisi-md-codeblock-first qisi-md-codeblock-last' });
const CODE_FENCE_OPEN_HIDDEN = Decoration.line({ class: 'qisi-md-codeblock qisi-md-fence-hidden qisi-md-fence-open-hidden' });
const CODE_FENCE_CLOSE_HIDDEN = Decoration.line({ class: 'qisi-md-codeblock qisi-md-fence-hidden qisi-md-fence-close-hidden' });
const TABLE_SRC_LINE = Decoration.line({ class: 'qisi-md-table-source' });

const PATH_BREAK_RE = /([A-Za-z0-9_.\-~][\\/])(?=[A-Za-z0-9_.\-])/g;

function safeHref(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    return ['http:', 'https:', 'mailto:'].includes(u.protocol) ? u.href : null;
  } catch {
    return null;
  }
}

function selectionTouchesRange(selection, from, to) {
  for (const r of selection.ranges) {
    if (r.from <= to && r.to >= from) return true;
  }
  return false;
}

function selectionTouchesLines(doc, selection, from, to) {
  const safeTo = to > from ? Math.max(from, to - 1) : to;
  const nodeStart = doc.lineAt(from).number;
  const nodeEnd = doc.lineAt(safeTo).number;
  for (const r of selection.ranges) {
    const sStart = doc.lineAt(r.from).number;
    const sEnd = doc.lineAt(r.to).number;
    if (sStart <= nodeEnd && nodeStart <= sEnd) return true;
  }
  return false;
}

class WbrWidget extends WidgetType {
  eq() { return true; }
  toDOM() { return document.createElement('wbr'); }
  ignoreEvent() { return false; }
}

const WBR_DECO = Decoration.widget({ widget: new WbrWidget(), side: 1 });

class HrWidget extends WidgetType {
  eq() { return true; }
  toDOM() {
    const span = document.createElement('span');
    span.className = 'qisi-md-hr-widget';
    span.setAttribute('aria-hidden', 'true');
    return span;
  }
  ignoreEvent() { return false; }
}

class TaskCheckboxWidget extends WidgetType {
  constructor(checked, from, to) {
    super();
    this.checked = checked;
    this.from = from;
    this.to = to;
  }
  eq(other) {
    return other.checked === this.checked && other.from === this.from && other.to === this.to;
  }
  toDOM(view) {
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.className = 'qisi-md-task-box';
    box.checked = this.checked;
    box.setAttribute('aria-label', this.checked ? '标记为待办' : '标记为完成');
    box.addEventListener('mousedown', (e) => e.preventDefault());
    box.addEventListener('change', () => {
      view.dispatch({
        changes: { from: this.from, to: this.to, insert: this.checked ? '[ ]' : '[x]' },
        userEvent: 'input.task',
      });
    });
    return box;
  }
  ignoreEvent(e) {
    return e.type !== 'mousedown' && e.type !== 'click';
  }
}

function splitPipeCells(line) {
  let s = String(line || '').trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells = [];
  let cur = '';
  let backticks = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && backticks === 0 && i + 1 < s.length) {
      if (s[i + 1] === '|') {
        cur += '|';
        i++;
        continue;
      }
      cur += ch;
      continue;
    }
    if (ch === '`') {
      let run = 1;
      while (i + run < s.length && s[i + run] === '`') run++;
      if (backticks === 0) backticks = run;
      else if (backticks === run) backticks = 0;
      cur += s.slice(i, i + run);
      i += run - 1;
      continue;
    }
    if (ch === '|' && backticks === 0) {
      cells.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function parseTableAligns(sepLine, colCount) {
  const parts = splitPipeCells(sepLine);
  if (parts.length !== colCount) return null;
  const aligns = [];
  for (const p of parts) {
    if (!/^:?-{2,}:?$/.test(p)) return null;
    const left = p.startsWith(':');
    const right = p.endsWith(':');
    aligns.push(left && right ? 'center' : right ? 'right' : left ? 'left' : '');
  }
  return aligns;
}

function parseTableBlock(source) {
  const lines = String(source || '').replace(/\r/g, '').split('\n').filter((l) => l.trim());
  if (lines.length < 2) return null;
  const headers = splitPipeCells(lines[0]);
  if (!headers.length) return null;
  const align = parseTableAligns(lines[1], headers.length);
  if (!align) return null;
  const rows = [];
  for (let i = 2; i < lines.length; i++) {
    const cells = splitPipeCells(lines[i]);
    while (cells.length < headers.length) cells.push('');
    rows.push(cells.slice(0, headers.length));
  }
  return { headers, align, rows };
}

class TableWidget extends WidgetType {
  constructor(source, from, to, tableData, renderInline) {
    super();
    this.source = source;
    this.from = from;
    this.to = to;
    this.data = tableData;
    this.renderInline = renderInline;
  }
  eq(other) {
    return other.source === this.source && other.from === this.from && other.to === this.to;
  }
  toDOM(view) {
    const wrap = document.createElement('div');
    wrap.className = 'md-table-scroll qisi-md-table-widget';
    const table = document.createElement('table');
    table.className = 'md-table';
    const thead = document.createElement('thead');
    const hr = document.createElement('tr');
    const inline = this.renderInline || ((t) => t);
    this.data.headers.forEach((h, idx) => {
      const th = document.createElement('th');
      th.innerHTML = inline(h);
      if (this.data.align[idx]) th.style.textAlign = this.data.align[idx];
      hr.appendChild(th);
    });
    thead.appendChild(hr);
    table.appendChild(thead);
    if (this.data.rows.length) {
      const tbody = document.createElement('tbody');
      this.data.rows.forEach((row, rIdx) => {
        const tr = document.createElement('tr');
        row.forEach((cell, cIdx) => {
          const td = document.createElement('td');
          td.innerHTML = inline(cell);
          if (this.data.align[cIdx]) td.style.textAlign = this.data.align[cIdx];
          td.dataset.tableRow = String(rIdx + 2);
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
    }
    wrap.appendChild(table);
    wrap.addEventListener('mousedown', (e) => {
      if (e.target.closest('a')) return;
      e.preventDefault();
      const rowEl = e.target.closest('tr');
      let lineOffset = 0;
      if (rowEl && rowEl.parentElement && rowEl.parentElement.tagName === 'TBODY') {
        const idx = Array.prototype.indexOf.call(rowEl.parentElement.children, rowEl);
        if (idx >= 0) lineOffset = idx + 2;
      }
      const startLine = view.state.doc.lineAt(this.from).number;
      const targetLineNum = Math.min(view.state.doc.lines, startLine + lineOffset);
      const line = view.state.doc.line(targetLineNum);
      view.dispatch({
        selection: EditorSelection.cursor(Math.min(line.to, line.from + 2)),
      });
      view.focus();
    });
    return wrap;
  }
  ignoreEvent(e) {
    return !!(e.target && e.target.closest && e.target.closest('a'));
  }
}

function buildLinkReferences(tree, doc) {
  const refs = new Map();
  tree.iterate({
    enter(node) {
      if (node.name !== 'LinkReference') return;
      let label = null;
      let url = null;
      for (let ch = node.node.firstChild; ch; ch = ch.nextSibling) {
        if (ch.name === 'LinkLabel') {
          label = doc.sliceString(ch.from + 1, ch.to - 1).trim().replace(/\s+/g, ' ').toLowerCase();
        } else if (ch.name === 'URL') {
          url = doc.sliceString(ch.from, ch.to);
        }
      }
      if (label && url) refs.set(label, url);
    },
  });
  return refs;
}

function createTableField(getRenderInline) {
  function build(state) {
    const decos = [];
    const isDrag = state.field(dragSelectingField, false);
    const focused = state.field(focusedField, false);
    syntaxTree(state).iterate({
      enter(node) {
        if (node.name !== 'Table') return;
        const source = state.doc.sliceString(node.from, node.to);
        const parsed = parseTableBlock(source);
        if (!parsed) return;
        const touched = focused && !isDrag && selectionTouchesRange(state.selection, node.from, node.to);
        if (!touched) {
          decos.push(
            Decoration.replace({
              widget: new TableWidget(source, node.from, node.to, parsed, getRenderInline()),
              block: true,
            }).range(node.from, node.to)
          );
        } else {
          let pos = node.from;
          while (pos <= node.to) {
            const line = state.doc.lineAt(pos);
            decos.push(TABLE_SRC_LINE.range(line.from));
            if (line.to >= node.to) break;
            pos = line.to + 1;
          }
        }
        return false;
      },
    });
    return Decoration.set(decos, true);
  }
  return StateField.define({
    create: build,
    update(deco, tr) {
      if (
        tr.docChanged ||
        tr.selection ||
        tr.reconfigured ||
        tr.effects.some((e) => e.is(setDragSelecting) || e.is(syncAfterCompose) || e.is(setEditorFocused))
      ) {
        return build(tr.state);
      }
      return deco;
    },
    provide: (f) => EditorView.decorations.from(f),
  });
}

function createLivePreviewPlugin() {
  return ViewPlugin.fromClass(
    class {
      constructor(view) {
        const res = this.build(view);
        this.decorations = res.decorations;
        this.atomicDecorations = res.atomicDecorations;
      }
      update(u) {
        if (u.view.composing) {
          if (u.docChanged) {
            this.decorations = this.decorations.map(u.changes);
            this.atomicDecorations = this.atomicDecorations.map(u.changes);
          }
          return;
        }
        const effectChanged = u.transactions.some((t) =>
          t.effects.some((e) => e.is(setDragSelecting) || e.is(syncAfterCompose) || e.is(setEditorFocused))
        );
        if (
          u.docChanged ||
          u.viewportChanged ||
          u.selectionSet ||
          u.focusChanged ||
          effectChanged ||
          syntaxTree(u.startState) !== syntaxTree(u.state)
        ) {
          const res = this.build(u.view);
          this.decorations = res.decorations;
          this.atomicDecorations = res.atomicDecorations;
        }
      }
      build(view) {
        const ranges = [];
        const atomicRanges = [];
        const hiddenSpans = [];
        const listLineMeta = new Map();
        const skipWbrLines = new Set();
        const wbrSeen = new Set();
        const state = view.state;
        const doc = state.doc;
        const sel = state.selection;
        const isDrag = state.field(dragSelectingField, false);
        const focused = view.hasFocus;
        const canReveal = focused && !isDrag;
        const tree = syntaxTree(state);
        const refs = buildLinkReferences(tree, doc);
        const sameLine = (a, b) => a < b && doc.lineAt(a).number === doc.lineAt(b).number;

        if (canReveal) {
          for (const r of sel.ranges) {
            const sStart = doc.lineAt(r.from).number;
            const sEnd = doc.lineAt(r.to).number;
            for (let ln = sStart; ln <= sEnd; ln++) skipWbrLines.add(ln);
          }
        }

        const pushHide = (from, to, reveal) => {
          if (from >= to) return;
          if (reveal) {
            ranges.push(MUTED_MARK.range(from, to));
          } else if (sameLine(from, to)) {
            ranges.push(HIDE.range(from, to));
            atomicRanges.push(HIDE.range(from, to));
            hiddenSpans.push({ from, to });
          } else {
            let pos = from;
            while (pos < to) {
              const line = doc.lineAt(pos);
              const end = Math.min(to, line.to);
              if (pos < end) {
                ranges.push(HIDE.range(pos, end));
                atomicRanges.push(HIDE.range(pos, end));
                hiddenSpans.push({ from: pos, to: end });
              }
              pos = line.to + 1;
            }
          }
        };

        for (const { from, to } of view.visibleRanges) {
          tree.iterate({
            from,
            to,
            enter(n) {
              const name = n.name;
              if (name === 'Table') {
                const tStart = doc.lineAt(n.from).number;
                const tEnd = doc.lineAt(n.to).number;
                for (let ln = tStart; ln <= tEnd; ln++) skipWbrLines.add(ln);
                return false;
              }

              if (name.startsWith('ATXHeading')) {
                const level = Number.parseInt(name.slice(-1), 10) || 3;
                const line = doc.lineAt(n.from);
                const lineDeco = HEADING_LINES[level] || HEADING_LINES[3];
                ranges.push(lineDeco.range(line.from));
                const mark = n.node.firstChild;
                if (mark && mark.name === 'HeaderMark') {
                  const markTo = doc.sliceString(mark.to, mark.to + 1) === ' ' ? Math.min(mark.to + 1, n.to) : mark.to;
                  const revealed = canReveal && selectionTouchesLines(doc, sel, n.from, n.to);
                  pushHide(mark.from, markTo, revealed);
                }
                return;
              }

              if (name === 'StrongEmphasis' || name === 'Emphasis' || name === 'InlineCode' || name === 'Strikethrough') {
                const clsMap = {
                  StrongEmphasis: STRONG_MARK,
                  Emphasis: EM_MARK,
                  InlineCode: CODE_MARK,
                  Strikethrough: STRIKE_MARK,
                };
                ranges.push(clsMap[name].range(n.from, n.to));
                const revealed = canReveal && selectionTouchesRange(sel, n.from, n.to);
                for (let ch = n.node.firstChild; ch; ch = ch.nextSibling) {
                  if (ch.name === 'EmphasisMark' || ch.name === 'CodeMark' || ch.name === 'StrikethroughMark') {
                    pushHide(ch.from, ch.to, revealed);
                  }
                }
                return;
              }

              if (name === 'Blockquote') {
                const revealed = canReveal && selectionTouchesLines(doc, sel, n.from, n.to);
                let pos = n.from;
                while (pos <= n.to) {
                  const line = doc.lineAt(pos);
                  ranges.push(BLOCKQUOTE_LINE.range(line.from));
                  if (line.to >= n.to) break;
                  pos = line.to + 1;
                }
                for (let ch = n.node.firstChild; ch; ch = ch.nextSibling) {
                  if (ch.name !== 'QuoteMark') continue;
                  const hasSpace = doc.sliceString(ch.to, ch.to + 1) === ' ';
                  pushHide(ch.from, hasSpace ? ch.to + 1 : ch.to, revealed);
                }
                return;
              }

              if (name === 'ListItem') {
                const startLine = doc.lineAt(n.from);
                const revealed = canReveal && selectionTouchesLines(doc, sel, startLine.from, startLine.to);
                let listAncestors = 0;
                for (let p = n.node.parent; p; p = p.parent) {
                  if (p.name === 'BulletList' || p.name === 'OrderedList') listAncestors++;
                }
                let listMark = null;
                let taskMarker = null;
                let checked = false;
                const contBlocks = [];
                for (let ch = n.node.firstChild; ch; ch = ch.nextSibling) {
                  if (ch.name === 'ListMark') listMark = ch;
                  else if (ch.name === 'Task') {
                    for (let inner = ch.firstChild; inner; inner = inner.nextSibling) {
                      if (inner.name === 'TaskMarker') {
                        taskMarker = inner;
                        checked = doc.sliceString(inner.from, inner.to).toLowerCase().includes('x');
                      }
                    }
                    contBlocks.push(ch);
                  } else if (ch.name === 'Paragraph') {
                    contBlocks.push(ch);
                  }
                }
                const leadingCols = listMark ? Math.max(0, listMark.from - startLine.from) : 0;
                const astDepth = Math.max(0, listAncestors - 1);
                const depth = Math.min(3, astDepth > 0 ? astDepth : Math.floor(leadingCols / 2));

                for (const blk of contBlocks) {
                  const blkStart = doc.lineAt(blk.from).number;
                  const blkEnd = doc.lineAt(blk.to > blk.from ? blk.to - 1 : blk.to).number;
                  for (let ln = blkStart + 1; ln <= blkEnd; ln++) {
                    const cl = doc.line(ln);
                    listLineMeta.set(cl.from, {
                      className: 'qisi-md-list-line qisi-md-list-cont qisi-md-list-d' + depth,
                      attrs: null,
                    });
                  }
                }

                if (taskMarker && sameLine(taskMarker.from, taskMarker.to)) {
                  const taskCls =
                    'qisi-md-list-line qisi-md-task-line qisi-md-list-d' +
                    depth +
                    (checked ? ' qisi-md-task-done' : '') +
                    (revealed ? ' qisi-md-list-editing' : '');
                  listLineMeta.set(startLine.from, { className: taskCls, attrs: null });
                  const hasAfterSpace = doc.sliceString(taskMarker.to, taskMarker.to + 1) === ' ';
                  const taskReplaceFrom = !revealed && listMark ? startLine.from : taskMarker.from;
                  const taskReplaceTo = !revealed && hasAfterSpace ? taskMarker.to + 1 : taskMarker.to;
                  if (revealed && listMark) {
                    ranges.push(MUTED_MARK.range(listMark.from, listMark.to));
                  }
                  const widgetDeco = Decoration.replace({
                    widget: new TaskCheckboxWidget(checked, taskMarker.from, taskMarker.to),
                  });
                  ranges.push(widgetDeco.range(taskReplaceFrom, taskReplaceTo));
                  atomicRanges.push(widgetDeco.range(taskReplaceFrom, taskReplaceTo));
                  hiddenSpans.push({ from: taskReplaceFrom, to: taskReplaceTo });
                  if (checked && taskMarker.to + 1 < startLine.to) {
                    const textStart = hasAfterSpace ? taskMarker.to + 1 : taskMarker.to;
                    if (textStart < startLine.to) {
                      ranges.push(TASK_DONE_TEXT.range(textStart, startLine.to));
                    }
                  }
                } else if (listMark && sameLine(listMark.from, listMark.to)) {
                  const markText = doc.sliceString(listMark.from, listMark.to);
                  const hasAfterSpace = doc.sliceString(listMark.to, listMark.to + 1) === ' ';
                  const markEnd = hasAfterSpace ? listMark.to + 1 : listMark.to;
                  if (/^[-*+]$/.test(markText)) {
                    listLineMeta.set(startLine.from, {
                      className:
                        'qisi-md-list-line qisi-md-bullet-line qisi-md-list-d' +
                        depth +
                        (revealed ? ' qisi-md-list-editing' : ''),
                      attrs: null,
                    });
                    if (revealed) {
                      ranges.push(MUTED_MARK.range(listMark.from, listMark.to));
                    } else {
                      pushHide(startLine.from, markEnd, false);
                    }
                  } else {
                    const wideCls = markText.length >= 3 ? ' qisi-md-ordered-wide' : '';
                    listLineMeta.set(startLine.from, {
                      className:
                        'qisi-md-list-line qisi-md-ordered-line' +
                        wideCls +
                        ' qisi-md-list-d' +
                        depth +
                        (revealed ? ' qisi-md-list-editing' : ''),
                      attrs: revealed ? null : { 'data-list-num': markText },
                    });
                    if (revealed) {
                      ranges.push(LIST_NUM_MARK.range(listMark.from, listMark.to));
                    } else {
                      pushHide(startLine.from, markEnd, false);
                    }
                  }
                } else {
                  listLineMeta.set(startLine.from, {
                    className: 'qisi-md-list-line qisi-md-list-d' + depth,
                    attrs: null,
                  });
                }
                return;
              }

              if (name === 'Link' || name === 'Image') {
                const isImage = name === 'Image';
                const marks = [];
                let urlNode = null;
                let labelNode = null;
                for (let ch = n.node.firstChild; ch; ch = ch.nextSibling) {
                  if (ch.name === 'LinkMark') marks.push(ch);
                  else if (ch.name === 'URL') urlNode = ch;
                  else if (ch.name === 'LinkLabel') labelNode = ch;
                }
                const open = isImage ? marks.find((m) => doc.sliceString(m.from, m.to) === '[') : marks[0];
                const close = isImage ? marks.find((m) => doc.sliceString(m.from, m.to) === ']') : marks[1];
                if (!open || !close) return;
                let rawUrl = urlNode ? doc.sliceString(urlNode.from, urlNode.to) : '';
                if (!rawUrl && labelNode) {
                  const key = doc.sliceString(labelNode.from + 1, labelNode.to - 1).trim().replace(/\s+/g, ' ').toLowerCase();
                  rawUrl = refs.get(key) || '';
                }
                const href = safeHref(rawUrl);
                const revealed = canReveal && selectionTouchesRange(sel, n.from, n.to);
                if (!isImage && open.to < close.from) {
                  const attrs = href ? { 'data-href': href, title: 'Ctrl + 单击打开：' + href } : {};
                  ranges.push(Decoration.mark({ class: 'qisi-md-link', attributes: attrs }).range(open.to, close.from));
                }
                if (revealed) {
                  ranges.push(MUTED_MARK.range(n.from, open.to));
                  ranges.push(MUTED_MARK.range(close.from, n.to));
                } else {
                  if (!isImage) {
                    pushHide(n.from, open.to, false);
                    pushHide(close.from, n.to, false);
                  } else {
                    ranges.push(MUTED_MARK.range(n.from, n.to));
                  }
                }
                return false;
              }

              if (name === 'Autolink') {
                const raw = doc.sliceString(n.from, n.to);
                const inner = raw.replace(/^<|>$/g, '');
                const href = safeHref(inner);
                const revealed = canReveal && selectionTouchesRange(sel, n.from, n.to);
                if (href && raw.startsWith('<') && raw.endsWith('>') && n.to - n.from > 2) {
                  ranges.push(
                    Decoration.mark({
                      class: 'qisi-md-link',
                      attributes: { 'data-href': href, title: 'Ctrl + 单击打开：' + href },
                    }).range(n.from + 1, n.to - 1)
                  );
                  pushHide(n.from, n.from + 1, revealed);
                  pushHide(n.to - 1, n.to, revealed);
                }
                return false;
              }

              if (name === 'URL') {
                const href = safeHref(doc.sliceString(n.from, n.to));
                if (href) {
                  ranges.push(
                    Decoration.mark({
                      class: 'qisi-md-link',
                      attributes: { 'data-href': href, title: 'Ctrl + 单击打开：' + href },
                    }).range(n.from, n.to)
                  );
                }
                return false;
              }

              if (name === 'HorizontalRule') {
                const line = doc.lineAt(n.from);
                const revealed = canReveal && selectionTouchesLines(doc, sel, n.from, n.to);
                ranges.push(HR_LINE.range(line.from));
                if (!revealed && sameLine(n.from, n.to)) {
                  const hrDeco = Decoration.replace({ widget: new HrWidget() });
                  ranges.push(hrDeco.range(n.from, n.to));
                  atomicRanges.push(hrDeco.range(n.from, n.to));
                  hiddenSpans.push({ from: n.from, to: n.to });
                } else {
                  ranges.push(MUTED_MARK.range(n.from, n.to));
                }
                return false;
              }

              if (name === 'FencedCode') {
                const startLine = doc.lineAt(n.from);
                const endLine = doc.lineAt(n.to);
                const revealed = canReveal && selectionTouchesLines(doc, sel, n.from, n.to);
                const marks = [];
                for (let ch = n.node.firstChild; ch; ch = ch.nextSibling) {
                  if (ch.name === 'CodeMark') marks.push(ch);
                }
                const openLineNum = marks[0] ? doc.lineAt(marks[0].from).number : -1;
                const closeLineNum = marks.length > 1 ? doc.lineAt(marks[marks.length - 1].from).number : -1;
                if (revealed) {
                  for (let ln = startLine.number; ln <= endLine.number; ln++) skipWbrLines.add(ln);
                } else {
                  if (openLineNum > 0) skipWbrLines.add(openLineNum);
                  if (closeLineNum > 0) skipWbrLines.add(closeLineNum);
                }
                const count = endLine.number - startLine.number + 1;
                for (let ln = startLine.number; ln <= endLine.number; ln++) {
                  const line = doc.line(ln);
                  if (!revealed && (ln === openLineNum || ln === closeLineNum) && count > 2) {
                    ranges.push((ln === openLineNum ? CODE_FENCE_OPEN_HIDDEN : CODE_FENCE_CLOSE_HIDDEN).range(line.from));
                    if (line.from < line.to) {
                      pushHide(line.from, line.to, false);
                    }
                  } else {
                    const cls =
                      count === 1
                        ? CODE_BLOCK_ONLY
                        : ln === startLine.number
                          ? CODE_BLOCK_FIRST
                          : ln === endLine.number
                            ? CODE_BLOCK_LAST
                            : CODE_BLOCK_LINE;
                    ranges.push(cls.range(line.from));
                    if (revealed && (ln === openLineNum || ln === closeLineNum) && line.from < line.to) {
                      ranges.push(MUTED_MARK.range(line.from, line.to));
                    }
                  }
                }
                return false;
              }
            },
          });
        }

        for (const [lineFrom, meta] of listLineMeta) {
          const spec = meta.attrs ? { class: meta.className, attributes: meta.attrs } : { class: meta.className };
          ranges.push(Decoration.line(spec).range(lineFrom));
        }

        for (const { from, to } of view.visibleRanges) {
          const startLn = doc.lineAt(from).number;
          const endLn = doc.lineAt(to).number;
          for (let ln = startLn; ln <= endLn; ln++) {
            if (skipWbrLines.has(ln)) continue;
            const line = doc.line(ln);
            PATH_BREAK_RE.lastIndex = 0;
            let m;
            while ((m = PATH_BREAK_RE.exec(line.text))) {
              const pos = line.from + m.index + m[1].length;
              if (pos >= line.to || wbrSeen.has(pos)) continue;
              if (hiddenSpans.some((s) => pos >= s.from && pos <= s.to)) continue;
              wbrSeen.add(pos);
              ranges.push(WBR_DECO.range(pos));
            }
          }
        }

        return {
          decorations: Decoration.set(ranges, true),
          atomicDecorations: Decoration.set(atomicRanges, true),
        };
      }
    },
    {
      decorations: (v) => v.decorations,
      provide: (p) => EditorView.atomicRanges.of((view) => view.plugin(p)?.atomicDecorations ?? Decoration.none),
    }
  );
}

function findEnclosing(state, pos, nodeName) {
  let n = syntaxTree(state).resolveInner(pos, 0);
  while (n) {
    if (n.name === nodeName) return n;
    n = n.parent;
  }
  return null;
}

function toggleInlineFormat(view, nodeName, marker, emptyPlaceholder) {
  const { state } = view;
  const len = marker.length;
  const tr = state.changeByRange((range) => {
    const enclosing = findEnclosing(state, range.from, nodeName);
    if (enclosing && range.to >= enclosing.from && range.to <= enclosing.to && enclosing.firstChild && enclosing.lastChild) {
      const open = enclosing.firstChild;
      const close = enclosing.lastChild;
      const oLen = open.to - open.from;
      const cLen = close.to - close.from;
      const shift = (p) => {
        let out = p;
        if (out > open.from) out -= Math.min(oLen, out - open.from);
        if (out > close.from - oLen) out -= Math.min(cLen, out - (close.from - oLen));
        return out;
      };
      return {
        changes: [
          { from: open.from, to: open.to, insert: '' },
          { from: close.from, to: close.to, insert: '' },
        ],
        range: EditorSelection.range(shift(range.from), shift(range.to)),
      };
    }
    const selected = state.sliceDoc(range.from, range.to);
    const body = selected || emptyPlaceholder;
    const insert = marker + body + marker;
    return {
      changes: { from: range.from, to: range.to, insert },
      range: EditorSelection.range(range.from + len, range.from + len + body.length),
    };
  });
  view.dispatch(state.update(tr, { scrollIntoView: true, userEvent: 'format.qisi' }));
  view.focus();
  return true;
}

function toggleLinePrefix(view, prefix, regex) {
  const { state } = view;
  const sel = state.selection.main;
  const startLine = state.doc.lineAt(sel.from).number;
  const endLine = state.doc.lineAt(sel.to).number;
  const changes = [];
  let allMatch = true;
  for (let ln = startLine; ln <= endLine; ln++) {
    if (!regex.test(state.doc.line(ln).text)) {
      allMatch = false;
      break;
    }
  }
  for (let ln = startLine; ln <= endLine; ln++) {
    const line = state.doc.line(ln);
    const match = line.text.match(regex);
    if (allMatch && match) {
      changes.push({ from: line.from, to: line.from + match[0].length, insert: '' });
    } else if (!match) {
      const stripped = prefix.startsWith('#') ? line.text.match(/^#{1,6}\s+/) : null;
      if (stripped) {
        changes.push({ from: line.from, to: line.from + stripped[0].length, insert: prefix });
      } else {
        changes.push({ from: line.from, to: line.from, insert: prefix });
      }
    }
  }
  if (changes.length) {
    view.dispatch(state.update({ changes, scrollIntoView: true, userEvent: 'format.qisi' }));
  }
  view.focus();
  return true;
}

function applyFormat(view, kind) {
  if (!view) return false;
  if (kind === 'bold') return toggleInlineFormat(view, 'StrongEmphasis', '**', '重点');
  if (kind === 'italic') return toggleInlineFormat(view, 'Emphasis', '*', '斜体');
  if (kind === 'code') return toggleInlineFormat(view, 'InlineCode', '`', '代码');
  if (kind === 'strike') return toggleInlineFormat(view, 'Strikethrough', '~~', '删除');
  if (kind === 'heading') return toggleLinePrefix(view, '## ', /^##\s+/);
  if (kind === 'list') return toggleLinePrefix(view, '- ', /^[-*+]\s+(?!\[[ xX]\])/);
  if (kind === 'task') return toggleLinePrefix(view, '- [ ] ', /^[-*+]\s+\[[ xX]\]\s*/);
  if (kind === 'quote') return toggleLinePrefix(view, '> ', /^>\s?/);
  if (kind === 'link') {
    const { state } = view;
    const sel = state.selection.main;
    const text = state.sliceDoc(sel.from, sel.to) || '链接文字';
    const isUrl = /^https?:\/\/\S+$/i.test(text);
    const label = isUrl ? '链接文字' : text;
    const url = isUrl ? text : 'https://example.com';
    const insert = `[${label}](${url})`;
    const cursorStart = sel.from + (isUrl ? 1 : label.length + 3);
    const cursorEnd = cursorStart + (isUrl ? label.length : url.length);
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert },
      selection: EditorSelection.range(cursorStart, cursorEnd),
      scrollIntoView: true,
      userEvent: 'format.qisi',
    });
    view.focus();
    return true;
  }
  return false;
}

function createEditor(parent, options = {}) {
  const {
    doc = '',
    placeholderText = '写下详细说明或资料（支持 Typora 实时 Markdown：# 标题、**加粗**、- [ ] 待办、| 表格 |）',
    sourceMode = false,
    maxLength = 100000,
    ariaLabel = '编辑节点备注',
    renderInline = (s) => s,
    onChange = () => {},
    onSelectionChange = () => {},
  } = options;

  let currentInlineRenderer = renderInline;
  let currentSourceMode = !!sourceMode;
  let suppressExternalEmit = false;
  let view = null;
  const liveCompartment = new Compartment();
  const tableField = createTableField(() => currentInlineRenderer);
  const livePlugin = createLivePreviewPlugin();

  function computeSelectionState() {
    if (!view) return { active: false, rect: null };
    const sel = view.state.selection.main;
    const dragging = view.state.field(dragSelectingField, false);
    if (!view.hasFocus || sel.empty || dragging) {
      return { active: false, from: sel.from, to: sel.to, rect: null };
    }
    const a = view.coordsAtPos(sel.from);
    const b = view.coordsAtPos(sel.to);
    if (!a && !b) {
      return { active: true, from: sel.from, to: sel.to, rect: null };
    }
    const r1 = a || b;
    const r2 = b || a;
    return {
      active: true,
      from: sel.from,
      to: sel.to,
      rect: {
        left: Math.min(r1.left, r2.left),
        right: Math.max(r1.right, r2.right),
        top: Math.min(r1.top, r2.top),
        bottom: Math.max(r1.bottom, r2.bottom),
      },
    };
  }

  const linkClickHandler = EditorView.domEventHandlers({
    click(event) {
      if (!(event.ctrlKey || event.metaKey)) return false;
      const el = event.target instanceof Element ? event.target.closest('[data-href]') : null;
      if (!el) return false;
      const href = el.getAttribute('data-href');
      if (!href) return false;
      window.open(href, '_blank', 'noopener,noreferrer');
      event.preventDefault();
      return true;
    },
    mousedown(event, v) {
      if (event.button === 0) {
        v.dispatch({ effects: setDragSelecting.of(true) });
      }
      return false;
    },
    compositionend(_event, v) {
      setTimeout(() => {
        if (!v.composing) v.dispatch({ effects: syncAfterCompose.of(true) });
      }, 0);
      return false;
    },
  });

  const mdKeymap = Prec.high(
    keymap.of([
      { key: 'Enter', run: insertNewlineContinueMarkup },
      { key: 'Backspace', run: deleteMarkupBackward },
      { key: 'Mod-b', run: (v) => toggleInlineFormat(v, 'StrongEmphasis', '**', '重点') },
      { key: 'Mod-i', run: (v) => toggleInlineFormat(v, 'Emphasis', '*', '斜体') },
      { key: 'Mod-`', run: (v) => toggleInlineFormat(v, 'InlineCode', '`', '代码') },
    ])
  );

  const lengthFilter = EditorState.changeFilter.of((tr) => {
    if (!tr.docChanged) return true;
    return tr.newDoc.length <= maxLength;
  });

  const liveExtensions = () =>
    currentSourceMode ? [] : [tableField, livePlugin];

  const baseTheme = EditorView.baseTheme({
    '&': { backgroundColor: 'transparent', fontSize: 'inherit', color: 'inherit' },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { fontFamily: 'inherit', overflowX: 'hidden', lineHeight: 'inherit' },
    '.cm-content': { padding: '0', caretColor: '#252927', minHeight: '220px' },
    '.cm-line': { padding: '1px 0' },
  });

  const state = EditorState.create({
    doc: String(doc || ''),
    extensions: [
      dragSelectingField,
      focusedField,
      EditorView.focusChangeEffect.of((_st, focusing) => setEditorFocused.of(focusing)),
      markdown({ base: markdownLanguage, codeLanguages: [], addKeymap: false }),
      history(),
      mdKeymap,
      keymap.of([...historyKeymap, ...defaultKeymap]),
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({
        'aria-label': ariaLabel,
        'aria-multiline': 'true',
        spellcheck: 'false',
      }),
      cmPlaceholder(placeholderText),
      lengthFilter,
      linkClickHandler,
      baseTheme,
      liveCompartment.of(liveExtensions()),
      EditorView.updateListener.of((u) => {
        if (u.docChanged && !suppressExternalEmit) {
          onChange(u.state.doc.toString());
        }
        const dragOrFocusEffect = u.transactions.some((t) =>
          t.effects.some((e) => e.is(setDragSelecting) || e.is(setEditorFocused))
        );
        if (
          u.selectionSet ||
          u.docChanged ||
          u.focusChanged ||
          u.geometryChanged ||
          u.viewportChanged ||
          dragOrFocusEffect
        ) {
          const quick = computeSelectionState();
          onSelectionChange(quick);
          if (quick.active) {
            u.view.requestMeasure({
              read: () => computeSelectionState(),
              write: (measured) => onSelectionChange(measured),
            });
          }
        }
      }),
    ],
  });

  view = new EditorView({ state, parent });

  const onWindowPointerUp = () => {
    if (view.state.field(dragSelectingField, false)) {
      view.dispatch({ effects: setDragSelecting.of(false) });
    }
  };
  window.addEventListener('mouseup', onWindowPointerUp, true);
  window.addEventListener('pointerup', onWindowPointerUp, true);
  window.addEventListener('blur', onWindowPointerUp);

  return {
    view,
    getValue() {
      return view.state.doc.toString();
    },
    setValue(nextText) {
      const str = String(nextText || '');
      const cur = view.state.doc.toString();
      if (str === cur) return;
      suppressExternalEmit = true;
      try {
        view.dispatch({
          changes: { from: 0, to: cur.length, insert: str },
        });
      } finally {
        suppressExternalEmit = false;
      }
    },
    setSourceMode(flag) {
      const next = !!flag;
      if (next === currentSourceMode) return;
      currentSourceMode = next;
      view.dispatch({
        effects: liveCompartment.reconfigure(liveExtensions()),
      });
    },
    isSourceMode() {
      return currentSourceMode;
    },
    setRenderInline(fn) {
      if (typeof fn === 'function') currentInlineRenderer = fn;
    },
    applyFormat(kind) {
      return applyFormat(view, kind);
    },
    getSelectionRect() {
      return computeSelectionState();
    },
    focus() {
      view.focus();
    },
    destroy() {
      window.removeEventListener('mouseup', onWindowPointerUp, true);
      window.removeEventListener('pointerup', onWindowPointerUp, true);
      window.removeEventListener('blur', onWindowPointerUp);
      view.destroy();
    },
  };
}

globalThis.QisiNoteCM = {
  createEditor,
  applyFormat,
  parseTableBlock,
  safeHref,
};
