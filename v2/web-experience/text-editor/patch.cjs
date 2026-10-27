/* Exact-match patch for the formal 栖思.html (text-editor workspace).
   Exports patch(html) -> full HTML string. Anchors must match exactly once or it
   throws; the module injection is idempotent. Never writes to disk sources.

   Composition order the coordinator owns: text-model.patch -> this patch.
   text-model.patch injects QisiRichText and rewrites the finishEdit/preview/layout
   plumbing; this patch only replaces the inline editor and adds the selection UI,
   so the two never claim the same anchor. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const HERE=__dirname;
const EDITOR_FILE=path.join(HERE,'inline-editor-rich.js');
const UI_FILE=path.join(HERE,'qisi-rich-editor.js');
const CSS_FILE=path.join(HERE,'qisi-rich-editor.css');
const EDITOR_ID='qisi-rich-editor-core',UI_ID='qisi-rich-editor-ui',STYLE_ID='qisi-rich-editor';
const CLASSIC_HEAD='<script>/* Node-local rich editing.';
const CLASSIC_TAIL='global.ZInlineEditor={create};\n})(window);\n</script>';
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
const read=p=>fs.readFileSync(p,'utf8');
function readModule(file){return read(file);}
function escapeScript(source){return source.replace(/<\/script/gi,'<\\/script');}

function patchWithDetails(input){
 if(typeof input!=='string'||!input.length)throw Error('patch(html) requires the formal HTML string.');
 const moduleSHA256=sha(readModule(EDITOR_FILE)+readModule(UI_FILE)+readModule(CSS_FILE));
 if(input.includes('id="'+EDITOR_ID+'"')&&input.includes('id="'+UI_ID+'"')){
  return {html:input,edits:[],moduleSHA256,alreadyApplied:true};
 }
 let html=input;const edits=[];
 function replace(label,anchor,next,required=true){
  const count=html.split(anchor).length-1;
  if(!count){if(!required)return false;throw Error('Anchor not found ('+count+'): '+label);}
  assert.equal(count,1,'Anchor must match exactly once ('+count+'): '+label);
  html=html.replace(anchor,()=>next);
  edits.push({label,anchor:sha(anchor)});
  return true;
 }

 /* ---- 1. Replace the classic inline editor with the run-aware editor. ---- */
 const headAt=html.indexOf(CLASSIC_HEAD);
 assert.ok(headAt>=0,'Classic inline editor block is missing');
 const tailAt=html.indexOf(CLASSIC_TAIL,headAt);
 assert.ok(tailAt>headAt,'Classic inline editor block has no matching tail');
 const classic=html.slice(headAt,tailAt+CLASSIC_TAIL.length);
 assert.ok(classic.includes("el.addEventListener('paste',event=>{"),'Classic inline editor block looks wrong');
 assert.ok(classic.includes('pasteImages'),'Classic inline editor block lost image paste');
 const editorSource=escapeScript(readModule(EDITOR_FILE));
 html=html.slice(0,headAt)+'<script id="'+EDITOR_ID+'">'+editorSource+'</script>'+html.slice(headAt+classic.length);
 edits.push({label:'replace classic inline editor',anchor:sha(classic)});

 /* ---- 2. Selection toolbar UI, loaded before the v2 extensions so their
         ZInlineEditor.create wrappers compose around it. ---- */
 replace('inject selection toolbar module','</script>\n<script id="'+EDITOR_ID+'">'+editorSource+'</script>',
  '</script>\n<script id="'+EDITOR_ID+'">'+editorSource+'</script>\n<script id="'+UI_ID+'">'+escapeScript(readModule(UI_FILE))+'</script>');

 /* ---- 3. Toolbar styles in the document head. ---- */
 replace('inject toolbar styles','</head>\n<body class="qisi-v2">','<style id="'+STYLE_ID+'">'+readModule(CSS_FILE).replace(/<\/style/gi,'<\\/style')+'</style>\n</head>\n<body class="qisi-v2">');

 /* ---- 4. Ctrl B / I / U inside the editor formats the selection, not the node.
         Outside editing, the whole-node command still runs unchanged. ---- */
 replace('route Ctrl B/I/U through the selection toolbar',
  "fn=()=>format({b:'bold',i:'italic',u:'underline'}[key]);",
  "fn=()=>{const kind={b:'bold',i:'italic',u:'underline'}[key];if(globalThis.QisiRichEditor&&QisiRichEditor.formatSelection(kind))return;format(kind);};");

 /* ---- 5. The app's outside-click guard must ignore the floating toolbar. ---- */
 replace('keep the editor open for toolbar clicks',
  "if(state.editing&&!e.target.closest('#inline-editor,#inline-image-resizer'))finishEdit();",
  "if(state.editing&&!e.target.closest('#inline-editor,#inline-image-resizer,#qisi-run-toolbar,#qisi-run-popover'))finishEdit();");
 replace('keep table drafts open for toolbar clicks',
  "if(api.state.editing&&!e.target.closest('#inline-editor,#inline-image-resizer')&&!finishing)finishTableDraft();",
  "if(api.state.editing&&!e.target.closest('#inline-editor,#inline-image-resizer,#qisi-run-toolbar,#qisi-run-popover')&&!finishing)finishTableDraft();");

 /* ---- 6. The inspector mirrors node-level emphasis onto the editor box. Runs
         carry their own attributes, so the box keeps node defaults only. ---- */
 replace('inspector keeps run styling authoritative',
  "const inline=$('inline-editor');if(inline&&api.state.editing){const n=m.nodes[api.state.editing.id];inline.style.fontStyle=n.fontItalic?'italic':'normal';inline.style.textDecoration=n.fontUnderline?'underline':'none';}",
  "const inline=$('inline-editor');if(inline&&api.state.editing){/* The editor box owns no decoration: text-decoration propagates and cannot be cancelled by a descendant, so every fragment span carries the resolved value instead. */inline.style.removeProperty('text-decoration');inline.style.removeProperty('font-style');}");

 for(const id of [EDITOR_ID,UI_ID,STYLE_ID])if(html.split('id="'+id+'"').length-1!==1)throw Error('Injection is not idempotent for '+id);
 assert.ok(html.includes('QisiRichEditor.formatSelection'),'Ctrl B/I/U delegation missing');
 assert.ok(!html.includes(CLASSIC_HEAD),'Classic inline editor block survived');
 assert.ok(html.includes('applyRange'),'Run-aware editor missing');
 return {html,edits,moduleSHA256,alreadyApplied:false};
}

/* Public contract: patch(html) -> full HTML string, idempotent, exact-match. */
function patch(input){return patchWithDetails(input).html;}

module.exports={patch,patchWithDetails,readModule,EDITOR_FILE,UI_FILE,CSS_FILE};

if(require.main===module){
 const root=path.resolve(HERE,'../../..');
 const entry=path.join(root,'栖思.html');
 const source=fs.readFileSync(entry,'utf8');
 const result=patchWithDetails(source);
 const out=path.join(HERE,'candidate.html');
 fs.writeFileSync(out,result.html);
 fs.writeFileSync(path.join(HERE,'candidate.json'),JSON.stringify({entry,sourceSHA256:sha(source),candidateSHA256:sha(result.html),moduleSHA256:result.moduleSHA256,edits:result.edits},null,2));
 console.log(JSON.stringify({entry,out,sourceSHA256:sha(source),candidateSHA256:sha(result.html),edits:result.edits.length,idempotent:patch(result.html)===result.html}));
}
