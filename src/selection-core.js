/* Pure multi-selection geometry and batch helpers. */
(function(global){
'use strict';
function rect(a,b){return {x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),w:Math.abs(a.x-b.x),h:Math.abs(a.y-b.y)};}
function worldRect(a,b,view,canvasRect){const p=x=>({x:(x.x-canvasRect.left-view.x)/view.k,y:(x.y-canvasRect.top-view.y)/view.k});return rect(p(a),p(b));}
function intersects(a,b){return a.x<=b.x+b.w&&a.x+a.w>=b.x&&a.y<=b.y+b.h&&a.y+a.h>=b.y;}
function hitIds(layout,box){return layout.nodes.filter(n=>intersects({x:n.x,y:n.y,w:n.w,h:n.h},box)).map(n=>n.id);}
function unique(ids,nodes){const out=[],seen=new Set();for(const id of ids||[])if(nodes[id]&&!seen.has(id)){seen.add(id);out.push(id);}return out;}
function topLevel(m,ids,parentOf){const list=unique(ids,m.nodes),set=new Set(list);return list.filter(id=>{let p=parentOf(m,id);while(p){if(set.has(p.id))return false;p=parentOf(m,p.id);}return true;});}
function common(values){if(!values.length)return {mixed:false,value:undefined};const first=values[0],mixed=values.some(v=>v!==first);return {mixed,value:mixed?undefined:first};}
const api={rect,worldRect,intersects,hitIds,unique,topLevel,common};if(typeof module!=='undefined'&&module.exports)module.exports=api;global.ZSelectionCore=api;
})(typeof globalThis!=='undefined'?globalThis:this);
