'use strict';
/* 栖思 interaction module: the creation transition.
 *
 * Loaded only into a composed candidate HTML. It never writes document data:
 * every transition is a presentation-only Web Animations effect, and the whole
 * mechanism is skipped when the user prefers reduced motion.
 *
 *   begin(before, after, label, render)   called from the commit transaction tail
 *   rendered()                            called at the end of every canvas paint
 *
 * Scope is deliberately small: the new node fades in with a short offset, its
 * new edge fades in, and adjacent nodes glide from their previous position.
 * Screen-space deltas are divided by the current camera scale, so the motion is
 * identical at 0.5x and 2x zoom. Text input is never delayed by any of this.
 */
(function(global){
'use strict';
var DURATION=165,EASING='cubic-bezier(.22,.8,.24,1)',MAX_NEW=40,MAX_EDGE=60;
var EXPIRY=520,OFFSET=22,MIN_SHIFT=0.75;
var $=function(id){return global.document?global.document.getElementById(id):null;};
function reduceMotion(){try{return !!global.matchMedia&&global.matchMedia('(prefers-reduced-motion: reduce)').matches;}catch(e){return false;}}
function now(){return global.performance&&global.performance.now?global.performance.now():Date.now();}
function camera(){try{var s=global.Zhijian&&global.Zhijian.getState(),k=s&&s.view?Number(s.view.k):1;return k>0?k:1;}catch(e){return 1;}}
var active=null,frame=0,live=new Set();
var stats={transactions:0,animated:0,skipped:0,cancelled:0,settles:0,lastLabel:'',lastReason:'',lastScale:1};
function nodeElement(id){
 var layer=$('nodes');if(!layer)return null;
 var list=layer.children;
 for(var i=0;i<list.length;i++){var g=list[i];if(g.dataset&&g.dataset.id===id)return g;}
 return null;
}
function nodeBoxes(){
 var map=new Map(),layer=$('nodes');
 if(layer)for(var i=0;i<layer.children.length;i++){var g=layer.children[i];if(!g.dataset||!g.dataset.id)continue;var r=g.getBoundingClientRect();map.set(g.dataset.id,{x:r.x,y:r.y,w:r.width,h:r.height});}
 return map;
}
function edges(){var layer=$('edges');return layer?Array.prototype.slice.call(layer.querySelectorAll('path[data-edge-to]')):[];}
function parentOf(map,id){
 var C=global.ZCore;
 if(C&&C.parentOf){var p=C.parentOf(map,id);return p?p.id:null;}
 if(!map||!map.nodes)return null;
 var keys=Object.keys(map.nodes);
 for(var i=0;i<keys.length;i++){var n=map.nodes[keys[i]];if(n&&n.children&&n.children.indexOf(id)>=0)return n.id;}
 return null;
}
function cancelAll(){
 if(!live.size)return;
 var list=[];live.forEach(function(a){list.push(a);});live.clear();
 for(var i=0;i<list.length;i++){try{list[i].cancel();stats.cancelled++;}catch(e){}}
}
function run(el,keyframes){
 try{
  var a=el.animate(keyframes,{duration:DURATION,easing:EASING,fill:'none'});
  live.add(a);
  var drop=function(){live.delete(a);};
  if(a.finished&&a.finished.then)a.finished.then(drop,drop);else drop();
  return a;
 }catch(e){return null;}
}
/* The commit tail reports a real creation transaction. */
function begin(before,after,label,render){
 if(render===false)return;
 if(!before||!after||!before.nodes||!after.nodes)return;
 var keys=Object.keys(after.nodes),ids=[],i;
 for(i=0;i<keys.length;i++)if(!Object.prototype.hasOwnProperty.call(before.nodes,keys[i]))ids.push(keys[i]);
 cancelAll();active=null;
 if(!ids.length)return;
 if(ids.length>MAX_NEW){stats.skipped++;stats.lastReason='too-many-new';return;}
 var detail=[];
 for(i=0;i<ids.length;i++)detail.push({id:ids[i],parent:parentOf(after,ids[i])});
 active={ids:detail,label:String(label||''),start:now(),prior:nodeBoxes(),priorEdges:new Set(edges().map(function(e){return e.getAttribute('data-edge-to');})),settles:0,entered:new Set()};
 stats.transactions++;stats.lastLabel=String(label||'');stats.lastScale=camera();
}
/* Every canvas paint ends here, so the transition always lands on the final DOM.
   A repaint inside the window (inline editing rebuilds #nodes) re-arms the entry
   motion instead of dropping it, as long as the transition has not expired. */
function rendered(){
 if(!active||frame)return;
 frame=global.requestAnimationFrame(function(){frame=0;settle();});
}
function settle(){
 var job=active;
 if(!job)return;
 job.settles++;stats.settles++;
 if(now()-job.start>EXPIRY){active=null;stats.skipped++;stats.lastReason='expired';return;}
 if(reduceMotion()){active=null;stats.skipped++;stats.lastReason='reduced-motion';return;}
 var boxes=nodeBoxes(),list=edges(),k=camera(),moved=0,i,el,base,box,prior,dx,dy;
 if(job.settles===1){
  job.prior.forEach(function(p,id){
   box=boxes.get(id);if(!box)return;
   dx=p.x-box.x;dy=p.y-box.y;
   if(Math.abs(dx)<MIN_SHIFT&&Math.abs(dy)<MIN_SHIFT)return;
   el=nodeElement(id);if(!el)return;
   base=global.getComputedStyle(el).transform;
   if(run(el,[{transform:'translate('+(dx/k).toFixed(3)+'px,'+(dy/k).toFixed(3)+'px) '+base},{transform:base}]))moved++;
  });
 }
 for(i=0;i<job.ids.length;i++){
  var item=job.ids[i];
  if(job.entered.has(item.id))continue;
  el=nodeElement(item.id);if(!el)continue;
  box=boxes.get(item.id);if(!box)continue;
  prior=item.parent?boxes.get(item.parent):null;
  var dir=prior?((box.x+box.w/2)<(prior.x+prior.w/2)?1:-1):0;
  base=global.getComputedStyle(el).transform;
  var from=dir?'translate('+((dir*OFFSET)/k).toFixed(3)+'px, 0px) '+base:'translate(0px, '+(14/k).toFixed(3)+'px) '+base;
  if(run(el,[{opacity:0,transform:from},{opacity:1,transform:base}])){job.entered.add(item.id);moved++;}
 }
 var shown=0;
 for(i=0;i<list.length&&shown<MAX_EDGE;i++){
  el=list[i];var eid=el.getAttribute('data-edge-to');if(!eid)continue;
  if(job.priorEdges.has(eid))continue;
  var opacity=Number(global.getComputedStyle(el).opacity)||0;
  if(run(el,[{opacity:0},{opacity:opacity}])){job.priorEdges.add(eid);shown++;moved++;}
 }
 var editor=$('inline-editor');
 if(editor&&!editor.hidden)flashEditor(editor);
 stats.animated+=moved;
}
function flashEditor(editor){
 editor.classList.remove('qisi-creation-in');
 void editor.offsetWidth;
 editor.classList.add('qisi-creation-in');
 global.clearTimeout(flashEditor.timer);
 flashEditor.timer=global.setTimeout(function(){editor.classList.remove('qisi-creation-in');},DURATION+60);
}
function report(){return {transactions:stats.transactions,animated:stats.animated,skipped:stats.skipped,cancelled:stats.cancelled,settles:stats.settles,lastLabel:stats.lastLabel,lastReason:stats.lastReason,lastScale:stats.lastScale,running:live.size,active:!!active,reduced:reduceMotion(),duration:DURATION};}
global.QisiInteraction={begin:begin,rendered:rendered,settle:settle,cancel:cancelAll,stats:report,DURATION:DURATION};
})(typeof window!=='undefined'?window:globalThis);

