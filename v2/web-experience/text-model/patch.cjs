/* Exact-match patch for the formal 栖思.html.
   Exports patch(html) -> full HTML. Anchors must match exactly once or it throws.
   Never writes to disk sources; the coordinator owns formal integration. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const HERE=__dirname,MODULE_FILE=path.join(HERE,'rich-text-core.js');
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');

function readModule(){return fs.readFileSync(MODULE_FILE,'utf8');}

function patchWithDetails(input){
 if(typeof input!=='string'||!input.length)throw Error('patch(html) requires the formal HTML string.');
 const already=typeof input==='string'&&input.includes('id="qisi-rich-text-core"');
 if(already)return {html:input,edits:[],moduleSHA256:sha(readModule()),alreadyApplied:true};
 let html=input;const edits=[];
 function replace(label,anchor,next,required=true){
  const count=html.split(anchor).length-1;
  if(!count){if(!required)return false;throw Error('Anchor not found exactly once ('+count+'): '+label);}
  assert.equal(count,1,'Anchor must match exactly once ('+count+'): '+label);
  html=html.replace(anchor,()=>next);edits.push({label,anchor:sha(anchor)});return true;
 }

 /* Version support and requiredEditor are shared in src/core.js for browser and CLI. */

 /* ---- 2. Layout: rich nodes measure per run with the real stack/weight/color. ---- */
 replace('layout inline branch',
  'const inlineTitle=n.inlineImages?.length?I.layout(n,{maxWidth:contentMax-30,minWidth:n.nodeWidth||min,minHeight:d===0?70:d===1?42:40,size,measure:s=>measure(s,size,d,visual.stack,visual.weight)}):null;',
  'const inlineTitle=(n.inlineImages?.length||n.textRuns?.length)?I.layout(n,{maxWidth:contentMax-30,minWidth:n.nodeWidth||min,minHeight:d===0?70:d===1?42:40,size,stack:visual.stack,weight:visual.weight,text:visual.text,italic:!!n.fontItalic,underline:!!n.fontUnderline,measure:(s,sz,stack,weight)=>measure(s,sz==null?size:sz,d,stack==null?visual.stack:stack,weight==null?visual.weight:weight)}):null;');

 /* ---- 3. Inline model plumbing: runs survive edit commit, preview and title reset. ---- */
 replace('preview trial inline runs',
  'if(model.inlineImages)n.inlineImages=model.inlineImages;else delete n.inlineImages;',
  'if(model.inlineImages)n.inlineImages=model.inlineImages;else delete n.inlineImages;if(model.textRuns)n.textRuns=model.textRuns;else delete n.textRuns;');
 replace('finishEdit commit runs',
  'm.nodes[id].title=next.title;if(next.inlineImages)m.nodes[id].inlineImages=next.inlineImages;else delete m.nodes[id].inlineImages;',
  'm.nodes[id].title=next.title;if(next.inlineImages)m.nodes[id].inlineImages=next.inlineImages;else delete m.nodes[id].inlineImages;if(next.textRuns)m.nodes[id].textRuns=next.textRuns;else delete m.nodes[id].textRuns;');
 replace('plainTitle drops runs',
  "function plainTitle(n,text){n.title=String(text).replaceAll(OBJECT,'');delete n.inlineImages;return n;}",
  "function plainTitle(n,text){n.title=String(text).replaceAll(OBJECT,'');delete n.inlineImages;delete n.textRuns;return n;}");

 /* ---- 4. Template chain: v6 declares 0.16.0, and specs accept textRuns. ---- */
 /* ---- 5. Inject the model before the first script that reads or migrates persisted data. ----

    The formal bundle loads v2/preset-theme.js, which runs migrateStorage -> C.validateLibrary
    -> C.serializeLibrary. Once runs support is installed, that pass preserves textRuns; before
    it is installed the same pass silently drops them. So the module must be in place before
    qisi-preset-theme.

    The single boundary that satisfies both constraints is the qisi-ecosystem-payload JSON
    script: it sits after every v2 font/media extension that registers the fonts the run
    whitelist reads at install() time, and before the preset migration and app.js. */
 const mediaAnchor='</script>\n<script id="qisi-ecosystem-payload" type="application/json">';
 assert.equal(html.split(mediaAnchor).length-1,1,'ecosystem payload anchor must match exactly once');
 const moduleSource=readModule().replace(/<\/script/gi,'<\\/script');
 /* install() runs here so the preset migration, app.js and every later consumer already see
    the extended engine, while all v2 font/media extensions have already executed. */
 const injected='</script>\n<script id="qisi-rich-text-core">'+moduleSource+'\nQisiRichText.install();</script>\n<script id="qisi-ecosystem-payload" type="application/json">';
 html=html.replace(mediaAnchor,()=>injected);
 edits.push({label:'inject qisi-rich-text-core before the preset migration',anchor:sha(mediaAnchor)});

 if(html.split('id="qisi-rich-text-core"').length-1!==1)throw Error('Module injection is not idempotent.');
 if(html.split('QisiRichText.install').length-1>1)throw Error('Unexpected duplicate install call.');
 assert.ok(html.includes('supported=[0,17,0]'),'Version gate missing');
 assert.ok(html.includes('need16=true'),'requiredEditor run detection missing');
 return {html,edits,moduleSHA256:sha(readModule()),alreadyApplied:false};
}

/* Public contract: patch(html) -> full HTML string, idempotent. */
function patch(input){return patchWithDetails(input).html;}

module.exports={patch,patchWithDetails,readModule,MODULE_FILE};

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

