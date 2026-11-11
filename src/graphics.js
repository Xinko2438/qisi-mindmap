/* SVG rendering primitives used identically on the canvas and in exports. */
(function(global){
'use strict';
const Q=typeof module!=='undefined'&&module.exports?require('./content-core.js'):global.ZContent;
const R=typeof module!=='undefined'&&module.exports?require('./relations-core.js'):global.ZRelations;
const C=typeof module!=='undefined'&&module.exports?require('./core.js'):global.ZCore,V=typeof module!=='undefined'&&module.exports?require('./visual-core.js'):global.ZVisual,E=C.esc;
function nodeMarkup(m,b,{selected=false,match=false,controls=true}={}){
 const n=m.nodes[b.id],I=typeof module!=='undefined'&&module.exports?require('./inline-core.js'):global.ZInline,s=V.style(m,n,b.d,b.color),radius=Math.min(s.radius,b.h/2),fill=match?'#fffae9':V.svgColor(s.fill),border=V.svgColor(s.border),frame=(s.shape==='none'||s.shape==='underline')?'none':border;
 const level=b.d>3?'deep':b.d,lh=b.size+6,total=b.lines.length*lh;
 let html=`<g data-id="${E(b.id)}" class="map-node level-${level}${selected?' selected':''}${match?' match':''}" transform="translate(${b.x},${b.y})" role="button" aria-label="${E(C.label(n))}" aria-expanded="${n.children.length?!n.collapsed:false}"><title>${E(C.label(n))}</title><rect class="node-box" width="${b.w}" height="${b.h}" rx="${radius}" style="fill:${fill};stroke:${frame};stroke-width:${b.d===0?1.4:1}"/>`;
 if(['ellipse','diamond','hexagon'].includes(s.shape)){
  const paint=`style="fill:${fill};stroke:${frame};stroke-width:${b.d===0?1.4:1}"`;
  const frameShape=s.shape==='ellipse'?`<ellipse class="node-box" cx="${b.w/2}" cy="${b.h/2}" rx="${b.w/2}" ry="${b.h/2}" ${paint}/>`:s.shape==='diamond'?`<polygon class="node-box" points="${b.w/2},0 ${b.w},${b.h/2} ${b.w/2},${b.h} 0,${b.h/2}" ${paint}/>`:`<polygon class="node-box" points="${b.w/4},0 ${b.w*3/4},0 ${b.w},${b.h/2} ${b.w*3/4},${b.h} ${b.w/4},${b.h} 0,${b.h/2}" ${paint}/>`;
  html=html.replace(/<rect class="node-box"[^>]*\/>/,()=>frameShape);
 }
 if(s.shape==='underline')html+=`<path class="node-underline" d="M0,${b.h} H${b.w}" style="fill:none;stroke:${border};stroke-width:1.3;pointer-events:none"/>`;
 const haloPaint='fill="none" stroke="#7298d5" stroke-width="2" pointer-events="none"';
 if(s.shape==='ellipse')html+=`<ellipse class="selection-halo" cx="${b.w/2}" cy="${b.h/2}" rx="${b.w/2}" ry="${b.h/2}" ${haloPaint}/>`;
 else if(s.shape==='diamond')html+=`<polygon class="selection-halo" points="${b.w/2},0 ${b.w},${b.h/2} ${b.w/2},${b.h} 0,${b.h/2}" ${haloPaint}/>`;
 else if(s.shape==='hexagon')html+=`<polygon class="selection-halo" points="${b.w/4},0 ${b.w*3/4},0 ${b.w},${b.h/2} ${b.w*3/4},${b.h} ${b.w/4},${b.h} 0,${b.h/2}" ${haloPaint}/>`;
 else html+=`<rect class="selection-halo" x="0" y="0" width="${b.w}" height="${b.h}" rx="${radius}" ry="${radius}" ${haloPaint}/>`;
 if(b.inlineTitle)html+=I.markup(b.inlineTitle,s,b.w);else {html+=`<text class="node-title" x="${b.w/2}" y="${(b.content?.titleHeight||b.h)/2-total/2+b.size+1}" text-anchor="middle" font-family="${E(s.stack)}" font-size="${b.size}" font-weight="${s.weight}" fill="${s.text}">`;
 b.lines.forEach((line,i)=>html+=`<tspan x="${b.w/2}" dy="${i?lh:0}">${E(line)}</tspan>`);html+='</text>';}
 if(b.content)html+=Q.markup(b.content,V.FONTS.sans);
 if(n.mark)html+=`<g class="task-badge"${controls?` data-task-toggle="${E(n.id)}" role="button" aria-label="${n.mark==='todo'?'标记为完成':n.mark==='done'?'标记为待办':'重点节点'}"`:''}><circle cx="7" cy="5" r="9" fill="${n.mark==='star'?'#fff6dc':'#eef5ef'}" stroke="#b6cbb8"/><text x="7" y="9" text-anchor="middle" font-family="${E(V.FONTS.sans)}" font-size="12" fill="#648270">${{todo:'□',done:'✓',star:'★'}[n.mark]}</text></g>`;
 if(n.note)html+=`<text class="note-indicator" x="${b.w-10}" y="${b.h-6}" text-anchor="middle" fill="#8ea090" font-family="${E(V.FONTS.sans)}" font-size="10">≡</text>`;
 if(controls&&n.children.length&&b.d!==0){const fx=b.side==='left'?-9:b.w+9;html+=`<g class="fold" data-fold="${E(b.id)}" transform="translate(${fx},${b.h/2})" role="button" aria-label="${n.collapsed?'展开子节点':'收起子节点'}"><rect x="-8" y="-8" width="16" height="16" rx="4"/><text text-anchor="middle" y="3.5">${n.collapsed?n.children.length:'−'}</text></g>`;}
 return html+'</g>';
}
function edgeMarkup(m,a,b){const v=V.normalizeAppearance(m.appearance);return `<path data-edge-to="${E(b.id)}" d="${C.edgePath(a,b,v)}" class="edge" style="fill:none;stroke:${v.lineColor||b.color};stroke-width:${v.lineWidth};opacity:${v.lineOpacity};stroke-dasharray:${V.dash(v)||'none'};stroke-linecap:round;stroke-linejoin:round"/>`;}
function backgroundMarkup(m,bounds,id='canvas-pattern',transform=''){
 const v=V.normalizeAppearance(m.appearance);let html=`<rect class="map-background" x="${bounds.x}" y="${bounds.y}" width="${bounds.w}" height="${bounds.h}" fill="${v.background}"/>`;
 if(v.pattern!=='none'){
  const shape=v.pattern==='dots'?`<circle cx="1" cy="1" r="1" fill="${v.patternColor}"/>`:`<path d="M0 24 V0 H24" fill="none" stroke="${v.patternColor}" stroke-width=".65"/>`;
  html+=`<defs><pattern id="${id}" width="24" height="24" patternUnits="userSpaceOnUse"${transform?` patternTransform="${E(transform)}"`:''}>${shape}</pattern></defs><rect x="${bounds.x}" y="${bounds.y}" width="${bounds.w}" height="${bounds.h}" fill="url(#${id})"/>`;
 }return html;
}
function relationGeometry(a,b){const x1=a.x+a.w/2,y1=a.y+a.h/2,x2=b.x+b.w/2,y2=b.y+b.h/2,up=y2>=y1?1:-1;return {path:`M${x1},${y1} Q${(x1+x2)/2},${(y1+y2)/2-65*up} ${x2},${y2}`,x:(x1+x2)/2,y:(y1+y2)/2-32*up};}
function svgDocument(m,l,showRelations=true){
 const b=R.bounds(m,l,showRelations),v=V.normalizeAppearance(m.appearance);
 let s=`<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(b.w)}" height="${Math.ceil(b.h)}" viewBox="${b.x} ${b.y} ${b.w} ${b.h}"><style>.selection-halo{display:none}.map-node text{user-select:none}.task-badge text{pointer-events:none}</style>`;
 s+=backgroundMarkup(m,b,'export-pattern');for(const e of l.edges)s+=edgeMarkup(m,l.byId[e.from],l.byId[e.to]);
  if(showRelations){for(const r of m.relations){const a=l.byId[r.from],z=l.byId[r.to];if(a&&z)s+=R.markup(r,R.geometry(r,a,z),{background:v.background});}}
 for(const n of l.nodes)s+=nodeMarkup(m,n,{controls:false});return s+'</svg>';
}
const api={exportBounds:R.bounds,nodeMarkup,edgeMarkup,backgroundMarkup,relationGeometry,svgDocument};if(typeof module!=='undefined'&&module.exports)module.exports=api;global.ZGraphics=api;
})(typeof globalThis!=='undefined'?globalThis:this);
