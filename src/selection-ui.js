/* Ctrl-drag marquee selection and transient multi-node selection. */
(function(global){
'use strict';
function create(api){
 const C=global.ZCore,S=global.ZSelectionCore,V=global.ZVisual,$=id=>document.getElementById(id),canvas=$('canvas'),marquee=$('selection-marquee');
 let drag=null;stateInit();
 function stateInit(){if(!(api.state.multiSelection instanceof Set))api.state.multiSelection=new Set();}
 const valid=id=>!!api.map().nodes[id];
 function ids(){const s=api.state.multiSelection;if(s.size>1)return [...s].filter(valid);return api.state.selectionVisible&&valid(api.state.sel)?[api.state.sel]:[];}
 function isSelected(id){const s=api.state.multiSelection;return s.size>1?s.has(id):api.state.selectionVisible&&api.state.sel===id;}
 function single(){api.state.multiSelection.clear();}
 function clearMultiOnly(){api.state.multiSelection.clear();}
 function apply(next,primary){const list=S.unique(next,api.map().nodes);api.state.multiSelection.clear();if(list.length>1)for(const id of list)api.state.multiSelection.add(id);api.state.selectionVisible=!!list.length;if(list.length)api.state.sel=primary&&list.includes(primary)?primary:list.at(-1);api.applySelectionUI();return list;}
 function clear(){api.state.multiSelection.clear();api.state.selectionVisible=false;api.applySelectionUI();}
 function toggle(id){const set=new Set(ids());if(set.has(id))set.delete(id);else set.add(id);return apply([...set],id);}
 function paintPreview(set){document.querySelectorAll('.map-node').forEach(el=>el.classList.toggle('selected',set.has(el.dataset.id)));$('selection-status').textContent=set.size>1?'框选：'+set.size+' 个节点':set.size===1?'框选：1 个节点':'框选：0 个节点';}
 function showBox(a,b){const area=$('canvas-area').getBoundingClientRect(),r=S.rect({x:a.x-area.left,y:a.y-area.top},{x:b.x-area.left,y:b.y-area.top});marquee.hidden=false;Object.assign(marquee.style,{left:r.x+'px',top:r.y+'px',width:r.w+'px',height:r.h+'px'});}
 function hideBox(){marquee.hidden=true;marquee.style.width=marquee.style.height='0px';$('canvas-area').classList.remove('lasso-active');}
 function updateLasso(e){if(!drag||drag.type!=='lasso')return;const dx=e.clientX-drag.start.x,dy=e.clientY-drag.start.y,d=Math.hypot(dx,dy);if(d>4)drag.moved=true;if(!drag.active&&(performance.now()-drag.at>110||d>12)&&drag.moved)drag.active=true;if(!drag.active)return;$('canvas-area').classList.add('lasso-active');const rect=canvas.getBoundingClientRect(),box=S.worldRect(drag.start,{x:e.clientX,y:e.clientY},api.map().view,rect),hits=S.hitIds(api.state.layout,box),set=new Set(drag.additive?drag.base:[]);for(const id of hits)set.add(id);drag.preview=set;showBox(drag.start,{x:e.clientX,y:e.clientY});paintPreview(set);$('mode-hint').hidden=false;$('mode-hint').textContent='Ctrl 框选 · 当前 '+set.size+' 个节点 · 松手应用'+(drag.additive?' · Shift 追加':'');}
 function pointerDown(e,id){if(e.button!==0||!e.ctrlKey||e.pointerType==='touch'||api.state.linkFrom||api.state.relationDragging||$('modal').open)return false;if(e.target.closest('[data-relation],[data-rel-handle],[data-fold],[data-task-toggle]'))return false;
  api.finishEdit();api.deselectRelation();api.hideMenu();
  drag={type:id?'toggle':'lasso',id,start:{x:e.clientX,y:e.clientY},at:performance.now(),moved:false,active:false,additive:!!e.shiftKey,base:ids(),preview:new Set()};
  try{canvas.setPointerCapture(e.pointerId);}catch{}drag.pointerId=e.pointerId;e.preventDefault();e.stopPropagation();return true;
 }
 function move(e){if(!drag||e.pointerId!==drag.pointerId)return;if(drag.type==='toggle'){if(Math.hypot(e.clientX-drag.start.x,e.clientY-drag.start.y)>5)drag.moved=true;return;}updateLasso(e);}
 function end(e,cancel=false){if(!drag||e.pointerId!==drag.pointerId)return;const d=drag;drag=null;api.state.ignoreClickUntil=Date.now()+60;try{if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId);}catch{}hideBox();$('mode-hint').hidden=!api.state.linkFrom;$('mode-hint').textContent=api.state.linkFrom?'点击目标节点建立关系 · 点击空白 / 右键 / Esc 取消':'';
  if(cancel){api.renderMap();return;}
  if(d.type==='toggle'&&!d.moved){toggle(d.id);return;}
  if(d.type==='lasso'&&d.active){apply([...d.preview],d.preview.has(api.state.sel)?api.state.sel:[...d.preview].at(-1));return;}
  api.renderMap();
 }
 function cancel(){if(!drag)return;const fake={pointerId:drag.pointerId};end(fake,true);}
 window.addEventListener('pointermove',move,true);window.addEventListener('pointerup',e=>end(e),true);window.addEventListener('pointercancel',e=>end(e,true),true);window.addEventListener('blur',cancel);
 function selectAllVisible(){api.deselectRelation();const visible=api.state.layout?.nodes.map(n=>n.id)||[];if(visible.length)apply(visible,visible.at(-1));}
 function stepFont(delta){const list=ids();if(list.length<2)return false;const ok=api.commit(m=>{for(const id of list){const b=api.state.layout?.byId[id],s=V.style(m,m.nodes[id],b?.d??C.depthOf(m,id),b?.color||'#6489b9');m.nodes[id].fontSize=Math.max(10,Math.min(48,s.size+delta));}},'批量调整字号',{group:'multi-font:'+api.map().id+':'+[...list].sort().join(',')});if(ok)api.inspectorSync();return true;}
 function key(e){if(e.isComposing||/INPUT|TEXTAREA|SELECT/.test(e.target?.tagName||'')||e.target?.isContentEditable||$('modal').open)return false;const inCanvas=e.target===canvas||canvas.contains(e.target)||e.target===document.body||e.target.closest?.('[data-outline]');if(!inCanvas)return false;
  const list=ids(),multi=list.length>1,mod=e.ctrlKey||e.metaKey,k=e.key.toLowerCase();if(mod&&k==='a'){e.preventDefault();selectAllVisible();return true;}
  if(e.key==='Escape'&&multi){e.preventDefault();clear();return true;}
  if(multi&&(e.key==='Delete'||e.key==='Backspace')){e.preventDefault();api.deleteSelection(list);return true;}
  if(multi&&mod&&(['=','+','-','_'].includes(e.key)||['NumpadAdd','NumpadSubtract'].includes(e.code))){e.preventDefault();stepFont(['-','_'].includes(e.key)||e.code==='NumpadSubtract'?-1:1);return true;}
  if(multi&&mod&&['c','d'].includes(k)){e.preventDefault();api.toast('多选暂不复制结构；可批量修改样式、标记和删除。');return true;}
  if(multi&&!mod&&!e.altKey&&(['Tab','Enter','F2'].includes(e.key)||e.key.startsWith('Arrow')||['r','n','i','t'].includes(k))){e.preventDefault();if(['r','n','i','t'].includes(k))api.toast('该操作需要单个节点；点击其中一个节点后再执行。');return true;}
  return false;
 }
 function syncValidity(){const list=ids().filter(valid);if(api.state.multiSelection.size>1&&list.length!==api.state.multiSelection.size)apply(list,api.state.sel);}
 return {ids,isSelected,single,clear,clearMultiOnly,toggle,pointerDown,key,stepFont,syncValidity,contains:id=>ids().includes(id),selectAllVisible,apply};
}
global.ZSelectionUI={create};
})(window);
