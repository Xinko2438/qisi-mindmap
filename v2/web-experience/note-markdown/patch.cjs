'use strict';
/* Unified Typora-style live-preview Markdown stage for 栖思.html.
   All patches target the compiled HTML deterministically via unique anchors and are idempotent. */

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const vm = require('node:vm');

const HERE = __dirname;
const BUNDLE_ID = 'qisi-note-cm6';
const MODULE_ID = 'qisi-note-markdown';
const STYLE_ID = 'qisi-note-markdown-css';

const read = (file) => fs.readFileSync(path.join(HERE, file), 'utf8');
const escapeScript = (s) => s.replace(/<\/script/gi, '<\\/script');
const escapeStyle = (s) => s.replace(/<\/style/gi, '<\\/style');

function verifyScripts(html) {
  const re = /<script([^>]*)>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[1] || '';
    const body = m[2];
    if (/type\s*=\s*["']application\/(json|ld\+json)["']/i.test(attrs)) continue;
    if (/\ssrc\s*=/i.test(attrs)) continue;
    new vm.Script(body, { filename: 'inline-script' + (attrs ? ' ' + attrs.trim() : '') });
  }
}

function patchWithDetails(input) {
  assert.equal(typeof input, 'string', 'patch expects HTML string');
  if (input.includes('id="' + BUNDLE_ID + '"') && input.includes('id="' + MODULE_ID + '"')) {
    verifyScripts(input);
    return { html: input, edits: 0, alreadyApplied: true };
  }

  let html = input;
  const edits = [];

  function replaceUnique(label, anchor, next) {
    const count = html.split(anchor).length - 1;
    assert.equal(count, 1, 'Expected exactly one anchor for ' + label + ', found ' + count);
    html = html.replace(anchor, () => next);
    edits.push(label);
  }

  const css = escapeStyle(read('note-markdown.css'));
  const bundle = escapeScript(read('cm6-live-bundle.min.js'));
  const runtime = escapeScript(read('note-markdown.js'));

  assert.ok(!/<script[^>]+src=/i.test(bundle), 'CM6 bundle must not contain external script src');

  // 1. Inject note-markdown stylesheet right before </head>
  replaceUnique(
    'inject note-markdown styles',
    '</head>\n<body class="qisi-v2">',
    '<style id="' + STYLE_ID + '">' + css + '</style>\n</head>\n<body class="qisi-v2">'
  );

  // 2. Inject CM6 live-preview bundle + note-markdown runtime immediately before app.js
  // (app.js captures PORTABLE_TEMPLATE at line 5, so modules injected before it stay in portable exports)
  const APP_ANCHOR = '<script>/* 枝间 workbench: local-first, no external scripts or network requests. */';
  replaceUnique(
    'inject CM6 bundle and note-markdown runtime',
    APP_ANCHOR,
    '<script id="' + BUNDLE_ID + '">' + bundle + '</script>\n<script id="' + MODULE_ID + '">' + runtime + '</script>\n' + APP_ANCHOR
  );

  // 3. Destroy active CM6 handle when closing detail panel cleanly
  replaceUnique(
    'hook closeDetail teardown',
    "function closeDetail(){workspaceUI?.captureNote();state.detail=null;$('detail-panel').hidden=true;workspaceUI?.panelChanged();}",
    "function closeDetail(){window.QisiNoteMarkdown?.destroyActive();workspaceUI?.captureNote();state.detail=null;$('detail-panel').hidden=true;workspaceUI?.panelChanged();}"
  );

  // 4. Replace dual-tab showDetail textarea/preview body with unified Typora live-preview surface
  const DETAIL_BODY_ANCHOR = [
    "$('detail-content').innerHTML=`<h2 class=\"detail-title\">${C.esc(C.label(n))}</h2><div class=\"note-tabs\"><button class=\"note-tab ${state.noteMode==='preview'?'active':''}\" data-action=\"note-preview\">阅读</button><button class=\"note-tab ${state.noteMode==='edit'?'active':''}\" data-action=\"note-edit\">编辑备注</button><span class=\"note-length\">Markdown</span></div>${state.noteMode==='edit'?`<textarea id=\"note-editor\" class=\"note-editor\" maxlength=\"100000\" placeholder=\"把详细说明放在这里，主图只保留结构。\" aria-label=\"编辑节点备注\" spellcheck=\"false\">${C.esc(n.note)}</textarea>`:`<div class=\"markdown\" id=\"note-preview\">${C.renderMarkdown(n.note)}</div>`}<div class=\"property-section\"><div class=\"property-row\"><span>节点标记</span><select id=\"node-mark\" aria-label=\"节点标记\">${[['','无'],['todo','待办'],['done','完成'],['star','重点']].map(([v,t])=>`<option value=\"${v}\" ${n.mark===v?'selected':''}>${t}</option>`).join('')}</select></div><div class=\"property-row\"><span>分支颜色</span><div class=\"swatches\">${colors.map(c=>`<button class=\"swatch ${color===c?'selected':''}\" data-color=\"${c}\" style=\"background:${c}\" aria-label=\"设置颜色 ${c}\"></button>`).join('')}<button class=\"text-button\" data-action=\"reset-color\">继承</button></div></div><div class=\"property-row\"><span>字号</span><select id=\"node-font\" aria-label=\"节点字号\"><option value=\"\">自动</option>${Array.from({length:39},(_,i)=>i+10).map(s=>`<option value=\"${s}\" ${n.fontSize===s?'selected':''}>${s} px</option>`).join('')}</select></div>${top?`<div class=\"property-row\"><span>分支方向</span><select id=\"node-side\" aria-label=\"分支方向\"><option value=\"\">自动</option><option value=\"left\" ${n.side==='left'?'selected':''}>左侧</option><option value=\"right\" ${n.side==='right'?'selected':''}>右侧</option></select></div>`:''}<div class=\"property-row\"><span>${n.children.length} 个直接子节点</span><button class=\"text-button\" data-action=\"link-node\">建立关系线</button></div></div>`;",
    " workspaceUI?.decorateNote(id);workspaceUI?.panelChanged(changed);",
    " if(state.noteMode==='edit')$('note-editor').addEventListener('input',e=>{const note=e.target.value,had=!!map().nodes[id].note;const ok=commit(m=>{if(m.nodes[id])m.nodes[id].note=note;},'编辑备注',{group:'note-'+id,render:false});if(!ok&&map().nodes[id].note!==note)e.target.value=map().nodes[id].note;workspaceUI?.noteEdited(id,map().nodes[id].note);if(had!==!!map().nodes[id].note){renderSidebar();renderMap();}});",
    " $('node-mark').addEventListener('change',e=>action(e.target.value?'mark-'+e.target.value:'mark-clear'));",
    " $('node-font').addEventListener('change',e=>{const v=Number(e.target.value);commit(m=>{if(v)m.nodes[id].fontSize=v;else delete m.nodes[id].fontSize;},'修改字号');});",
    " $('node-side')?.addEventListener('change',e=>{const v=e.target.value;commit(m=>{if(v)m.nodes[id].side=v;else delete m.nodes[id].side;},'更改方向');});",
  ].join('\n');

  const DETAIL_BODY_NEXT =
    "window.QisiNoteMarkdown.mountDetail({id,node:n,color,top,changed,mode,map,commit,renderSidebar,renderMap,workspaceUI,inspectorUI,action});";

  replaceUnique('replace showDetail note body with unified live preview', DETAIL_BODY_ANCHOR, DETAIL_BODY_NEXT);

  verifyScripts(html);
  assert.ok(!/<script[^>]+src=/i.test(html), 'Output HTML must stay single-file offline');

  return { html, edits: edits.length, alreadyApplied: false };
}

function patch(html) {
  return patchWithDetails(html).html;
}

module.exports = { patch, patchWithDetails, BUNDLE_ID, MODULE_ID, STYLE_ID };
