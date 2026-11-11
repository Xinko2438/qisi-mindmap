/* Transient trial rendering and direct width handles. No draft enters the document. */
(function(global){
'use strict';
function create(api){
 const C=global.ZCore,P=global.ZPreviewCore,{state,map,canvas,commit}=api,NS='http://www.w3.org/2000/svg';
 const layer=document.createElementNS(NS,'g');layer.id='node-width-handles';document.getElementById('world').append(layer);
 let active=null,drag=null,lastGripClick=null,hoverSide=null,hoverNodeId=null;
 function sync(layout=state.layout){
  if(drag)return;
  layer.replaceChildren();
  if(!state.selectionVisible||state.multiSelection?.size>1||state.relationId||state.linkFrom||state.editing||state.pointer?.moved||active)return;
  const b=layout?.byId[state.sel];if(!b||!hoverSide||hoverNodeId!==state.sel)return;drawGrip(b,hoverSide);
 }
 function drawGrip(b,side){
  const h=document.createElementNS(NS,'rect'),k=map().view.k,w=7/k,height=18/k;
  for(const [name,v]of Object.entries({x:(side==='left'?b.x:b.x+b.w)-w/2,y:b.y+(b.h-height)/2,width:w,height,rx:3/k,'vector-effect':'non-scaling-stroke',tabindex:0,role:'slider','aria-label':side==='left'?'拖动节点左边调整宽度':'拖动节点右边调整宽度','aria-valuemin':80,'aria-valuemax':800,'aria-valuenow':Math.round(map().nodes[b.id].nodeWidth||b.w),'data-width-side':side,'data-width-node':b.id,class:'node-width-grip'}))h.setAttribute(name,String(v));
  const tip=document.createElementNS(NS,'title');tip.textContent='拖动调宽 · 双击恢复自动';h.append(tip);layer.append(h);
 }
 function show(spec,owner='style'){
  if(state.conflict&&owner!=='inline')return null;
  if(owner==='style'&&(state.editing||drag||state.pointer?.moved))return null;
  const draft=P.trial(map(),spec),layoutPreview=owner==='style'&&spec.kind==='map'&&spec.field==='layout';active={owner,spec,mapId:map().id,layoutPreview};state.canvasTrial={owner};
  layer.replaceChildren();const layout=api.paint(draft,owner==='inline'?spec.id:null);if(layoutPreview){active.previewDraft=draft;active.previewLayout=layout;api.fitPreview(draft,layout);}if(owner==='width'&&drag&&layout.byId[drag.id])drawGrip(layout.byId[drag.id],drag.side);return layout;
 }
 function clear(owner){if(!active||(owner&&active.owner!==owner))return;const restoreView=active.layoutPreview;active=null;state.canvasTrial=null;api.paint(map());if(restoreView)api.restorePreviewView();api.restoreControls();sync();}
 function refreshPreviewView(){if(active?.layoutPreview&&active.mapId===map().id&&active.previewLayout)api.fitPreview(active.previewDraft,active.previewLayout);}
 function invalidate(){active=null;state.canvasTrial=null;}
 function valid(d){return map().id===d.mapId&&map().nodes[d.id]&&state.sel===d.id&&!state.conflict;}
 function end(cancel=false){
  if(!drag)return;const d=drag;drag=null;state.nodeWidthDragging=false;
  try{if(canvas.hasPointerCapture(d.pointer))canvas.releasePointerCapture(d.pointer);}catch{}
  state.ignoreClickUntil=Date.now()+70;
  if(!d.moved){const now=Date.now();if(!cancel&&valid(d)&&lastGripClick?.id===d.id&&lastGripClick.side===d.side&&now-lastGripClick.at<400){lastGripClick=null;commit(m=>{delete m.nodes[d.id].nodeWidth;},'恢复节点自动宽度');}else lastGripClick=cancel?null:{id:d.id,side:d.side,at:now};return;}
  lastGripClick=null;clear('width');
  if(!cancel&&valid(d)&&d.moved&&d.next!==d.start)commit(m=>{m.nodes[d.id].nodeWidth=d.next;},'拖动节点宽度');
  sync();
 }
 function hoverGrip(e){
  if(drag||active||state.editing||state.relationId||state.linkFrom||state.multiSelection?.size>1||!state.selectionVisible){if(hoverSide!==null){hoverSide=null;hoverNodeId=null;sync();}return;}
  const grip=e.target.closest?.('[data-width-side]');if(grip?.dataset.widthNode===state.sel){const side=grip.dataset.widthSide;if(hoverSide!==side||hoverNodeId!==state.sel){hoverSide=side;hoverNodeId=state.sel;sync();}return;}
  const g=e.target.closest?.('.map-node');if(!g||g.dataset.id!==state.sel){if(hoverSide!==null){hoverSide=null;hoverNodeId=null;sync();}return;}
  const box=g.querySelector('.node-box'),r=box?.getBoundingClientRect();if(!r){if(hoverSide!==null){hoverSide=null;hoverNodeId=null;sync();}return;}const threshold=11,insideY=e.clientY>=r.top-5&&e.clientY<=r.bottom+5;let side=null;if(insideY){const left=Math.abs(e.clientX-r.left),right=Math.abs(e.clientX-r.right);if(Math.min(left,right)<=threshold)side=left<=right?'left':'right';}
  if(side!==hoverSide||hoverNodeId!==state.sel){hoverSide=side;hoverNodeId=side?state.sel:null;sync();}
 }
 canvas.addEventListener('pointermove',hoverGrip,{passive:true});
 canvas.addEventListener('pointerleave',()=>{if(!drag&&hoverSide!==null){hoverSide=null;hoverNodeId=null;sync();}});
 canvas.addEventListener('pointerdown',e=>{
  const h=e.target.closest('[data-width-side]');if(!h||e.button!==0||e.ctrlKey||e.metaKey)return;
  e.preventDefault();e.stopImmediatePropagation();api.finishEdit();clear();const b=state.layout.byId[h.dataset.widthNode];if(!b)return;
  drag={id:b.id,mapId:map().id,side:h.dataset.widthSide,x:e.clientX,pointer:e.pointerId,start:map().nodes[b.id].nodeWidth||b.w,next:map().nodes[b.id].nodeWidth||b.w,k:map().view.k,root:C.isRoot(map(),b.id),moved:false};
  state.nodeWidthDragging=true;canvas.focus({preventScroll:true});canvas.setPointerCapture(e.pointerId);
 },true);
 window.addEventListener('pointermove',e=>{
  if(!drag||drag.pointer!==e.pointerId)return;
  if(!valid(drag)){end(true);return;}if(Math.abs(e.clientX-drag.x)>2)drag.moved=true;if(!drag.moved)return;
  drag.next=P.dragWidth(drag.start,e.clientX-drag.x,drag.k,drag.side,drag.root);
  show({kind:'node',ids:[drag.id],field:'nodeWidth',value:drag.next},'width');
 },true);
 window.addEventListener('pointerup',e=>{if(drag?.pointer===e.pointerId){e.preventDefault();e.stopImmediatePropagation();end(false);}},true);
 window.addEventListener('pointercancel',e=>{if(drag?.pointer===e.pointerId)end(true);},true);
 canvas.addEventListener('lostpointercapture',e=>{if(drag?.pointer===e.pointerId)end(true);});
 canvas.addEventListener('dblclick',e=>{
  const h=e.target.closest('[data-width-side]');if(!h)return;e.preventDefault();e.stopImmediatePropagation();end(true);clear();const id=h.dataset.widthNode;
  commit(m=>{delete m.nodes[id].nodeWidth;},'恢复节点自动宽度');sync();
 },true);
 canvas.addEventListener('click',e=>{if(e.target.closest('[data-width-side]')){e.preventDefault();e.stopImmediatePropagation();}},true);
 document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&drag){e.preventDefault();e.stopImmediatePropagation();end(true);return;}
  const h=e.target.closest?.('[data-width-side]');if(!h||!['ArrowLeft','ArrowRight','Home'].includes(e.key))return;e.preventDefault();e.stopImmediatePropagation();
  const id=h.dataset.widthNode,side=h.dataset.widthSide,b=state.layout.byId[id];if(!b)return;
  commit(m=>{if(e.key==='Home')delete m.nodes[id].nodeWidth;else m.nodes[id].nodeWidth=Math.max(80,Math.min(800,Math.round((m.nodes[id].nodeWidth||b.w)+(e.key==='ArrowRight'?1:-1)*(e.shiftKey?1:10))));},'调整节点宽度',{group:'node-width-key:'+id});
  layer.querySelector('[data-width-side="'+side+'"]')?.focus();
 },true);
 window.addEventListener('blur',()=>{end(true);clear('style');});
 document.addEventListener('visibilitychange',()=>{if(document.hidden){end(true);clear('style');}});
 return {show,clear,invalidate,sync,refreshPreviewView,cancel:()=>end(true),active:()=>active?.owner||null};
}
global.ZCanvasInteractions={create};
})(window);
