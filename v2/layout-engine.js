/* Additional diagram layouts and true editable summary nodes. Coordinates stay in world space. */
(function(global){
'use strict';
const cx=b=>b.x+b.w/2,cy=b=>b.y+b.h/2;
function bounds(boxes,pad=0){if(!boxes.length)return{x:0,y:0,w:1,h:1};const x=Math.min(...boxes.map(b=>b.x))-pad,y=Math.min(...boxes.map(b=>b.y))-pad;return{x,y,w:Math.max(...boxes.map(b=>b.x+b.w))+pad-x,h:Math.max(...boxes.map(b=>b.y+b.h))+pad-y};}
function move(boxes,dx,dy){for(const b of boxes){b.x+=dx;b.y+=dy;if(b.qisiSpine)b.qisiSpine=b.qisiSpine.map(p=>({x:p.x+dx,y:p.y+dy}));}}
function intersects(a,b,gap=8){return a.x<b.x+b.w+gap&&a.x+a.w+gap>b.x&&a.y<b.y+b.h+gap&&a.y+a.h+gap>b.y;}
function overlaps(boxes){const sorted=[...boxes].sort((a,b)=>a.x-b.x);for(let i=0;i<sorted.length;i++)for(let j=i+1;j<sorted.length&&sorted[j].x<sorted[i].x+sorted[i].w+8;j++)if(intersects(sorted[i],sorted[j]))return true;return false;}
function install(C,V,G){
 if(C.__qisiLayouts)return;
 const base=C.layout,path=V.edgePath,edge=G.edgeMarkup,exportSVG=G.svgDocument;
 function arrange(m,l,mode,rootId){
  const root=l.byId[rootId],all=l.nodes.filter(b=>b.treeRootId===rootId||(!b.treeRootId&&C.rootOf(m,b.id)===rootId));if(!root)return;
  const a=V.normalizeAppearance(m.appearance),children=id=>(m.nodes[id]?.children||[]).filter(k=>l.byId[k]),sub=id=>C.descendants(m,id).map(k=>l.byId[k]).filter(Boolean);
  const ox=cx(root),oy=cy(root),hg=a.horizontalGap,vg=a.verticalGap;
  if(['both','left','right'].includes(mode))return;
  function org(id,axis,anchorX=0,anchorY=0){
   const group=sub(id),spans=new Map(),depths=new Map();
   function measure(k,d){const b=l.byId[k];depths.set(d,Math.max(depths.get(d)||0,b.h));const kids=children(k);const span=Math.max(b.w,kids.reduce((s,c)=>s+measure(c,d+1),0)+Math.max(0,kids.length-1)*(hg*.65+20));spans.set(k,span);return span;}
   measure(id,0);const ys=[0];for(let d=1;d<=Math.max(...depths.keys());d++)ys[d]=ys[d-1]+depths.get(d-1)/2+depths.get(d)/2+vg+55;
   function place(k,x,d){const b=l.byId[k];b.x=x-b.w/2;b.y=(axis==='up'?-1:1)*ys[d]-b.h/2;b.qisiAxis=axis;b.side=x<0?'left':'right';const kids=children(k);let cursor=x-(kids.reduce((s,c)=>s+spans.get(c),0)+Math.max(0,kids.length-1)*(hg*.65+20))/2;for(const c of kids){place(c,cursor+spans.get(c)/2,d+1);cursor+=spans.get(c)+hg*.65+20;}}
   place(id,0,0);move(group,anchorX,anchorY);return group;
  }
  function directory(id,sign,anchorX=0,anchorY=0){let y=0;const group=sub(id);function place(k,d){const b=l.byId[k];b.x=sign>0?d*(hg+35):-d*(hg+35)-b.w;b.y=y;b.qisiAxis=sign>0?'directory-right':'directory-left';b.side=sign>0?'right':'left';y+=b.h+vg;for(const c of children(k))place(c,d+1);}place(id,0);const r=l.byId[id];move(group,anchorX-cx(r),anchorY-cy(r));return group;}
  if(mode==='org-down'||mode==='org-up')org(rootId,mode==='org-up'?'up':'down',ox,oy);
  else if(mode.startsWith('directory-'))directory(rootId,mode.endsWith('left')?-1:1,ox,oy);
  else if(mode==='timeline-h'||mode.startsWith('fishbone-')){
   const fish=mode.startsWith('fishbone-'),sign=mode.endsWith('left')?-1:1;root.x=-root.w/2;root.y=-root.h/2;let cursor=root.w/2+hg+50;
   children(rootId).forEach((id,i)=>{const axis=i%2?'up':'down',group=org(id,axis),r=l.byId[id],b=bounds(group);const center=cursor+(cx(r)-b.x),branchY=fish?(i%2?-1:1)*Math.max(100+root.h/2,r.h/2+root.h/2+vg+28):0;move(group,center-cx(r),branchY-cy(r));r.qisiAxis=fish?'fishbone':'spine-h';r.qisiSpine=fish?[{x:root.w/2,y:0},{x:cx(r)-45,y:0},{x:cx(r),y:branchY-(branchY>0?r.h/2:-r.h/2)}]:[{x:root.w/2,y:0},{x:r.x,y:0}];cursor+=b.w+hg+50;});
   if(sign<0)for(const b of all){b.x=-b.x-b.w;b.side='left';if(b.qisiSpine)b.qisiSpine=b.qisiSpine.map(p=>({x:-p.x,y:p.y}));}
   move(all,ox,oy);
  }else if(mode==='timeline-v'){
   root.x=-root.w/2;root.y=-root.h/2;let cursor=root.h/2+vg+65;
   children(rootId).forEach((id,i)=>{const group=sub(id),r=l.byId[id],sign=i%2?-1:1;const existing=bounds(group),rx=cx(r),ry=cy(r);if((r.side==='left'? -1:1)!==sign){for(const b of group)b.x=2*rx-b.x-b.w;}
    const box=bounds(group);move(group,-cx(r),cursor+(ry-box.y)-cy(r));for(const b of group){b.side=sign>0?'right':'left';b.qisiAxis=b.side;}r.qisiSpine=[{x:0,y:root.h/2},{x:0,y:r.y}];r.qisiAxis='spine-v';cursor+=box.h+vg+60;});move(all,ox,oy);
  }else if(mode==='radial'){
   const weights=new Map();function weight(id){const n=children(id),w=Math.max(1,n.reduce((s,k)=>s+weight(k),0));weights.set(id,w);return w;}weight(rootId);
   const steps=new Map();for(const b of all)steps.set(b.d-root.d,Math.max(steps.get(b.d-root.d)||0,Math.hypot(b.w,b.h)));const radii=[0];for(let d=1;d<=Math.max(...steps.keys());d++)radii[d]=radii[d-1]+(steps.get(d-1)+steps.get(d))/2+hg+60;
   function radial(factor){root.x=-root.w/2;root.y=-root.h/2;function place(id,start,end,d){const b=l.byId[id];if(d){const angle=(start+end)/2,r=radii[d]*factor;b.x=Math.cos(angle)*r-b.w/2;b.y=Math.sin(angle)*r-b.h/2;b.side=Math.cos(angle)<0?'left':'right';b.qisiAxis='radial';}let cur=start;for(const k of children(id)){const span=(end-start)*weights.get(k)/Math.max(1,weights.get(id));place(k,cur,cur+span,d+1);cur+=span;}}place(rootId,-Math.PI/2,Math.PI*1.5,0);}
   let factor=1;for(let i=0;i<18;i++){radial(factor);if(!overlaps(all))break;factor*=1.25;}move(all,ox,oy);
  }else if(mode==='bubble'){
   const groups=children(rootId).map(id=>({id,boxes:sub(id)}));root.x=-root.w/2;root.y=-root.h/2;
   const originals=new Map(all.map(b=>[b.id,{x:b.x,y:b.y}]));const largest=Math.max(root.w,root.h,...groups.map(g=>{const r=bounds(g.boxes);return Math.hypot(r.w,r.h);}));
   let radius=largest+hg+80;
   for(let iteration=0;iteration<18;iteration++){
    groups.forEach((g,i)=>{for(const b of g.boxes){b.x=originals.get(b.id).x;b.y=originals.get(b.id).y;}const angle=2*Math.PI*i/Math.max(1,groups.length)-Math.PI/2,box=bounds(g.boxes);move(g.boxes,Math.cos(angle)*radius-(box.x+box.w/2),Math.sin(angle)*radius-(box.y+box.h/2));for(const b of g.boxes)b.qisiAxis=b.side;const r=l.byId[g.id];r.qisiAxis='radial';});
    if(!overlaps(all))break;radius*=1.2;
   }move(all,ox,oy);
  }
 }
 function summaries(m,l,options){
  if(options.focusId)return;
  const summaryNodes=Object.values(m.nodes).filter(n=>n.summaryOf?.length&&C.isRoot(m,n.id));const hidden=new Set();
  for(const n of summaryNodes){
   const box=l.byId[n.id];if(!box)continue;
   const refs=n.summaryOf.filter(id=>id!==n.id&&l.byId[id]);const group=C.descendants(m,n.id).map(k=>l.byId[k]).filter(Boolean);
   if(!refs.length){for(const b of group)hidden.add(b.id);continue;}
   const sourceIds=new Set();for(const id of refs)for(const k of C.descendants(m,id))if(l.byId[k]&&!group.some(b=>b.id===k))sourceIds.add(k);
   if(!sourceIds.size){for(const b of group)hidden.add(b.id);continue;}
   const source=[...sourceIds].map(id=>l.byId[id]),rect=bounds(source),refBox=l.byId[refs[0]],rootBox=l.byId[C.rootOf(m,refs[0])],axis=refBox.qisiAxis||refBox.side||'right',vertical=axis==='down'||axis==='up';
   const negative=axis==='up'||axis.includes('left')||refBox.side==='left'||(rootBox&&cx(refBox)<cx(rootBox)&&!vertical),sgn=negative?-1:1,offset=n.summaryOffset||{x:0,y:0};let targetX,targetY,points;
   if(vertical){const y=(negative?rect.y:rect.y+rect.h)+sgn*24;targetX=rect.x+rect.w/2;targetY=y+sgn*(38+box.h/2);points=[{x:rect.x,y:y-sgn*9},{x:rect.x,y},{x:rect.x+rect.w,y},{x:rect.x+rect.w,y:y-sgn*9}];}
   else{const x=(negative?rect.x:rect.x+rect.w)+sgn*24;targetX=x+sgn*(38+box.w/2);targetY=rect.y+rect.h/2;points=[{x:x-sgn*9,y:rect.y},{x,y:rect.y},{x,y:rect.y+rect.h},{x:x-sgn*9,y:rect.y+rect.h}];}
   move(group,targetX+offset.x-cx(box),targetY+offset.y-cy(box));box.qisiSummary={points,vertical,sgn,refs};box.qisiAxis=vertical?(negative?'up':'down'):(negative?'left':'right');
   for(const b of group)if(b!==box)b.qisiAxis=b.side;
   l.edges.push({from:refs[0],to:n.id,summary:true});
  }
  if(hidden.size){l.nodes=l.nodes.filter(b=>!hidden.has(b.id));l.edges=l.edges.filter(e=>!hidden.has(e.from)&&!hidden.has(e.to));for(const id of hidden)delete l.byId[id];}
 }
 C.layout=function(m,options={}){
  const mode=m.appearance?.layoutMode||m.layout,baseDirection=['both','right','left'].includes(mode)?mode:m.layout;
  const l=base({...m,layout:baseDirection},options);for(const b of l.nodes)b.qisiAxis=b.side||'right';
  const roots=options.focusId?[options.focusId]:(l.rootIds||[l.rootId]);for(const id of roots)arrange(m,l,mode,id);
  summaries(m,l,options);l.bounds=bounds(l.nodes,30);return l;
 };
 V.edgePath=function(a,b,raw){
  const v=V.normalizeAppearance(raw),mode=v.pathMode||v.lineStyle,axis=b.qisiAxis||b.side||'right';
  if(b.qisiSpine)return b.qisiSpine.map((p,i)=>(i?'L':'M')+p.x+','+p.y).join(' ');
  if(axis.startsWith('directory')){const left=axis.endsWith('left'),x=cx(a)+(left?1:-1)*(a.w/2-16),point=['ellipse','diamond','hexagon'].includes(a.shape)?global.ZRelations.position(a,{side:'bottom',t:Math.max(0,Math.min(1,(x-a.x)/a.w))},{x:cx(b),y:cy(b)}):{x,y:a.y+a.h};return 'M'+point.x+','+point.y+' V'+cy(b)+' H'+(left?b.x+b.w:b.x);}
  let p,q,vertical=axis==='down'||axis==='up';
  if(vertical){p={x:cx(a),y:axis==='down'?a.y+a.h:a.y};q={x:cx(b),y:axis==='down'?b.y:b.y+b.h};}
  else if(axis==='radial'){
   const attach=(b,x,y)=>{if(['ellipse','diamond','hexagon'].includes(b.shape))return global.ZRelations.position(b,undefined,{x,y});const dx=x-cx(b),dy=y-cy(b),k=1/Math.max(Math.abs(dx)/(b.w/2),Math.abs(dy)/(b.h/2),1e-9);return {x:cx(b)+dx*k,y:cy(b)+dy*k};};p=attach(a,cx(b),cy(b));q=attach(b,cx(a),cy(a));
  }else{const left=axis==='left';p={x:left?a.x:a.x+a.w,y:a.y+(a.shape==='underline'?a.h:a.h/2)};q={x:left?b.x+b.w:b.x,y:b.y+(b.shape==='underline'?b.h:b.h/2)};}
  if(mode==='straight'||axis==='radial')return 'M'+p.x+','+p.y+' L'+q.x+','+q.y;
  const mid=vertical?(p.y+q.y)/2:(p.x+q.x)/2;
  if(mode==='orthogonal')return vertical?'M'+p.x+','+p.y+' V'+mid+' H'+q.x+' V'+q.y:'M'+p.x+','+p.y+' H'+mid+' V'+q.y+' H'+q.x;
  if(mode==='curve')return vertical?'M'+p.x+','+p.y+' C'+p.x+','+mid+' '+q.x+','+mid+' '+q.x+','+q.y:'M'+p.x+','+p.y+' C'+mid+','+p.y+' '+mid+','+q.y+' '+q.x+','+q.y;
  if(!vertical)return path(a,{...b,side:axis},v);
  // Transpose the standard rounded elbow, then transpose all coordinate pairs back.
  const sx=Math.sign(q.x-p.x)||1,sy=Math.sign(q.y-p.y)||1,r=Math.min(10,Math.abs(q.y-p.y)/4,Math.abs(q.x-p.x)/2);
  return 'M'+p.x+','+p.y+' V'+(mid-sy*r)+' Q'+p.x+','+mid+' '+(p.x+sx*r)+','+mid+' H'+(q.x-sx*r)+' Q'+q.x+','+mid+' '+q.x+','+(mid+sy*r)+' V'+q.y;
 };
 function bracket(m,b){const s=b.qisiSummary;if(!s)return '';const p=s.points,c=s.vertical?{x:(p[1].x+p[2].x)/2,y:p[1].y}:{x:p[1].x,y:(p[1].y+p[2].y)/2},end=s.vertical?{x:cx(b),y:s.sgn>0?b.y:b.y+b.h}:{x:s.sgn>0?b.x:b.x+b.w,y:cy(b)},v=V.normalizeAppearance(m.appearance),color=m.nodes[b.id].color||'#909090';return '<g class="summary-bracket" data-summary="'+C.esc(b.id)+'" fill="none" stroke="'+color+'" stroke-width="'+v.lineWidth+'" opacity="'+v.lineOpacity+'" pointer-events="none"><path d="'+p.map((p,i)=>(i?'L':'M')+p.x+','+p.y).join(' ')+'"/><path d="M'+c.x+','+c.y+' L'+end.x+','+end.y+'"/></g>';}
 function sharp(html,m){return m.appearance?.pathMode==='orthogonal'?html.replace(/<path data-edge-to="[^"]+"[^>]*>/g,tag=>tag.replace('stroke-linejoin:round','stroke-linejoin:miter')):html;}
 G.edgeMarkup=function(m,a,b){return b.qisiSummary?bracket(m,b):sharp(edge(m,a,b),m);};
 G.svgDocument=function(m,l,show){const summaries=l.nodes.filter(b=>b.qisiSummary);const out=sharp(exportSVG(m,{...l,edges:l.edges.filter(e=>!l.byId[e.to]?.qisiSummary)},show),m);if(!summaries.length)return out;const brackets=summaries.map(b=>bracket(m,b)).join('');const firstNode=out.indexOf('<g data-id="');return firstNode>=0?out.slice(0,firstNode)+brackets+out.slice(firstNode):out.replace('</svg>',brackets+'</svg>');};
 const rootPoint=C.setRootPoint,apply=C.applyMoveIntent;
 C.setRootPoint=function(m,id,p,options={}){const n=m.nodes[id];if(n?.summaryOf){const b=C.layout(m,options).byId[id];if(b){const offset=n.summaryOffset||{x:0,y:0};n.summaryOffset={x:offset.x+p.x-cx(b),y:offset.y+p.y-cy(b)};}}return rootPoint(m,id,p);};
 C.applyMoveIntent=function(m,id,intent,options={}){if(intent?.kind==='root-position'&&m.nodes[id]?.summaryOf){C.setRootPoint(m,id,intent.point,options);return id;}const result=apply(m,id,intent);if(m.nodes[id]?.summaryOf&&!C.isRoot(m,id)){delete m.nodes[id].summaryOf;delete m.nodes[id].summaryOffset;}return result;};
 C.previewMove=function(m,id,intent,options={}){const copy=C.clone(m);C.applyMoveIntent(copy,id,intent,options);const valid=C.validateMap(copy),proposed=C.layout(valid,options);return{map:valid,layout:proposed,moved:proposed.byId[id],parentId:C.parentOf(valid,id)?.id||null};};
 C.__qisiLayouts=true;
}
const api={install,bounds,overlaps};if(typeof module!=='undefined'&&module.exports)module.exports=api;else{global.QisiLayouts=api;install(global.ZCore,global.ZVisual,global.ZGraphics);}
})(typeof globalThis!=='undefined'?globalThis:this);
