'use strict';
/* 栖思 interaction patch (composable).
 *
 *   patch(html)             -> complete HTML string
 *   patchWithDetails(html)  -> {html, edits, alreadyApplied, sha256, scripts}
 *
 * Input must be the current formal entry, or another candidate that already
 * carries the universal creation-undo fix. Every anchor must match exactly
 * once, otherwise this throws. Injection is idempotent: applying the patch to
 * its own output returns an identical string. The input is never mutated.
 *
 * Two behaviour changes, both owned by the "interaction" workstream:
 *   A. Selecting or switching nodes no longer forces the right inspector open.
 *      The panel follows selection only while it is already open. Explicit
 *      entries (B / F4 / property, note, image and table commands) still open it.
 *   B. New nodes, roots and their edges get a short presentation-only entry
 *      transition driven by a real creation transaction, so Tab / Enter / root
 *      Enter / Ctrl+Enter / node menu / blank double click are all covered
 *      without blocking input.
 *
 * All injections use replacement callbacks so that characters such as $& in the
 * module source can never be reinterpreted by String.prototype.replace.
 */
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),vm=require('node:vm');
const HERE=__dirname;
const MODULE_JS=fs.readFileSync(path.join(HERE,'interaction.js'),'utf8');
const MODULE_CSS=fs.readFileSync(path.join(HERE,'interaction.css'),'utf8');
const STYLE_ID='qisi-interaction-css',SCRIPT_ID='qisi-interaction';
const digest=s=>crypto.createHash('sha256').update(s).digest('hex');

const SELECTION_ANCHOR="if(selectionIds().length){collapsed=false;persist();}key='';sync(true);if(selectionIds().length)api.panelChanged(true);}";
const SELECTION_NEXT="key='';sync(true);if(!collapsed&&selectionIds().length)api.panelChanged(true);}";
const COMMIT_ANCHOR="snapshot('编辑前自动快照',false,before);m.updatedAt=new Date().toISOString();scheduleSave();";
const COMMIT_NEXT="snapshot('编辑前自动快照',false,before);window.QisiInteraction?.begin(before,m,label,render);m.updatedAt=new Date().toISOString();scheduleSave();";
const RENDER_ANCHOR='appearanceUI?.refresh();inspectorUI?.sync();stageUI?.sync();visualUI?.sync();';
const RENDER_NEXT=RENDER_ANCHOR+'window.QisiInteraction?.rendered();';
const HEAD_ANCHOR='\n</style>\n</head>\n<body class="qisi-v2">';
/* The module is injected immediately BEFORE the application script. app.js
   captures document.documentElement.outerHTML at its first statement to build
   the portable export, so a module injected after it would be missing from that
   export. All engine modules are already parsed at this point, and the module
   only exposes functions the app calls at runtime through optional chaining. */
const APP_ANCHOR='<script>/* 枝间 workbench: local-first, no external scripts or network requests. */';

const count=(haystack,needle)=>haystack.split(needle).length-1;

/* Compile every inline script so a broken injection is caught at build time. */
function verifyScripts(html){
 const scripts=[];
 const re=/<script([^>]*)>([\s\S]*?)<\/script>/g;
 let m;
 while((m=re.exec(html))){
  const attrs=m[1]||'',body=m[2];
  if(/type\s*=\s*["']application\/(json|ld\+json)["']/i.test(attrs))continue;
  if(/\ssrc\s*=/i.test(attrs))continue;
  scripts.push({attrs:attrs.trim(),body});
 }
 scripts.forEach((s,i)=>new vm.Script(s.body,{filename:'inline-script-'+i+(s.attrs?' '+s.attrs:'')}));
 return scripts.length;
}

function patchWithDetails(input){
 assert.equal(typeof input,'string','patch(html) expects the HTML source string');
 let html=input;
 const edits=[];
 const alreadyApplied=html.includes('id="'+STYLE_ID+'"')&&html.includes('id="'+SCRIPT_ID+'"');
 if(alreadyApplied){
  verifyScripts(html);
  return {html,edits:[],alreadyApplied:true,sha256:digest(html),scripts:verifyScripts(html)};
 }

 function replaceOnce(anchor,next,label){
  const n=count(html,anchor);
  assert.equal(n,1,label+': expected exactly one anchor, found '+n+' :: '+JSON.stringify(anchor.slice(0,80)));
  html=html.replace(anchor,()=>next);
  edits.push({label,anchor,next});
 }

 replaceOnce(SELECTION_ANCHOR,SELECTION_NEXT,'selection-does-not-force-open');
 replaceOnce(COMMIT_ANCHOR,COMMIT_NEXT,'commit-records-creation-transaction');
 replaceOnce(RENDER_ANCHOR,RENDER_NEXT,'renderMap-settles-creation-transition');

 assert.equal(count(html,HEAD_ANCHOR),1,'style injection anchor must be unique');
 assert.equal(count(html,APP_ANCHOR),1,'application script anchor must be unique');
 html=html.replace(HEAD_ANCHOR,()=>'\n</style>\n<style id="'+STYLE_ID+'">'+MODULE_CSS+'</style>\n</head>\n<body class="qisi-v2">');
 html=html.replace(APP_ANCHOR,()=>'<script id="'+SCRIPT_ID+'">'+MODULE_JS+'</script>\n'+APP_ANCHOR);
 edits.push({label:'inject-style'},{label:'inject-script'});

 assert.ok(html.includes('creationUndo:!!prior&&!prior.map.nodes[id]'),'universal creation-undo fix was lost');
 assert.ok(html.includes('api.undoCreation()'),'universal creation-undo fix was lost');
 assert.equal(count(html,'id="'+SCRIPT_ID+'"'),1,'interaction script must be injected once');
 assert.equal(count(html,'id="'+STYLE_ID+'"'),1,'interaction style must be injected once');
 assert.equal(count(html,'window.QisiInteraction?.begin('),1,'creation transaction hook must appear once');
 assert.equal(count(html,'window.QisiInteraction?.rendered('),1,'creation settle hook must appear once');
 assert.ok(!html.includes(SELECTION_ANCHOR),'forced auto-open anchor still present');
 assert.ok(html.includes(MODULE_JS),'module source must be embedded byte-for-byte');
 const scripts=verifyScripts(html);
 return {html,edits,alreadyApplied:false,sha256:digest(html),scripts};
}

function patch(html){return patchWithDetails(html).html;}

module.exports={patch,patchWithDetails,verifyScripts,STYLE_ID,SCRIPT_ID,MODULE_JS,MODULE_CSS,digest};

if(require.main===module){
 const entry=path.resolve(__dirname,'../../../栖思.html');
 const target=process.argv[2]?path.resolve(process.argv[2]):path.join(__dirname,'candidate.html');
 const source=fs.readFileSync(entry,'utf8');
 const first=patchWithDetails(source);
 const again=patchWithDetails(first.html);
 assert.equal(again.html,first.html,'patch must be idempotent');
 assert.equal(again.alreadyApplied,true,'second application must be detected');
 assert.equal(typeof first.html,'string');
 fs.writeFileSync(target,first.html);
 fs.writeFileSync(path.join(__dirname,'build.json'),JSON.stringify({
  at:new Date().toISOString(),entry,entrySHA256:digest(source),candidate:target,
  candidateSHA256:digest(first.html),bytes:Buffer.byteLength(first.html),
  moduleSHA256:digest(MODULE_JS),cssSHA256:digest(MODULE_CSS),inlineScripts:first.scripts,
  edits:first.edits.map(e=>({label:e.label})),alreadyApplied:first.alreadyApplied,idempotent:true},null,2));
 console.log(JSON.stringify({candidate:target,sha256:first.sha256,edits:first.edits.length,scripts:first.scripts,idempotent:true}));
}

