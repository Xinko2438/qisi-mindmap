/* Qisi Typora-style live-preview Markdown runtime & CommonMark-safe static renderer. */
(function (global) {
  'use strict';

  function safeUrl(raw) {
    try {
      const u = new URL(String(raw || '').trim());
      return ['https:', 'http:', 'mailto:'].includes(u.protocol) ? u.href : null;
    } catch {
      return null;
    }
  }

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[c]));
  }

  function addPathWbr(escapedHtml) {
    if (!escapedHtml || escapedHtml.length <= 20) return escapedHtml;
    return escapedHtml.replace(/([A-Za-z0-9_.\-~])([\\/])(?=[A-Za-z0-9_.\-])/g, '$1$2<wbr>');
  }

  // CommonMark inline renderer:
  // 1) Extract backtick code spans FIRST (so trailing "\" inside e.g. `C:\dir\` stays literal!)
  // 2) Protect backslash escapes outside code spans
  // 3) Escape raw HTML & build safe inline tags
  function inlineMD(input) {
    const src = String(input ?? '');
    const codeTokens = [];
    const escTokens = [];

    let work = src.replace(/(`+)([\s\S]*?)\1/g, (_, _ticks, inner) => {
      let body = inner;
      if (body.length >= 2 && body.startsWith(' ') && body.endsWith(' ') && body.trim().length > 0) {
        body = body.slice(1, -1);
      }
      const token = '\uE000C' + codeTokens.length + '\uE001';
      codeTokens.push('<code>' + addPathWbr(esc(body)) + '</code>');
      return token;
    });

    work = work.replace(/\\([\\`*_\[\]<>~|()\-+.!#])/g, (_, ch) => {
      const token = '\uE000E' + escTokens.length + '\uE001';
      escTokens.push(esc(ch));
      return token;
    });

    work = esc(work).replace(/&lt;br\s*\/?&gt;/gi, '<br>');

    // Inline links [label](url)
    work = work.replace(/\[([^\]]+)\]\(([^\s)]+)\)/g, (_, label, rawUrl) => {
      const decoded = rawUrl
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'");
      const url = safeUrl(decoded);
      return url
        ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>'
        : label;
    });

    // Strikethrough, Bold, Italic (avoid breaking snake_case words like foo_bar_baz)
    work = work.replace(/~~([^~]+?)~~/g, '<del>$1</del>');
    work = work.replace(/\*\*([^*]+?)\*\*/g, '<strong>$1</strong>');
    work = work.replace(/__([^_]+?)__/g, '<strong>$1</strong>');
    work = work.replace(/(^|[^\w*])\*([^*]+?)\*(?!\*)/g, '$1<em>$2</em>');
    work = work.replace(/(^|[^\w_])_([^_]+?)_(?![\w_])/g, '$1<em>$2</em>');

    // Insert clean break opportunities on long plain-text file paths outside HTML tags/attributes
    work = work
      .split(/(<[^>]+>)/g)
      .map((part, idx) => (idx % 2 === 0 ? addPathWbr(part) : part))
      .join('');

    work = work.replace(/\uE000([CE])(\d+)\uE001/g, (_, kind, idx) =>
      kind === 'C' ? codeTokens[Number(idx)] : escTokens[Number(idx)]
    );

    return work;
  }

  function renderMarkdown(text) {
    const Q = global.ZContent;
    const raw = String(text || '').replace(/\r/g, '');
    if (!raw.trim()) return '<p class="empty-text">暂无备注</p>';
    const lines = raw.split('\n');
    let out = '';
    let para = [];
    let quote = [];
    const listStack = [];

    function flushPara() {
      if (!para.length) return;
      out += '<p>' + inlineMD(para.join('<br>')) + '</p>';
      para = [];
    }

    function flushQuote() {
      if (!quote.length) return;
      out += '<blockquote>' + renderMarkdown(quote.join('\n')) + '</blockquote>';
      quote = [];
    }

    function closeListsTo(targetDepth) {
      while (listStack.length > targetDepth) {
        const top = listStack.pop();
        if (top.liOpen) out += '</li>';
        out += '</' + top.tag + '>';
      }
    }

    function closeAllBlocks() {
      flushPara();
      flushQuote();
      closeListsTo(0);
    }

    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];

      // Fenced code blocks ``` or ~~~
      const fenceOpen = l.match(/^\s*(```+|~~~+)(.*)$/);
      if (fenceOpen) {
        closeAllBlocks();
        const fenceChar = fenceOpen[1][0];
        const fenceLen = fenceOpen[1].length;
        const codeLines = [];
        i++;
        while (i < lines.length) {
          const cur = lines[i];
          const closeMatch = cur.match(/^\s*(```+|~~~+)\s*$/);
          if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) break;
          codeLines.push(cur);
          i++;
        }
        out += '<pre><code>' + esc(codeLines.join('\n')) + '</code></pre>';
        continue;
      }

      // GFM pipe tables via shared ZContent.readTable + ZContent.htmlTable
      let table = null;
      if (Q && typeof Q.readTable === 'function') {
        try {
          table = Q.readTable(lines, i);
        } catch {}
      }
      if (table && Q && typeof Q.htmlTable === 'function') {
        closeAllBlocks();
        out += Q.htmlTable(table, inlineMD);
        i = table.end - 1;
        continue;
      }

      // Blank line
      if (!l.trim()) {
        flushPara();
        flushQuote();
        closeListsTo(0);
        continue;
      }

      // Horizontal rule
      if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(l)) {
        closeAllBlocks();
        out += '<hr>';
        continue;
      }

      // ATX Headings
      const h = l.match(/^\s*(#{1,6})\s+(.*)$/);
      if (h) {
        closeAllBlocks();
        const level = Math.min(4, h[1].length);
        out += '<h' + level + '>' + inlineMD(h[2].replace(/\s+#+\s*$/, '')) + '</h' + level + '>';
        continue;
      }

      // Blockquote
      const q = l.match(/^\s*>\s?(.*)$/);
      if (q) {
        flushPara();
        closeListsTo(0);
        quote.push(q[1]);
        continue;
      }
      flushQuote();

      // Bullet / Ordered / Task Lists
      const ul = l.match(/^(\s*)([-*+])\s+(.*)$/);
      const ol = l.match(/^(\s*)(\d+)\.\s+(.*)$/);
      if (ul || ol) {
        flushPara();
        const indent = Math.floor((ul ? ul[1] : ol[1]).replace(/\t/g, '  ').length / 2);
        const tag = ol ? 'ol' : 'ul';
        const body = ul ? ul[3] : ol[3];

        while (listStack.length && listStack[listStack.length - 1].indent > indent) {
          const pop = listStack.pop();
          if (pop.liOpen) out += '</li>';
          out += '</' + pop.tag + '>';
        }
        if (
          !listStack.length ||
          indent > listStack[listStack.length - 1].indent ||
          listStack[listStack.length - 1].tag !== tag
        ) {
          if (listStack.length && listStack[listStack.length - 1].indent === indent && listStack[listStack.length - 1].tag !== tag) {
            const swap = listStack.pop();
            if (swap.liOpen) out += '</li>';
            out += '</' + swap.tag + '>';
          }
          listStack.push({ indent, tag, liOpen: false });
          out += '<' + tag + '>';
        }
        const curList = listStack[listStack.length - 1];
        if (curList.liOpen) out += '</li>';

        const taskMatch = !ol ? body.match(/^\[([ xX])\]\s*(.*)$/) : null;
        if (taskMatch) {
          const done = taskMatch[1].toLowerCase() === 'x';
          out +=
            '<li class="md-task-item' +
            (done ? ' md-task-done' : '') +
            '"><input type="checkbox" disabled' +
            (done ? ' checked' : '') +
            '><span>' +
            inlineMD(taskMatch[2]) +
            '</span>';
        } else {
          out += '<li>' + inlineMD(body);
        }
        curList.liOpen = true;
        continue;
      }

      closeListsTo(0);
      para.push(l);
    }

    closeAllBlocks();
    return out || '<p class="empty-text">暂无备注</p>';
  }

  // Upgrade ZCore immediately before app.js boots
  if (global.ZCore) {
    global.ZCore.inlineMD = inlineMD;
    global.ZCore.renderMarkdown = renderMarkdown;
  }

  // Active CodeMirror session state
  let activeHandle = null;
  let activeNodeId = null;
  let activeMapId = null;
  let sourceMode = false;
  let wideBound = false;
  let slotScrollBound = false;

  const TOOL_GROUPS = [
    [
      ['bold', '加粗', 'Ctrl B', '<b>B</b>'],
      ['italic', '斜体', 'Ctrl I', '<i>I</i>'],
      ['strike', '删除线', '', '<s>S</s>'],
      ['code', '行内代码', 'Ctrl `', '<span>&lt;/&gt;</span>'],
    ],
    [
      ['heading', '标题', '', '<span>H</span>'],
      ['list', '无序列表', '', '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="3" cy="4.2" r="1.15" fill="currentColor" stroke="none"/><circle cx="3" cy="8" r="1.15" fill="currentColor" stroke="none"/><circle cx="3" cy="11.8" r="1.15" fill="currentColor" stroke="none"/><path d="M6.2 4.2h7.3M6.2 8h7.3M6.2 11.8h7.3"/></svg>'],
      ['task', '待办清单', '', '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2.2" y="2.2" width="11.6" height="11.6" rx="2.4"/><path d="M5.2 8.2l2 2 3.8-4.2"/></svg>'],
      ['quote', '引用块', '', '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3.5v9M6.2 5.2h6.8M6.2 8.5h5.2M6.2 11.8h6"/></svg>'],
      ['link', '链接', '', '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6.6 9.4l2.8-2.8M5.2 7L3.8 8.4a2.3 2.3 0 0 0 3.2 3.2L8.4 10.2M10.8 9l1.4-1.4A2.3 2.3 0 0 0 9 4.4L7.6 5.8"/></svg>'],
    ],
  ];

  function buildFloatingToolbarHTML() {
    return TOOL_GROUPS.map((group) =>
      group
        .map(([k, label, sc, glyph]) => {
          const tip = sc ? `${label} · ${sc}` : label;
          return `<button type="button" class="qisi-note-fmt-btn" data-note-format="${k}" title="${tip}" aria-label="${label}">${glyph}</button>`;
        })
        .join('')
    ).join('<i class="qisi-note-tool-sep" aria-hidden="true"></i>');
  }

  function ensureFloatingToolbar() {
    let tools = document.getElementById('qisi-note-format-toolbar');
    if (tools) return tools;
    const dp = document.getElementById('detail-panel');
    if (!dp) return null;
    tools = document.createElement('div');
    tools.id = 'qisi-note-format-toolbar';
    tools.className = 'note-format-tools';
    tools.setAttribute('role', 'toolbar');
    tools.setAttribute('aria-label', '备注格式');
    tools.hidden = true;
    tools.innerHTML = buildFloatingToolbarHTML();
    const stopBlur = (e) => {
      if (e.target.closest('button')) e.preventDefault();
    };
    tools.addEventListener('pointerdown', stopBlur);
    tools.addEventListener('mousedown', stopBlur);
    dp.appendChild(tools);
    return tools;
  }

  function hideFloatingToolbar() {
    const tools = document.getElementById('qisi-note-format-toolbar');
    if (tools) tools.hidden = true;
  }

  function positionFloatingToolbar(selState) {
    const tools = document.getElementById('qisi-note-format-toolbar');
    if (!tools) return;
    if (!selState || !selState.active || !selState.rect || !activeHandle) {
      tools.hidden = true;
      return;
    }
    const { rect } = selState;
    const dock = document.getElementById('inspector-dock');
    const dp = document.getElementById('detail-panel');
    const panelTop = dp?.querySelector('.panel-top')?.getBoundingClientRect();
    const bound = dock ? dock.getBoundingClientRect() : { left: 0, right: window.innerWidth, top: 0, bottom: window.innerHeight };
    tools.hidden = false;
    const tw = tools.offsetWidth || 236;
    const th = tools.offsetHeight || 32;
    const minLeft = Math.max(8, bound.left + 8);
    const maxLeft = Math.max(minLeft, Math.min(window.innerWidth - tw - 8, bound.right - tw - 8));
    const idealLeft = (rect.left + rect.right) / 2 - tw / 2;
    const left = Math.round(Math.max(minLeft, Math.min(maxLeft, idealLeft)));
    const minTop = Math.max(8, (panelTop ? panelTop.bottom : bound.top) + 6);
    let top = rect.top - th - 8;
    if (top < minTop) {
      top = Math.min(window.innerHeight - th - 8, rect.bottom + 8);
    }
    tools.style.left = left + 'px';
    tools.style.top = Math.round(top) + 'px';
  }

  function ensureTopControls() {
    const top = document.querySelector('#detail-panel .panel-top');
    if (!top) return;
    let counter = top.querySelector('#note-counter.qisi-top-counter');
    if (!counter) {
      counter = document.createElement('span');
      counter.id = 'note-counter';
      counter.className = 'note-counter qisi-top-counter';
      const kicker = top.querySelector('#detail-kicker');
      if (kicker) kicker.after(counter);
      else top.prepend(counter);
    }
    const readerTools = top.querySelector('.reader-tools');
    if (readerTools) {
      let sep = readerTools.querySelector('.qisi-reader-sep');
      if (!sep) {
        sep = document.createElement('i');
        sep.className = 'qisi-reader-sep';
        sep.setAttribute('aria-hidden', 'true');
        readerTools.appendChild(sep);
      }
      let btn = readerTools.querySelector('[data-action="note-source-toggle"]');
      if (!btn) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'qisi-source-toggle';
        btn.dataset.action = 'note-source-toggle';
        btn.setAttribute('aria-pressed', String(sourceMode));
        readerTools.appendChild(btn);
      }
    }
  }

  function removeTopControls() {
    const top = document.querySelector('#detail-panel .panel-top');
    if (!top) return;
    top.querySelector('.qisi-top-counter')?.remove();
    top.querySelector('.qisi-reader-sep')?.remove();
    top.querySelector('[data-action="note-source-toggle"]')?.remove();
  }

  function destroyActive() {
    hideFloatingToolbar();
    removeTopControls();
    if (activeHandle) {
      try {
        activeHandle.destroy();
      } catch {}
      activeHandle = null;
    }
    activeNodeId = null;
    activeMapId = null;
  }

  function updateCounter(text) {
    const counter = document.querySelector('#detail-panel .panel-top #note-counter') || document.getElementById('note-counter');
    if (counter) {
      counter.textContent = Array.from(String(text || '')).length.toLocaleString('en-US') + ' 字';
    }
  }

  function syncDockWide(isWide) {
    const dock = document.getElementById('inspector-dock');
    const detailPanel = document.getElementById('detail-panel');
    if (!dock || !detailPanel) return;
    const widen = !!isWide && dock.contains(detailPanel) && !dock.classList.contains('collapsed');
    dock.classList.toggle('qisi-reading-wide', widen);
    const canvasArea = document.getElementById('canvas-area');
    if (canvasArea) {
      requestAnimationFrame(() => {
        const w = dock.classList.contains('collapsed') ? 0 : dock.getBoundingClientRect().width;
        canvasArea.style.setProperty('--qisi-inspector-offset', w + 'px');
      });
    }
  }

  function syncSourceToggleBtn() {
    const btn = document.querySelector('[data-action="note-source-toggle"]');
    if (!btn) return;
    btn.setAttribute('aria-pressed', String(sourceMode));
    btn.classList.toggle('active', sourceMode);
    btn.textContent = sourceMode ? '预览' : '源码';
    btn.title = sourceMode ? '切换回 Typora 实时预览' : '查看或编辑 Markdown 源码';
  }

  function mountDetail(ctx) {
    const { id, node: n, map, commit, renderSidebar, renderMap, workspaceUI, inspectorUI } = ctx;
    const host = document.getElementById('detail-content');
    if (!host || !n) return;
    if (ctx.mode === 'preview') sourceMode = false;

    const currentMapId = map()?.id || '';
    const existingEditorEl = document.getElementById('note-editor');
    if (
      activeHandle &&
      activeNodeId === id &&
      activeMapId === currentMapId &&
      existingEditorEl &&
      host.contains(existingEditorEl) &&
      existingEditorEl.querySelector('.cm-editor')
    ) {
      ensureTopControls();
      ensureFloatingToolbar();
      activeHandle.setValue(n.note || '');
      updateCounter(n.note || '');
      syncSourceToggleBtn();
      return;
    }

    destroyActive();
    const C = global.ZCore;
    const color = n.color || ctx.color || '#6489b9';
    const top = ctx.top;
    const colors = ['#6489b9', '#648f81', '#7098a4', '#a59065', '#9885a3', '#7e8a77'];

    host.innerHTML =
      `<h2 class="detail-title">${C.esc(C.label(n))}</h2>` +
      `<div id="qisi-note-card" class="qisi-note-card"><div id="note-editor" class="qisi-note-cm"></div></div>` +
      `<div class="property-section">` +
      `<div class="property-row"><span>节点标记</span><select id="node-mark" aria-label="节点标记">${[['', '无'], ['todo', '待办'], ['done', '完成'], ['star', '重点']].map(([v, t]) => `<option value="${v}" ${n.mark === v ? 'selected' : ''}>${t}</option>`).join('')}</select></div>` +
      `<div class="property-row"><span>分支颜色</span><div class="swatches">${colors.map((c) => `<button class="swatch ${color === c ? 'selected' : ''}" data-color="${c}" style="background:${c}" aria-label="设置颜色 ${c}"></button>`).join('')}<button class="text-button" data-action="reset-color">继承</button></div></div>` +
      `<div class="property-row"><span>字号</span><select id="node-font" aria-label="节点字号"><option value="">自动</option>${Array.from({ length: 39 }, (_, i) => i + 10).map((s) => `<option value="${s}" ${n.fontSize === s ? 'selected' : ''}>${s} px</option>`).join('')}</select></div>` +
      `${top ? `<div class="property-row"><span>分支方向</span><select id="node-side" aria-label="分支方向"><option value="">自动</option><option value="left" ${n.side === 'left' ? 'selected' : ''}>左侧</option><option value="right" ${n.side === 'right' ? 'selected' : ''}>右侧</option></select></div>` : ''}` +
      `<div class="property-row"><span>${n.children.length} 个直接子节点</span><button class="text-button" data-action="link-node">建立关系线</button></div>` +
      `</div>`;

    ensureTopControls();
    ensureFloatingToolbar();

    const editorHost = document.getElementById('note-editor');
    activeNodeId = id;
    activeMapId = currentMapId;

    if (global.QisiNoteCM && editorHost) {
      activeHandle = global.QisiNoteCM.createEditor(editorHost, {
        doc: n.note || '',
        sourceMode,
        maxLength: 100000,
        renderInline: inlineMD,
        onSelectionChange: positionFloatingToolbar,
        onChange(note) {
          const curNode = map()?.nodes?.[id];
          if (!curNode) return;
          const had = !!curNode.note;
          const ok = commit(
            (m) => {
              if (m.nodes[id]) m.nodes[id].note = note;
            },
            '编辑备注',
            { group: 'note-' + id, render: false }
          );
          const actual = map()?.nodes?.[id]?.note ?? '';
          if (!ok && actual !== note) {
            activeHandle?.setValue(actual);
          }
          updateCounter(actual);
          workspaceUI?.noteEdited(id, actual);
          if (had !== !!actual) {
            renderSidebar();
            renderMap();
          }
        },
      });
      editorHost.focus = () => activeHandle?.focus();
      editorHost.addEventListener(
        'keydown',
        (e) => {
          if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229) {
            e.preventDefault();
            e.stopPropagation();
            hideFloatingToolbar();
            activeHandle?.view?.contentDOM?.blur();
            document.getElementById('canvas')?.focus({ preventScroll: true });
          }
        },
        true
      );
    }

    const slot = document.getElementById('inspector-slot');
    if (slot && !slotScrollBound) {
      slotScrollBound = true;
      slot.addEventListener(
        'scroll',
        () => {
          if (activeHandle && typeof activeHandle.getSelectionRect === 'function') {
            positionFloatingToolbar(activeHandle.getSelectionRect());
          }
        },
        { passive: true }
      );
      window.addEventListener('resize', () => {
        if (activeHandle && typeof activeHandle.getSelectionRect === 'function') {
          positionFloatingToolbar(activeHandle.getSelectionRect());
        }
      });
    }

    updateCounter(n.note || '');
    syncSourceToggleBtn();
    workspaceUI?.panelChanged(ctx.changed);

    document.getElementById('node-mark')?.addEventListener('change', (e) =>
      ctx.action(e.target.value ? 'mark-' + e.target.value : 'mark-clear')
    );
    document.getElementById('node-font')?.addEventListener('change', (e) => {
      const v = Number(e.target.value);
      commit((m) => {
        if (v) m.nodes[id].fontSize = v;
        else delete m.nodes[id].fontSize;
      }, '修改字号');
    });
    document.getElementById('node-side')?.addEventListener('change', (e) => {
      const v = e.target.value;
      commit((m) => {
        if (v) m.nodes[id].side = v;
        else delete m.nodes[id].side;
      }, '更改方向');
    });

    const dp = document.getElementById('detail-panel');
    if (dp && !wideBound) {
      wideBound = true;
      dp.addEventListener(
        'click',
        (e) => {
          const fmt = e.target.closest('[data-note-format]');
          if (fmt && activeHandle) {
            e.preventDefault();
            e.stopImmediatePropagation();
            activeHandle.applyFormat(fmt.dataset.noteFormat);
            return;
          }
          const srcBtn = e.target.closest('[data-action="note-source-toggle"]');
          if (srcBtn && activeHandle) {
            e.preventDefault();
            e.stopImmediatePropagation();
            sourceMode = !sourceMode;
            activeHandle.setSourceMode(sourceMode);
            syncSourceToggleBtn();
            activeHandle.focus();
            return;
          }
          const closeBtn = e.target.closest('[data-action="close-detail"]');
          if (closeBtn) {
            const dock = document.getElementById('inspector-dock');
            if (dock && dock.contains(dp) && !dock.classList.contains('collapsed') && inspectorUI) {
              e.preventDefault();
              e.stopImmediatePropagation();
              inspectorUI.toggle();
            }
          }
        },
        true
      );
    }
  }

  // Wrap ZWorkspace to preserve reading-wide dock expansion and clean counter updates
  if (global.ZWorkspace && typeof global.ZWorkspace.create === 'function') {
    const origWorkspaceCreate = global.ZWorkspace.create;
    global.ZWorkspace.create = function (api) {
      const ui = origWorkspaceCreate(api);
      const origHandle = ui.handle.bind(ui);
      const origDecorate = ui.decorateNote.bind(ui);
      const origNoteEdited = ui.noteEdited ? ui.noteEdited.bind(ui) : null;
      return {
        ...ui,
        decorateNote(id, isReference) {
          if (isReference) {
            destroyActive();
            syncDockWide(document.getElementById('detail-panel')?.classList.contains('reading-wide'));
          }
          return origDecorate(id, isReference);
        },
        noteEdited(id, text) {
          if (activeHandle) {
            updateCounter(text);
            return;
          }
          if (origNoteEdited) origNoteEdited(id, text);
        },
        handle(name) {
          const res = origHandle(name);
          if (name === 'reader-wide') {
            syncDockWide(document.getElementById('detail-panel')?.classList.contains('reading-wide'));
          }
          return res;
        },
      };
    };
  }

  // Wrap ZInspector to destroy active CM6 cleanly on panel close / tab switch and support wide dock reset
  if (global.ZInspector && typeof global.ZInspector.create === 'function') {
    const origInspectorCreate = global.ZInspector.create;
    global.ZInspector.create = function (api) {
      const ins = origInspectorCreate(api);
      const origShow = ins.show.bind(ins);
      const origToggle = ins.toggle.bind(ins);
      return {
        ...ins,
        show(tab, focus) {
          if (tab !== 'notes') {
            destroyActive();
            syncDockWide(false);
          }
          const res = origShow(tab, focus);
          if (tab === 'notes') {
            syncDockWide(document.getElementById('detail-panel')?.classList.contains('reading-wide'));
            if (focus && activeHandle) activeHandle.focus();
          }
          return res;
        },
        toggle() {
          const wasCollapsed = ins.isCollapsed();
          const res = origToggle();
          if (!wasCollapsed) {
            syncDockWide(false);
          } else {
            syncDockWide(ins.mode() === 'notes' || ins.mode() === 'reference'
              ? document.getElementById('detail-panel')?.classList.contains('reading-wide')
              : false);
          }
          return res;
        },
      };
    };
  }

  global.addEventListener('qisi-undo', () => {
    if (!activeHandle || !activeNodeId || !global.Zhijian) return;
    const d = global.Zhijian.getDocument();
    const m = d.maps.find((x) => x.id === d.activeId);
    const n = m?.nodes?.[activeNodeId];
    if (n && typeof n.note === 'string') {
      activeHandle.setValue(n.note);
      updateCounter(n.note);
    }
  });

  global.QisiNoteMarkdown = {
    inlineMD,
    renderMarkdown,
    safeUrl,
    mountDetail,
    destroyActive,
    setSourceMode(flag) {
      sourceMode = !!flag;
      if (activeHandle) activeHandle.setSourceMode(sourceMode);
      syncSourceToggleBtn();
    },
    getActiveHandle: () => activeHandle,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
