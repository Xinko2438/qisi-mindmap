/* Non-destructive drag plans. The drop applies the same tree operation as the preview. */
(function(global){
'use strict';
function create(api){
 const {state,map,measure,setView,viewChanged}=api,C=global.ZCore,V=global.ZVisual,$=id=>document.getElementById(id),canvas=$('canvas'),layer=$('drag-preview'),ghost=$('drag-ghost');
 let active=null,signature='',lastEvent=null,raf=0,previousTime=0,scrolled=false;
 function clear(){
  if(raf)cancelAnimationFrame(raf);raf=0;previousTime=0;active=null;signature='';lastEvent=null;
  document.querySelectorAll('.drag-source,.drop-target,.drop-before,.drop-after').forEach(el=>el.classList.remove('drag-source','drop-target','drop-before','drop-after'));
  layer.replaceChildren();ghost.hidden=true;ghost.classList.remove('invalid');canvas.classList.remove('drag-preview-active');
  $('mode-hint').hidden=!state.linkFrom;$('mode-hint').textContent=state.linkFrom?'点击目标节点建立关系 · 点击空白 / 右键 / Esc 取消':'';
  if(scrolled){scrolled=false;viewChanged();}
 }
 function intentAt(e,p){
  const m=map(),rect=canvas.getBoundingClientRect(),hit=document.elementFromPoint(e.clientX,e.clientY);
  if(!hit||!canvas.contains(hit)||e.clientX<rect.x||e.clientY<rect.y||e.clientX>rect.right||e.clientY>rect.bottom)return {invalid:true,reason:'画布以外不会移动节点'};
  const view=m.view,dragX=(e.clientX-rect.left-view.x)/view.k,dragY=(e.clientY-rect.top-view.y)/view.k,hitNode=hit.closest('.map-node')?.dataset.id;
   if(C.isRoot(m,p.id)&&(!hitNode||hitNode===p.id)){const box=m.nodes[p.id]?.summaryOf?state.layout?.byId[p.id]:null,point=box?{x:box.x+box.w/2,y:box.y+box.h/2}:C.rootPoint(m,p.id),sx=(p.x-rect.left-p.view.x)/p.view.k,sy=(p.y-rect.top-p.view.y)/p.view.k;return {kind:'root-position',point:{x:point.x+dragX-sx,y:point.y+dragY-sy},target:p.id};}
   const offset=state.layout.byId[p.id];
  const startX=(p.x-rect.left-p.view.x)/p.view.k,startY=(p.y-rect.top-p.view.y)/p.view.k;
  const detachPoint=offset?{x:offset.x+offset.w/2+dragX-startX,y:offset.y+offset.h/2+dragY-startY}:{x:dragX,y:dragY};
  if(e.altKey&&!hitNode)return {kind:'detach',point:detachPoint,target:p.id};
  const el=hit.closest('.map-node'),target=el?.dataset.id;
  if(target){
   if(p.dragIds.has(target))return {invalid:true,reason:target===p.id?'原位置 · 松开不移动':'不能移入自己的子分支'};
   const b=el.getBoundingClientRect(),fraction=(e.clientY-b.top)/b.height;
   const kind=C.isRoot(m,p.id)||C.isRoot(m,target)?'child':fraction<.24?'before':fraction>.76?'after':'child';
   const parent=kind==='child'?target:C.parentOf(m,target).id;
   return {target,kind,...(C.isRoot(m,parent)?{side:C.isRoot(m,target)?(e.clientX<(b.left+b.right)/2?'left':'right'):state.layout.byId[target].side}:{})};
  }
  // In empty space a top-level branch can be inserted between other root branches.
  const localRoot=C.rootOf(m,p.id);if(!state.focus&&C.parentOf(m,p.id)?.id===localRoot&&m.layout==='both'){
   const root=state.layout.byId[localRoot],v=m.view,wx=(e.clientX-rect.left-v.x)/v.k,wy=(e.clientY-rect.top-v.y)/v.k,side=wx<root.x+root.w/2?'left':'right';
   const candidates=state.layout.nodes.filter(b=>b.d===1&&b.treeRootId===localRoot&&b.side===side&&b.id!==p.id&&wx>=b.x-28/v.k&&wx<=b.x+b.w+28/v.k&&wy>=b.y-28/v.k&&wy<=b.y+b.h+28/v.k).sort((a,b)=>a.y-b.y);
   const next=candidates.find(b=>wy<b.y+b.h/2),last=candidates.at(-1);
   if(next)return {target:next.id,kind:'before',side};
   if(last)return {target:last.id,kind:'after',side};
   // Farther from insertion slots, use the empty canvas to detach.
  }
  // Sibling gaps are usable insertion zones, without forcing precise pixel hunting.
  const v=m.view,wx=(e.clientX-rect.left-v.x)/v.k,wy=(e.clientY-rect.top-v.y)/v.k;
  let nearest=null,distance=Infinity;
  for(const b of state.layout.nodes){if(b.d===0||p.dragIds.has(b.id)||wx<b.x-10||wx>b.x+b.w+10)continue;
   const edge=wy<b.y?b.y:wy>b.y+b.h?b.y+b.h:null;if(edge===null)continue;const d=Math.abs(wy-edge)*v.k;
   if(d<22&&d<distance){distance=d;nearest={target:b.id,kind:wy<b.y?'before':'after',...(C.isRoot(m,C.parentOf(m,b.id)?.id)?{side:b.side}:{})};}
  }return nearest||{kind:'detach',point:detachPoint,target:p.id};
 }
 function update(e,fromPan=false){
  const p=state.pointer;if(!p||p.mode!=='node'||!p.moved)return;
  lastEvent={clientX:e.clientX,clientY:e.clientY,pointerId:e.pointerId,pointerType:e.pointerType,altKey:e.altKey};
  if(active!==p){clear();lastEvent={clientX:e.clientX,clientY:e.clientY,pointerId:e.pointerId,pointerType:e.pointerType,altKey:e.altKey};active=p;p.dragIds=new Set(C.descendants(map(),p.id));try{canvas.setPointerCapture(p.pointerId);}catch{}
   for(const el of document.querySelectorAll('.map-node'))if(p.dragIds.has(el.dataset.id))el.classList.add('drag-source');canvas.classList.add('drag-preview-active');
  }
  const m=map(),n=m.nodes[p.id];let intent=intentAt(e,p),plan=null;
  const key=JSON.stringify(intent);
  if(key!==signature){signature=key;layer.replaceChildren();document.querySelectorAll('.drop-target,.drop-before,.drop-after').forEach(el=>el.classList.remove('drop-target','drop-before','drop-after'));
   if(intent&&!intent.invalid){try{plan=C.previewMove(m,p.id,intent,{focusId:state.focus,measure});if(!plan.moved)throw Error('目标不在当前可见分支中。');
    if(intent.kind==='root-position'||intent.kind==='detach'){layer.innerHTML=[plan.moved].map(b=>`<rect class="root-drag-preview" data-preview-id="${C.esc(b.id)}" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="8"/>`).join('');}else{
 const b=plan.moved,targetBox=state.layout.byId[intent.target],parent=state.layout.byId[plan.parentId]||plan.layout.byId[plan.parentId],side=b.side,v=m.view,r=canvas.getBoundingClientRect();
    // The slot expresses insertion order, not a node prematurely replacing its neighbour.
    // A narrow strip also remains legible when the future subtree extends off-screen.
    const width=Math.min(150,b.w),height=10;let slot={...b,w:width,h:height,shape:'rounded'};
    if(intent.kind==='before'||intent.kind==='after'){
     slot.x=side==='left'?targetBox.x+targetBox.w-width:targetBox.x;
     slot.y=intent.kind==='before'?targetBox.y-18:targetBox.y+targetBox.h+8;
    }else{
     const kids=state.layout.nodes.filter(z=>C.parentOf(m,z.id)?.id===intent.target),last=kids.sort((a,b)=>a.y-b.y).at(-1);
     slot.x=side==='left'?parent.x-28-width:parent.x+parent.w+28;
     slot.y=last?last.y+last.h+8:parent.y+parent.h/2-height/2;
     const min=(-v.x+12)/v.k,max=(-v.x+r.width-12)/v.k;
     if(side==='left'&&slot.x<min){slot.x=min;slot.w=Math.max(24,Math.min(width,parent.x-min-12));}
     if(side==='right'&&slot.x+slot.w>max){slot.x=parent.x+parent.w+12;slot.w=Math.max(24,Math.min(width,max-slot.x));}
    }
    layer.innerHTML=`<path class="insertion-connector" d="${C.edgePath(parent,slot,m.appearance)}"/><g class="insertion-slot" data-preview-id="${C.esc(p.id)}" transform="translate(${slot.x},${slot.y})"><title>${C.esc('松手后插入：'+n.title)}</title><rect width="${slot.w}" height="${slot.h}" rx="5"/></g>`;
    document.querySelector('.map-node[data-id="'+CSS.escape(intent.target)+'"]')?.classList.add('drop-target','drop-'+intent.kind);}
   }catch(error){intent={invalid:true,reason:error.message};}}
   p.drop=intent;p.previewPlan=plan?{x:plan.moved.x,y:plan.moved.y,parentId:plan.parentId}:null;
  }else intent=p.drop;
  const target=intent&&!intent.invalid?m.nodes[intent.target]?.title:'',description=intent?.invalid?intent.reason:intent?(intent.kind==='root-position'?'移动主题：':intent.kind==='detach'?'分离为独立主题：':intent.kind==='child'?'移入此节点：':intent.kind==='before'?'插到前面：':'插到后面：')+target:'拖到节点可挂接，拖到空白处分离或移动主题';
  ghost.hidden=false;ghost.classList.toggle('invalid',!!intent?.invalid);ghost.innerHTML=`<strong>${C.esc(n?.title||'')}</strong><small>${C.esc(description)}</small>`;
  ghost.style.left=Math.min(innerWidth-265,Math.max(8,e.clientX+16))+'px';ghost.style.top=Math.min(innerHeight-84,e.clientY+18)+'px';
  $('mode-hint').hidden=false;$('mode-hint').textContent=intent&&!intent.invalid?description+' · 松手确认，Esc 取消':'移动预览 · '+description;
  if(!fromPan&&!raf){previousTime=performance.now();raf=requestAnimationFrame(tick);}
 }
 function tick(time){raf=0;const p=state.pointer;if(!lastEvent||!p||active!==p||p.mode!=='node'||!p.moved)return;
  const r=canvas.getBoundingClientRect(),e=lastEvent,hit=document.elementFromPoint(e.clientX,e.clientY),dt=Math.min(32,time-previousTime)/1000;previousTime=time;
  const speed=(coord,min,max)=>coord<min||coord>max?0:coord<min+32?(min+32-coord)/32*480:coord>max-32?-(coord-max+32)/32*480:0;
  if(canvas.contains(hit)&&!p.drop?.invalid){const dx=speed(e.clientX,r.left,r.right)*dt,dy=speed(e.clientY,r.top,r.bottom)*dt;
   if(dx||dy){setView({...map().view,x:map().view.x+dx,y:map().view.y+dy},false);scrolled=true;update(e,true);}}
  raf=requestAnimationFrame(tick);
 }
 return {update,clear};
}
global.ZDragPreview={create};
})(window);
