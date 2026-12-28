'use strict';
/* Task-mark & fold polish patch: places symmetrical AffectUI checkboxes in the card's
   outer top corner without squeezing text, and renders trimmed branch-stem fold controls. */

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const MODULE_ID = 'qisi-task-mark';
const MODULE_FILE = path.join(__dirname, 'task-mark.js');
const NL = String.fromCharCode(10);
const DQ = String.fromCharCode(34);

function readModule() {
  return fs.readFileSync(MODULE_FILE, 'utf8');
}

function patchWithDetails(html) {
  assert.equal(typeof html, 'string', 'patch expects the full HTML string');
  if (html.includes('id=' + DQ + MODULE_ID + DQ)) {
    return { html, edits: 0, injected: false };
  }

  let out = html;
  const edits = [];

  function replaceUnique(label, anchor, next) {
    const count = out.split(anchor).length - 1;
    assert.equal(count, 1, 'Expected exactly one anchor for ' + label + ', found ' + count);
    out = out.replace(anchor, () => next);
    edits.push(label);
  }

  // 1. Inject task-mark helper before preset migration / app script.
  const PAYLOAD_ANCHOR = '<script id="qisi-ecosystem-payload" type="application/json">';
  replaceUnique(
    'inject task-mark helper',
    PAYLOAD_ANCHOR,
    '<script id=' + DQ + MODULE_ID + DQ + '>' + readModule().replace(/<\/script/gi, '<\\/script') + '</script>' + NL + PAYLOAD_ANCHOR
  );

  // 2. Hide .task-badge and .fold on active editing proxy, and add AffectUI checkbox & trimmed stem fold styles.
  const PROXY_ANCHOR = '.map-node.editing-proxy>.node-box,.map-node.editing-proxy>.selection-halo,.map-node.editing-proxy>.node-underline,.map-node.editing-proxy .node-title,.map-node.editing-proxy .node-inline-title{visibility:hidden}';
  const PROXY_AND_MARK_CSS = [
    '.map-node.editing-proxy>.node-box,.map-node.editing-proxy>.selection-halo,.map-node.editing-proxy>.node-underline,.map-node.editing-proxy>.task-badge,.map-node.editing-proxy>.fold,.map-node.editing-proxy .node-title,.map-node.editing-proxy .node-inline-title{visibility:hidden}',
    '.qisi-v2 .task-badge[data-task-toggle]{cursor:pointer}',
    '.qisi-v2 .task-badge .task-badge-box{transition:stroke .14s ease,fill .14s ease}',
    '.qisi-v2 .task-badge[data-mark-kind="todo"][data-task-toggle]:hover .task-badge-box{stroke:#7A827E;fill:#F7F9F8}',
    '.qisi-v2 .task-badge[data-mark-kind="done"][data-task-toggle]:hover .task-badge-box{fill:#17603B}',
    '.qisi-v2 .map-node .fold rect.fold-pill{fill:#ffffff;stroke:var(--qisi-fold-stroke,#c7cdca);stroke-width:.95;stroke-opacity:.74;transition:fill .12s ease,stroke-opacity .12s ease,stroke-width .12s ease}',
    '.qisi-v2 .map-node .fold[data-collapsed="1"] rect.fold-pill{fill:#ffffff;stroke:var(--qisi-fold-stroke,#b8c0bc);stroke-width:1.05;stroke-opacity:.88}',
    '.qisi-v2 .map-node .fold .fold-minus{stroke:var(--qisi-fold-stroke,#8a928d);stroke-width:1.1;stroke-opacity:.82;transition:stroke-opacity .12s ease}',
    '.qisi-v2 .map-node .fold text.fold-count{fill:#505853;font-family:var(--ui);font-size:7.5px;font-weight:600;pointer-events:none}',
    '.qisi-v2 .map-node .fold:hover rect.fold-pill{fill:#f5f7f5;stroke-opacity:1;stroke-width:1.15}',
    '.qisi-v2 .map-node .fold:hover .fold-minus{stroke-opacity:1}',
    '.qisi-v2 .map-node .fold:hover text.fold-count{fill:#262b28}'
  ].join('');
  replaceUnique('task-badge and fold CSS rules', PROXY_ANCHOR, PROXY_AND_MARK_CSS);

  // 3. Reserve symmetric corner breathing room (+18px) on marked auto-width cards without altering wrap or centering.
  replaceUnique(
    'core box() symmetric mark corner padding',
    'const lines=wrap(n.title,(__shapeWidth||contentMax)-30,s=>measure(s,size,d,visual.stack,visual.weight));const inlineTitle=(n.inlineImages?.length||n.textRuns?.length)?I.layout(n,{maxWidth:contentMax-30,minWidth:__shapeWidth||min,minHeight:d===0?70:d===1?42:40,size,stack:visual.stack,weight:visual.weight,text:visual.text,italic:!!n.fontItalic,underline:!!n.fontUnderline,measure:(s,sz,stack,weight)=>measure(s,sz==null?size:sz,d,stack==null?visual.stack:stack,weight==null?visual.weight:weight)}):null;const titleWidth=inlineTitle?.w||(__shapeWidth||Math.min(contentMax,Math.max(min,...lines.map(s=>measure(s,size,d,visual.stack,visual.weight)+30)))),',
    'const lines=wrap(n.title,(__shapeWidth||contentMax)-30,s=>measure(s,size,d,visual.stack,visual.weight));const inlineTitle=(n.inlineImages?.length||n.textRuns?.length)?I.layout(n,{maxWidth:contentMax-30,minWidth:__shapeWidth||min,minHeight:d===0?70:d===1?42:40,size,stack:visual.stack,weight:visual.weight,text:visual.text,italic:!!n.fontItalic,underline:!!n.fontUnderline,measure:(s,sz,stack,weight)=>measure(s,sz==null?size:sz,d,stack==null?visual.stack:stack,weight==null?visual.weight:weight)}):null;const __markPad=(n.mark&&!n.nodeWidth)?(globalThis.QisiTaskMark?globalThis.QisiTaskMark.MARK_PAD:18):0;const titleWidth=(inlineTitle?(inlineTitle.w+(n.nodeWidth?0:__markPad)):(__shapeWidth||(Math.min(contentMax,Math.max(min,...lines.map(s=>measure(s,size,d,visual.stack,visual.weight)+30)))+__markPad))),'
  );

  // 4. Replace legacy corner circle+Unicode .task-badge with QisiTaskMark.nodeBadge.
  const BADGE_ANCHOR = "if(n.mark)html+=`<g class=\"task-badge\"${controls?` data-task-toggle=\"${E(n.id)}\" role=\"button\" aria-label=\"${n.mark==='todo'?'标记为完成':n.mark==='done'?'标记为待办':'重点节点'}\"` :''}><circle cx=\"7\" cy=\"5\" r=\"9\" fill=\"${n.mark==='star'?'#fff6dc':'#eef5ef'}\" stroke=\"#b6cbb8\"/><text x=\"7\" y=\"9\" text-anchor=\"middle\" font-family=\"${E(V.FONTS.sans)}\" font-size=\"12\" fill=\"#648270\">${{todo:'□',done:'✓',star:'★'}[n.mark]}</text></g>`;".replace("` :''", "`:''");
  replaceUnique(
    'graphics task-badge vector svg',
    BADGE_ANCHOR,
    'if(n.mark)html+=globalThis.QisiTaskMark.nodeBadge(n,b,controls,E,m,V);'
  );

  // 5. Replace legacy .fold square button with trimmed stem QisiTaskMark.foldButton.
  const FOLD_ANCHOR = "if(controls&&n.children.length&&b.d!==0){const fx=b.side==='left'?-9:b.w+9;html+=`<g class=\"fold\" data-fold=\"${E(b.id)}\" transform=\"translate(${fx},${b.h/2})\" role=\"button\" aria-label=\"${n.collapsed?'展开子节点':'收起子节点'}\"><rect x=\"-8\" y=\"-8\" width=\"16\" height=\"16\" rx=\"4\"/><text text-anchor=\"middle\" y=\"3.5\">${n.collapsed?n.children.length:'\u2212'}</text></g>`;}";
  replaceUnique(
    'graphics trimmed stem fold button',
    FOLD_ANCHOR,
    'if(controls&&n.children.length&&b.d!==0)html+=globalThis.QisiTaskMark.foldButton(n,b,controls,E,m,V);'
  );

  // 6. Replace Inspector picker mark samples with matching vector SVGs.
  replaceUnique(
    'visual-choices mark pickerSample',
    "if(field==='mark')return '<span class=\"mark-sample\">'+({'':'○',todo:'□',done:'✓',star:'☆'}[value]||'○')+'</span>';",
    "if(field==='mark')return globalThis.QisiTaskMark.pickerSample(value);"
  );

  // 7. Sync semantic task colors whenever node mark changes (checkbox click, Inspector, batch, hover preview).
  replaceUnique(
    'features mark auto palette sync',
    "function mark(value){commit(m=>{if(value)m.nodes[state.sel].mark=value;else delete m.nodes[state.sel].mark;},'修改节点标记');if(state.detail?.type==='node')api.showDetail(state.sel);}",
    "function mark(value){commit(m=>{globalThis.QisiTaskMark.applyMarkToNode(m.nodes[state.sel],value);},'修改节点标记');if(globalThis.Zhijian){const el=document.getElementById('inspector-slot');if(el&&!document.getElementById('appearance-panel')?.hidden){const sel=document.getElementById('dock-node-mark');if(sel)sel.value=value||'';}}if(state.detail?.type==='node')api.showDetail(state.sel);}"
  );

  replaceUnique(
    'appearance mark auto palette sync',
    "if(e.target.id==='dock-node-mark'){changeNode('mark',e.target.value,!e.target.value);refresh();return;}",
    "if(e.target.id==='dock-node-mark'){const v=e.target.value,ids=nodes();if(ids.length)commit(d=>{for(const id of ids)globalThis.QisiTaskMark.applyMarkToNode(d.nodes[id],v);},'修改节点标记',{group:'appearance:'+map().id+':'+state.sel+':'+scope+':mark'});refresh(true);return;}"
  );

  replaceUnique(
    'batch mark auto palette sync',
    "if(field==='mark'){if(value)m.nodes[id].mark=value;else delete m.nodes[id].mark;}",
    "if(field==='mark'){globalThis.QisiTaskMark.applyMarkToNode(m.nodes[id],value);}"
  );

  replaceUnique(
    'preview-core mark auto palette sync',
    "for(const id of new Set(spec.ids||[])){const n=m.nodes[id];if(!n)throw Error('节点已改变。');if(spec.reset)delete n[spec.field];else n[spec.field]=spec.value;}",
    "for(const id of new Set(spec.ids||[])){const n=m.nodes[id];if(!n)throw Error('节点已改变。');if(spec.field==='mark'&&globalThis.QisiTaskMark?.applyMarkToNode)globalThis.QisiTaskMark.applyMarkToNode(n,spec.reset?'':spec.value);else if(spec.reset)delete n[spec.field];else n[spec.field]=spec.value;}"
  );

  return { html: out, edits: edits.length, injected: true };
}

function patch(html) {
  return patchWithDetails(html).html;
}

module.exports = { patch, patchWithDetails, readModule, MODULE_ID, MODULE_FILE };
