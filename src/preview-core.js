/* Read-only trial changes. The caller owns committing, history and persistence. */
(function(global){
'use strict';
const C=typeof module!=='undefined'&&module.exports?require('./core.js'):global.ZCore;
const R=typeof module!=='undefined'&&module.exports?require('./relations-core.js'):global.ZRelations;
const I=typeof module!=='undefined'&&module.exports?require('./inline-core.js'):global.ZInline;
const V=typeof module!=='undefined'&&module.exports?require('./visual-core.js'):global.ZVisual;
const nodeFields=['fontSize','fontFamily','fontWeight','textColor','fillColor','borderColor','shape','color','mark','nodeWidth'];
function trial(source,spec){
 const m=C.clone(source);
 if(spec.kind==='inline'){
  const n=m.nodes[spec.id];if(!n)throw Error('节点已改变。');const model=I.validate(spec.model);n.title=model.title;
  if(model.inlineImages)n.inlineImages=model.inlineImages;else delete n.inlineImages;
 }else if(spec.kind==='node'){
  if(!nodeFields.includes(spec.field))throw Error('不支持的预览属性。');
  for(const id of new Set(spec.ids||[])){const n=m.nodes[id];if(!n)throw Error('节点已改变。');if(spec.reset)delete n[spec.field];else n[spec.field]=spec.value;}
 }else if(spec.kind==='map'){
  if(spec.field==='layout'){if(!['both','right','left'].includes(spec.value))throw Error('布局无效。');m.layout=spec.value;}
  else m.appearance=V.normalizeAppearance({...m.appearance,[spec.field]:spec.value});
 }else if(spec.kind==='relation'){
  const r=m.relations.find(r=>r.id===spec.id);if(!r)throw Error('关系线已改变。');r.style=R.style({...r.style,[spec.field]:spec.value});
 }else throw Error('不支持的预览类型。');
 return C.validateMap(m);
}
function dragWidth(width,dx,scale,side='right',root=false){return Math.max(80,Math.min(800,Math.round(width+dx/Math.max(.08,scale)*(side==='left'?-1:1)*(root?2:1))));}
const api={trial,dragWidth};if(typeof module!=='undefined'&&module.exports)module.exports=api;global.ZPreviewCore=api;
})(typeof globalThis!=='undefined'?globalThis:this);
