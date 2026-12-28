'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const C=require('../src/core.js'),R=require('../src/reuse.js');
function makeMap(){return R.fromSpec({title:'Root',children:[{title:'A',ref:'a'},{title:'B',ref:'b'}],relations:[{from:'a',to:'b',style:{endArrow:'triangle'}}]});}
test('new styles advertise minimum editor 0.17 without upgrading ordinary maps',()=>{
 const map=makeMap(),lib=R.library(map);assert.equal(C.requiredEditor(lib),'0.17.0');
 const roundtrip=C.validateLibrary(JSON.parse(C.serializeLibrary(lib)));assert.equal(roundtrip.minEditor,'0.17.0');
 assert.equal(C.requiredEditor(R.library(C.newMap('plain'))),'0.8.0');
});
test('new style survives template v7 and old templates remain readable',()=>{
 const template=R.saveTemplate(makeMap(),'New style');const serialized=R.templateText(template),raw=JSON.parse(serialized);
 assert.equal(raw.version,7);assert.equal(raw.minEditor,'0.17.0');assert.equal(R.parseTemplate(serialized).map.relations[0].style.endArrow,'triangle');
 const legacy=R.templateText(R.saveTemplate(C.newMap('plain'),'Old'));assert.equal(JSON.parse(legacy).version,3);assert.ok(R.parseTemplate(legacy));
});
test('new styles in snapshots and custom templates also require 0.17',()=>{
 const map=makeMap(),simple=C.newMap('plain'),t=R.saveTemplate(map,'New');
 assert.equal(C.requiredEditor({maps:[simple],templates:[],snapshots:[{map}]}),'0.17.0');
 assert.equal(C.requiredEditor({maps:[simple],templates:[t],snapshots:[]}),'0.17.0');
});
test('each new shape, whether node-specific or map-default, marks its version',()=>{
 for(const shape of ['ellipse','diamond','hexagon']){
  const node=C.newMap('node');node.nodes[node.rootId].shape=shape;assert.equal(C.requiredEditor(R.library(node)),'0.17.0',shape+' node');
  const map=C.newMap('map');map.appearance={nodeShape:shape};assert.equal(C.requiredEditor(R.library(map)),'0.17.0',shape+' map');
 }
});
test('standalone core refuses rich text that it cannot preserve',()=>{
 const map=C.newMap('rich');map.nodes[map.rootId].textRuns=[{start:0,end:4,style:{fontWeight:600}}];assert.throws(()=>C.validateMap(map),/富文本/);
});
test('standalone core refuses rich text in snapshots rather than silently dropping history',()=>{
 const active=C.newMap('plain'),snapshot=C.newMap('rich');snapshot.nodes[snapshot.rootId].textRuns=[{start:0,end:4,style:{fontWeight:600}}];
 const raw={format:'zhijian',version:1,minEditor:'0.16.0',libraryId:'safe',activeId:active.id,maps:[active],snapshots:[{id:'snap',map:snapshot}]};
 assert.throws(()=>C.validateLibrary(raw),/富文本/);
});
test('standalone content importer refuses rich text instead of dropping its formatting',()=>{
 assert.throws(()=>R.fromSpec({title:'AB',textRuns:[{start:0,end:1,style:{fontWeight:600}}]}),/富文本/);
});
test('presence of an uninstalled rich module cannot bypass the content import guard',()=>{
 const previous=global.QisiRichText;global.QisiRichText={};try{assert.throws(()=>R.fromSpec({title:'AB',textRuns:[{start:0,end:1,style:{fontWeight:600}}]}),/富文本/);}finally{if(previous===undefined)delete global.QisiRichText;else global.QisiRichText=previous;}
});
test('standalone core rejects editor-only styling and layout instead of silently losing it',()=>{
 for(const kind of ['fontItalic','fontUnderline','summaryOf','summaryOffset','layoutMode','pathMode','labelItalic','labelUnderline','tableTheme']){
  const m=C.newMap('x'),n=m.nodes[m.rootId];
  if(kind==='fontItalic'||kind==='fontUnderline')n[kind]=true;
  else if(kind==='summaryOf')n.summaryOf=['another'];
  else if(kind==='summaryOffset')n.summaryOffset={x:1,y:2};
  else if(kind==='layoutMode'||kind==='pathMode')m.appearance={[kind]:kind==='layoutMode'?'radial':'orthogonal'};
  else if(kind==='tableTheme')n.table={markdown:'| A |\n|---|\n| B |',theme:'grid'};
  else {const other=C.addNode(m,m.rootId,'other');m.relations=[{id:'r',from:m.rootId,to:other,label:'r',style:{[kind]:true}}];}
  assert.throws(()=>C.validateMap(m),/不支持|富文本/,kind);
 }
});
test('standalone core refuses editor-only styling hidden in snapshots',()=>{
 const active=C.newMap('active'),snap=C.newMap('saved');snap.nodes[snap.rootId].fontItalic=true;
 const raw={format:'zhijian',version:1,minEditor:'0.16.0',libraryId:'safe',activeId:active.id,maps:[active],snapshots:[{id:'snap',map:snap}]};
 assert.throws(()=>C.validateLibrary(raw),/不支持/);
});
test('standalone core refuses snapshot-only extended fonts instead of discarding history',()=>{
 for(const kind of ['node','relation']){
  const active=C.newMap('active'),snap=C.newMap('saved');
  if(kind==='node')snap.nodes[snap.rootId].fontFamily='yahei';
  else {const other=C.addNode(snap,snap.rootId,'other');snap.relations=[{id:'r',from:snap.rootId,to:other,label:'r',style:{labelFontFamily:'yahei'}}];}
  const raw={format:'zhijian',version:1,minEditor:'0.16.0',libraryId:'safe',activeId:active.id,maps:[active],snapshots:[{id:'snap',map:snap}]};
  assert.throws(()=>C.validateLibrary(raw),/不支持/,kind);
 }
});
test('extended fonts in node and relation snapshots advertise the compatible editor version',()=>{
 for(const kind of ['node','relation']){
  const active=C.newMap('active'),snap=C.newMap('saved');
  if(kind==='node')snap.nodes[snap.rootId].fontFamily='yahei';
  else {const other=C.addNode(snap,snap.rootId,'other');snap.relations=[{id:'r',from:snap.rootId,to:other,label:'r',style:{labelFontFamily:'yahei'}}];}
  assert.equal(C.requiredEditor({maps:[active],snapshots:[{map:snap}],templates:[]}),'0.16.0',kind);
 }
});
test('standalone spec importer refuses editor-only style instead of dropping it',()=>{
 assert.throws(()=>R.fromSpec({title:'A',fontItalic:true}),/不支持/);
});
test('standalone relation importer refuses extended label styling instead of dropping it',()=>{
 assert.throws(()=>R.fromSpec({title:'A',ref:'a',children:[{title:'B',ref:'b'}],relations:[{from:'a',to:'b',style:{labelItalic:true}}]}),/不支持/);
});
test('existing 0.14 relation-label templates round-trip through a supported template version',()=>{
 const m=R.fromSpec({title:'root',children:[{title:'a',ref:'a'},{title:'b',ref:'b'}],relations:[{from:'a',to:'b',style:{labelColor:'#123456'}}]});
 assert.equal(C.requiredEditor({maps:[m]}),'0.14.0');
 const text=R.templateText(R.saveTemplate(m,'label')),raw=JSON.parse(text);
 assert.equal(raw.version,6);assert.equal(raw.minEditor,'0.16.0');
 const v6=JSON.stringify({...raw,minEditor:'0.14.0'});
 assert.equal(R.parseTemplate(v6).map.relations[0].style.labelColor,'#123456');
 assert.equal(R.parseTemplate(text).map.relations[0].style.labelColor,'#123456');
});
