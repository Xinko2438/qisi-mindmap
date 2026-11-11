'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../src/core.js'),V=require('../src/visual-core.js'),G=require('../src/graphics.js'),CF=require('../v2/web-experience/container/container-fit.js');
const shapes=['ellipse','diamond','hexagon'];
function markupElement(html,cls){const m=html.match(new RegExp('<(rect|ellipse|polygon) class="'+cls+'"([^>]*)/>'));assert.ok(m,'missing '+cls);const attrs=Object.fromEntries([...m[2].matchAll(/([\w-]+)="([^"]*)"/g)].map(x=>[x[1],x[2]]));return {tag:m[1],attrs};}
test('selection and hover outline overlays the original border without a second gap',()=>{
 for(const shape of ['rounded','square','pill','ellipse','diamond','hexagon','underline','none']){
  const m=C.newMap('主题');m.nodes[m.rootId].shape=shape;const valid=C.validateMap(m),layout=C.layout(valid),markup=G.nodeMarkup(valid,layout.byId[valid.rootId],{selected:true});
  const box=markupElement(markup,'node-box'),halo=markupElement(markup,'selection-halo');assert.equal(halo.tag,box.tag,shape);
  const keys=box.tag==='polygon'?['points']:box.tag==='ellipse'?['cx','cy','rx','ry']:['width','height','rx'];
  for(const key of keys)assert.equal(halo.attrs[key],box.attrs[key],shape+' '+key);
  if(box.tag==='rect'){assert.equal(Number(halo.attrs.x||0),0,shape+' x');assert.equal(Number(halo.attrs.y||0),0,shape+' y');}
 }
});
for(const shape of shapes){
 test(shape+' validates and survives map and complete JSON',()=>{const m=C.newMap('示例'),n=m.nodes[m.rootId];n.shape=shape;let v=C.validateMap(m);assert.equal(v.nodes[v.rootId].shape,shape);let lib=C.validateLibrary({format:'zhijian',version:1,libraryId:'test',activeId:v.id,maps:[v],docs:[]});assert.equal(C.validateLibrary(JSON.parse(C.serializeLibrary(lib))).maps[0].nodes[v.rootId].shape,shape);assert.equal(V.normalizeAppearance({nodeShape:shape}).nodeShape,shape);});
 test(shape+' selection outline follows the shape',()=>{const m=C.newMap('示例');m.nodes[m.rootId].shape=shape;const valid=C.validateMap(m),layout=C.layout(valid),html=G.nodeMarkup(valid,layout.byId[valid.rootId],{selected:true});assert.match(html,shape==='ellipse'?/<ellipse class="selection-halo"/:/<polygon class="selection-halo"/);});
 test(shape+' is drawn by common canvas/export renderer',()=>{const m=C.newMap('示例');m.nodes[m.rootId].shape=shape;const valid=C.validateMap(m),layout=C.layout(valid),html=G.nodeMarkup(valid,layout.byId[valid.rootId]),svg=G.svgDocument(valid,layout);for(const value of [html,svg])assert.match(value,shape==='ellipse'?/<ellipse class="node-box"/:/<polygon class="node-box"/);});
 test(shape+' content fits mathematical silhouette',()=>{let w=240,h=80;const f=CF.fitBox({shape,w,h,stackH:h,bands:[{w:w,h:h,top:0}],padH:0});assert.ok(f);let x=w/f.w,y=h/f.h;if(shape==='ellipse')assert.ok(x*x+y*y<=1,JSON.stringify(f));if(shape==='diamond')assert.ok(x+y<=1,JSON.stringify(f));if(shape==='hexagon')assert.ok(x<=1-y/2,JSON.stringify(f));});
}
for(const shape of shapes){
 test(shape+' pinned widths remain stable when no media forces a larger width',()=>{const width=240;const content=CF.contentWidthForShape(shape,width);const f=CF.fitBox({shape,w:content,h:80,nodeWidth:width,stackH:80,bands:[{w:content,h:80,top:0}],padH:0});assert.equal(f.w,width);});
}
for(const shape of shapes){
 test(shape+' compact short content does not double the original box',()=>{const f=CF.fitBox({shape,w:180,h:40,stackH:40,bands:[{w:56,h:20,top:10}],padH:4});assert.ok(f.w<=180,'short title width unexpectedly enlarged');assert.ok(f.h<=60,'short title height unexpectedly enlarged');});
}
for(const shape of shapes){
 test(shape+' media can grow width rather than create excessive empty height',()=>{const f=CF.fitBox({shape,w:268,h:300,nodeWidth:240,policy:'shape',stackH:300,bands:[{w:240,h:100,top:180}],padH:0});assert.ok(f.w>=268);assert.ok(f.h<=600,'media frame has excessive vertical whitespace');});
}
