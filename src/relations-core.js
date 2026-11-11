/* Relationship geometry and SVG shared by editor, preview and exported images. */
(function(global){
'use strict';
const DEFAULT={kind:'curve',color:'#8295ab',width:1.5,dash:'dashed',opacity:.9,startArrow:'none',endArrow:'none',labelSize:12,labelColor:'',labelFontFamily:'system',labelFontWeight:400};
const LABEL_FONTS={sans:'"Noto Sans CJK SC", "Microsoft YaHei", "PingFang SC", sans-serif',serif:'"Noto Serif CJK SC", "SimSun", "Songti SC", serif',system:'"Segoe UI", system-ui, "Microsoft YaHei", sans-serif',mono:'Consolas, "Noto Sans Mono CJK SC", "Microsoft YaHei", monospace'};
const E=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n)),finite=n=>typeof n==='number'&&Number.isFinite(n);
function object(x){return x&&typeof x==='object'&&!Array.isArray(x);}
function point(x){if(!object(x)||!finite(x.x)||!finite(x.y)||Math.abs(x.x)>4000||Math.abs(x.y)>4000)throw Error('关系线控制点超出范围。');return {x:x.x,y:x.y};}
function anchor(a){if(!object(a))throw Error('关系线端点格式无效。');if(a.mode==='free')return {mode:'free',...point(a)};if(!['top','right','bottom','left'].includes(a.side)||!finite(a.t)||a.t<0||a.t>1)throw Error('关系线锚点格式无效。');return {side:a.side,t:a.t};}
function style(raw={}){if(!object(raw))throw Error('关系线样式格式无效。');if(!global.ZCore?.__qisiEditorTools&&['labelItalic','labelUnderline'].some(k=>raw[k]!==undefined))throw Error('此导入工具不支持关系文字扩展样式，无法安全保留内容；请使用栖思页面。');const s={...DEFAULT};
 for(const [k,values]of Object.entries({kind:['curve','straight','elbow'],dash:['solid','dashed','dotted','longdash','dashdot'],startArrow:['none','arrow','dot','triangle','diamond'],endArrow:['none','arrow','dot','triangle','diamond'],labelFontFamily:['auto','sans','serif','system','mono']}))if(raw[k]!==undefined){if(!values.includes(raw[k]))throw Error('关系线样式值无效：'+k);s[k]=raw[k];}
 if(raw.color!==undefined){if(!/^#[a-f0-9]{6}$/i.test(raw.color))throw Error('关系线颜色须为六位十六进制值。');s.color=raw.color;}if(raw.labelColor!==undefined){if(raw.labelColor!==''&&!/^#[a-f0-9]{6}$/i.test(raw.labelColor))throw Error('关系说明文字颜色须为六位十六进制值。');s.labelColor=raw.labelColor;}if(raw.labelFontWeight!==undefined){if(![400,600].includes(raw.labelFontWeight))throw Error('关系说明字重只支持常规或加粗。');s.labelFontWeight=raw.labelFontWeight;}
 for(const [k,lo,hi]of [['width',.5,8],['opacity',.15,1],['labelSize',10,48]])if(raw[k]!==undefined){if(!finite(raw[k])||raw[k]<lo||raw[k]>hi)throw Error('关系线数值超出范围：'+k);s[k]=raw[k];}return s;
}
function extras(r){const out={};for(const k of ['start','end'])if(r[k]!==undefined)out[k]=anchor(r[k]);for(const k of ['c1','c2'])if(r[k]!==undefined)out[k]=point(r[k]);if(r.style!==undefined)out.style=style(r.style);return out;}
const center=b=>({x:b.x+b.w/2,y:b.y+b.h/2});
function project(b,p){const choices=[{side:'top',t:clamp((p.x-b.x)/b.w,0,1),x:clamp(p.x,b.x,b.x+b.w),y:b.y},{side:'right',t:clamp((p.y-b.y)/b.h,0,1),x:b.x+b.w,y:clamp(p.y,b.y,b.y+b.h)},{side:'bottom',t:clamp((p.x-b.x)/b.w,0,1),x:clamp(p.x,b.x,b.x+b.w),y:b.y+b.h},{side:'left',t:clamp((p.y-b.y)/b.h,0,1),x:b.x,y:clamp(p.y,b.y,b.y+b.h)}];choices.sort((a,c)=>Math.hypot(p.x-a.x,p.y-a.y)-Math.hypot(p.x-c.x,p.y-c.y));return {side:choices[0].side,t:choices[0].t};}
function position(b,raw,towards){const c=center(b);let a=raw;
 if(!a&&['ellipse','diamond','hexagon'].includes(b.shape)){
  let dx=towards.x-c.x,dy=towards.y-c.y;if(Math.hypot(dx,dy)<1e-9)dx=1;
  const ux=dx/(b.w/2),uy=dy/(b.h/2),den=b.shape==='ellipse'?Math.hypot(ux,uy):b.shape==='diamond'?Math.abs(ux)+Math.abs(uy):Math.max(Math.abs(uy),Math.abs(ux)+Math.abs(uy)/2),k=1/Math.max(den,1e-9),n=Math.hypot(dx,dy);
  return {x:c.x+dx*k,y:c.y+dy*k,nx:dx/n,ny:dy/n};
 }
 if(!a){const dx=towards.x-c.x,dy=towards.y-c.y,k=1/Math.max(Math.abs(dx)/(b.w/2),Math.abs(dy)/(b.h/2),1e-9);a=project(b,{x:c.x+dx*k,y:c.y+dy*k});}
 if(a.mode==='free'){const n=Math.hypot(a.x,a.y)||1;return {x:c.x+a.x,y:c.y+a.y,nx:a.x/n,ny:a.y/n};}
 const q={top:{x:b.x+b.w*a.t,y:b.y,nx:0,ny:-1},right:{x:b.x+b.w,y:b.y+b.h*a.t,nx:1,ny:0},bottom:{x:b.x+b.w*a.t,y:b.y+b.h,nx:0,ny:1},left:{x:b.x,y:b.y+b.h*a.t,nx:-1,ny:0}};
 const p=q[a.side];
 if(['ellipse','diamond','hexagon'].includes(b.shape)){
  const u=2*a.t-1,mag=Math.min(1,Math.abs(u));
  if(a.side==='top'||a.side==='bottom'){
   const k=b.shape==='ellipse'?Math.sqrt(Math.max(0,1-u*u)):b.shape==='diamond'?1-mag:Math.min(1,2*(1-mag));
   p.y=c.y+(a.side==='top'?-1:1)*b.h/2*k;
  }else{
   const k=b.shape==='ellipse'?Math.sqrt(Math.max(0,1-u*u)):b.shape==='diamond'?1-mag:1-mag/2;
   p.x=c.x+(a.side==='left'?-1:1)*b.w/2*k;
  }
 }
 return p;
}
function curvePoint(p0,p1,p2,p3,t){const u=1-t;return {x:u*u*u*p0.x+3*u*u*t*p1.x+3*u*t*t*p2.x+t*t*t*p3.x,y:u*u*u*p0.y+3*u*u*t*p1.y+3*u*t*t*p2.y+t*t*t*p3.y};}
function geometry(r,a,b){const s=style(r.style),p0=position(a,r.start,center(b)),p3=position(b,r.end,center(a)),distance=Math.hypot(p3.x-p0.x,p3.y-p0.y),len=clamp(distance*.35,40,240);
 const p1={x:p0.x+(r.c1?.x??p0.nx*len),y:p0.y+(r.c1?.y??p0.ny*len)},p2={x:p3.x+(r.c2?.x??p3.nx*len),y:p3.y+(r.c2?.y??p3.ny*len)};
 let path,mid,points;if(s.kind==='straight'){path=`M${p0.x},${p0.y} L${p3.x},${p3.y}`;mid={x:(p0.x+p3.x)/2,y:(p0.y+p3.y)/2};points=[p0,p3];}
 else if(s.kind==='elbow'){path=`M${p0.x},${p0.y} L${p1.x},${p1.y} L${p2.x},${p2.y} L${p3.x},${p3.y}`;mid={x:(p1.x+p2.x)/2,y:(p1.y+p2.y)/2};points=[p0,p1,p2,p3];}
 else{path=`M${p0.x},${p0.y} C${p1.x},${p1.y} ${p2.x},${p2.y} ${p3.x},${p3.y}`;mid=curvePoint(p0,p1,p2,p3,.5);points=[p0,p3];for(const key of ['x','y']){const A=-p0[key]+3*p1[key]-3*p2[key]+p3[key],B=2*(p0[key]-2*p1[key]+p2[key]),D=p1[key]-p0[key],disc=B*B-4*A*D;let ts=[];if(Math.abs(A)<1e-9){if(Math.abs(B)>1e-9)ts=[-D/B];}else if(disc>=0)ts=[(-B+Math.sqrt(disc))/(2*A),(-B-Math.sqrt(disc))/(2*A)];for(const t of ts)if(t>0&&t<1)points.push(curvePoint(p0,p1,p2,p3,t));}}
 return {path,x:mid.x,y:mid.y,p0,p1,p2,p3,points,style:s};
}
function arrow(type,p,from,s){if(type==='none')return '';if(type==='dot')return `<circle cx="${p.x}" cy="${p.y}" r="${Math.max(3,s.width*2)}" fill="${s.color}"/>`;
 let dx=p.x-from.x,dy=p.y-from.y,n=Math.hypot(dx,dy);if(n<.001){dx=1;dy=0;n=1;}const x=dx/n,y=dy/n,size=7+s.width*2;
 if(type==='triangle'||type==='diamond'){
  const bx=p.x-x*size,by=p.y-y*size,side=size*.45;
  const d=type==='triangle'?`M${p.x},${p.y} L${bx-y*side},${by+x*side} L${bx+y*side},${by-x*side} Z`:`M${p.x},${p.y} L${p.x-x*size*.5-y*side},${p.y-y*size*.5+x*side} L${bx},${by} L${p.x-x*size*.5+y*side},${p.y-y*size*.5-x*side} Z`;
  return `<path class="relation-marker-${type}" d="${d}" fill="${s.color}" stroke="${s.color}" stroke-width="${s.width}" stroke-linejoin="round"/>`;
 }
 return `<path d="M${p.x-x*size-y*size*.45},${p.y-y*size+x*size*.45} L${p.x},${p.y} L${p.x-x*size+y*size*.45},${p.y-y*size-x*size*.45}" fill="none" stroke="${s.color}" stroke-width="${s.width}" stroke-linecap="round" stroke-linejoin="round"/>`;
}
function labelStyle(raw={}){const s=style(raw),family=s.labelFontFamily==='auto'?'system':s.labelFontFamily;return {size:s.labelSize,color:s.labelColor||s.color,family:s.labelFontFamily,stack:LABEL_FONTS[family]||LABEL_FONTS.system,weight:s.labelFontWeight};}
function labelMarkup(r,g,{hit=false,background='#fcfdfa'}={}){if(!r.label)return '';const s=g.style,id=E(r.id),ls=labelStyle(s);return `<text class="relation-label"${hit?` data-rel-label="${id}" data-rel-id="${id}"`:''} x="${g.x}" y="${g.y-7}" text-anchor="middle" font-family="${E(ls.stack)}" font-size="${ls.size}" font-weight="${ls.weight}" style="font-size:${ls.size}px;font-weight:${ls.weight};fill:${ls.color};stroke:${background};stroke-width:5;pointer-events:${hit?'all':'none'}" paint-order="stroke" role="button" aria-label="关系说明：${E(r.label)}。双击编辑文字">${E(r.label)}</text>`;}
 function markup(r,g,{hit=false,selected=false,ghost=false,preview=false,background='#fcfdfa',hideLabel=false}={}){const s={...g.style,...(preview?{color:'#ed983f',opacity:1}:{})},dash=({dashed:'7 5',dotted:'.1 5',longdash:'16 7',dashdot:'10 4 1 4'})[s.dash]||'none',id=E(r.id),attr=hit?` data-relation="${id}"`:'';
 let html=`<g class="relation-drawing${ghost?' relation-ghost':''}${preview?' relation-preview-line':''}" opacity="${ghost ? .22 : s.opacity}">`;
 if(selected&&!preview)html+=`<path class="relation-selection-halo" d="${g.path}" fill="none" stroke="#7298d5" stroke-width="7" opacity=".18" vector-effect="non-scaling-stroke"/>`;
 html+=`<path class="relation-path" d="${g.path}" fill="none" style="stroke:${s.color};stroke-width:${s.width};stroke-dasharray:${dash};stroke-linecap:round;opacity:1"/>`;
 html+=arrow(s.startArrow,g.p0,s.kind==='straight'?g.p3:g.p1,s)+arrow(s.endArrow,g.p3,s.kind==='straight'?g.p0:g.p2,s);
 if(hit&&!ghost)html+=`<path class="relation-hit"${attr} d="${g.path}" fill="none" style="stroke:transparent;stroke-width:16;pointer-events:stroke" vector-effect="non-scaling-stroke" tabindex="0" role="button" aria-label="${E(r.label||'未命名关系线')}，拖动控制点或双击设置"/>`;
 if(r.label&&!hideLabel)html+=labelMarkup({...r,style:s},{...g,style:s},{hit,background});
 return html+'</g>';
}
function bounds(m,l,show=true){const b={...l.bounds};if(!show)return b;let right=b.x+b.w,bottom=b.y+b.h;for(const r of m.relations){const a=l.byId[r.from],z=l.byId[r.to];if(!a||!z)continue;const g=geometry(r,a,z),points=[...g.points];if(r.label){const w=[...r.label].reduce((s,c)=>s+(c.charCodeAt(0)>255?g.style.labelSize:g.style.labelSize*.8),0);points.push({x:g.x-w/2-8,y:g.y-g.style.labelSize*1.5-12},{x:g.x+w/2+8,y:g.y+8});}for(const p of points){b.x=Math.min(b.x,p.x-22);b.y=Math.min(b.y,p.y-22);right=Math.max(right,p.x+22);bottom=Math.max(bottom,p.y+22);}}b.w=right-b.x;b.h=bottom-b.y;return b;}
function moved(r,kind,p,a,b){const next=JSON.parse(JSON.stringify(r)),g=geometry(r,a,b);if(kind==='c1'||kind==='c2'){const base=kind==='c1'?g.p0:g.p3;next[kind]={x:clamp(p.x-base.x,-4000,4000),y:clamp(p.y-base.y,-4000,4000)};if(g.style.kind==='straight')next.style={...g.style,kind:'curve'};}return next;}
const api={DEFAULT,style,extras,anchor,project,position,center,geometry,curvePoint,markup,labelMarkup,labelStyle,bounds,moved};if(typeof module!=='undefined'&&module.exports)module.exports=api;global.ZRelations=api;
})(typeof globalThis!=='undefined'?globalThis:this);
