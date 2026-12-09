'use strict';
/*
 * 枝间 · 创建撤销（creation-undo）稳定模块
 *
 * 来源（可追溯）：_work/keyboard-behavior/versions/universal/patch.cjs
 * 那是过程材料；本文件是正式构建唯一依赖的创建撤销来源，行为与之逐字节等价，
 * 由 release/tests/creation-undo-equivalence.cjs 以 SHA-256 断言。
 *
 * 只对已渲染的正式 HTML 字符串做精确替换：锚点必须唯一匹配，否则抛错。
 * 必填锚点缺失即失败；可选锚点缺失表示该处已在上游简化，跳过。
 */
const assert = require('node:assert/strict');

const ID = 'qisi-creation-undo';

const EDITS = [
  { required: true, label: 'editing state carries the creation flag',
    anchor: 'state.editing={id,original:I.validate(n)};',
    next: 'const prior=history().undo.at(-1);state.editing={id,original:I.validate(n),creationUndo:!!prior&&!prior.map.nodes[id]};' },
  /* The three edits below simplify an older shortcut-specific flag. They are optional
     because the current source already ships the simplified form. */
  { required: false, label: 'addChild drops the shortcut flag',
    anchor: 'function addChild(sibling=false,creationUndo=false){',
    next: 'function addChild(sibling=false){' },
  { required: false, label: 'startEdit drops the shortcut flag',
    anchor: 'startEdit(id);if(state.editing)state.editing.creationUndo=creationUndo;',
    next: 'startEdit(id);' },
  { required: false, label: 'shortcut map drops the flag argument',
    anchor: 'Tab:()=>addChild(false,true),Enter:()=>addChild(true),F2:',
    next: 'Tab:()=>addChild(),Enter:()=>addChild(true),F2:' },
  { required: false, label: 'space opens the editor instead of toggling',
    anchor: "if(!state.spaceUsed&&!isTyping(e)&&!$('modal').open&&state.selectionVisible)toggleNode(state.sel);",
    next: "if(!state.spaceUsed&&!isTyping(e)&&!$('modal').open&&state.selectionVisible&&!state.relationId&&(!state.multiSelection||state.multiSelection.size<=1))startEdit(state.sel);" },
  { required: true, label: 'first undo cancels a freshly created node',
    anchor: "if(mod&&(k==='z'||k==='y')){e.preventDefault();e.stopPropagation();undo(k==='y'||e.shiftKey);return;}",
    next: "if(mod&&(k==='z'||k==='y')){e.preventDefault();e.stopPropagation();if(k==='z'&&!e.shiftKey&&revision===0&&!undos.length&&!redos.length&&api.state.editing?.creationUndo){api.finish(true);api.undoCreation();return;}undo(k==='y'||e.shiftKey);return;}" },
  { required: false, label: 'editor exposes undoCreation to the host',
    anchor: 'ZInlineEditor.create({state,canvas,toast,finish:finishEdit,prepare:',
    next: 'ZInlineEditor.create({state,canvas,toast,finish:finishEdit,undoCreation:()=>{undo();canvas.focus({preventScroll:true});},prepare:' },
];

function patch(input) {
  if (typeof input !== 'string' || !input.length) throw Error('patch(html) requires the rendered HTML string.');
  let html = input;
  const edits = [];
  for (const edit of EDITS) {
    const count = html.split(edit.anchor).length - 1;
    if (!count) {
      if (!edit.required) continue;
      throw Error('Anchor not found: ' + edit.label);
    }
    assert.equal(count, 1, 'Anchor must match exactly once: ' + edit.label);
    html = html.replace(edit.anchor, () => edit.next);
    edits.push({ label: edit.label, anchor: edit.anchor });
  }
  assert.ok(html.includes('api.undoCreation()'), 'creation undo hook missing after patch');
  assert.ok(html.includes('creationUndo:!!prior&&!prior.map.nodes[id]'), 'creation flag missing after patch');
  return { html, edits, id: ID };
}

module.exports = { patch, ID, EDITS };

