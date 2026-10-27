/* Validated table themes and selectable media; the same SVG is used for exports. */
(function(global){
'use strict';
const THEMES=[
 {id:'plain',name:'极简白',header:'#ffffff',body:'#ffffff',stripe:'#ffffff',border:'#dedede',text:'#414141',lines:'rows'},
 {id:'grid',name:'细线网格',header:'#f3f3f3',body:'#ffffff',stripe:'#ffffff',border:'#dedede',text:'#414141',lines:'grid'},
 {id:'zebra',name:'隔行浅灰',header:'#eeeeee',body:'#ffffff',stripe:'#f6f6f6',border:'#e5e5e5',text:'#414141',lines:'rows'},
 {id:'blue',name:'雾蓝表头',header:'#eaf0f8',body:'#ffffff',stripe:'#f7f9fc',border:'#d9e1ea',text:'#35465d',lines:'rows'},
 {id:'mint',name:'薄荷表头',header:'#eaf3ed',body:'#ffffff',stripe:'#f7faf8',border:'#d9e5dd',text:'#3d5545',lines:'rows'},
 {id:'booktabs',name:'三线表',header:'#ffffff',body:'#ffffff',stripe:'#ffffff',border:'#5f5f5f',text:'#333333',lines:'booktabs'}
];
function theme(id){return THEMES.find(t=>t.id===id)||THEMES[1];}
function install(C,Q,I){
 if(Q.__qisiMedia)return;
 const normalize=Q.table,extras=Q.extras,layout=Q.layout,inline=I.markup;
 function withTheme(raw,t){if(raw.theme!==undefined){if(!THEMES.some(p=>p.id===raw.theme))throw Error('不支持的表格风格。');t.theme=raw.theme;}return t;}
 Q.table=raw=>withTheme(raw,normalize(raw));
 Q.extras=function(n,out){extras(n,out);if(n.table&&out.table)withTheme(n.table,out.table);};
 Q.layout=function(n,options){const result=layout(n,options);result.mediaNodeId=n.id;if(result.table){result.table.theme=n.table.theme||'grid';}return result;};
 Q.markup=function(content,stack){
  if(!content)return '';const E=C.esc,node=E(content.mediaNodeId||'');let html='<g class="node-content" pointer-events="none">';
  for(const im of content.images)html+='<image class="node-image" data-media-node="'+node+'" data-media-image="'+E(im.id)+'" data-media-kind="block" x="'+im.x+'" y="'+im.y+'" width="'+im.w+'" height="'+im.h+'" href="'+E(im.src)+'" pointer-events="all" preserveAspectRatio="xMidYMid meet"><title>'+E(im.alt||'节点图片')+'</title></image>';
  if(content.table){
   const t=content.table,s=theme(t.theme);let y=t.y;html+='<g class="node-table" data-media-node="'+node+'" data-table-theme="'+s.id+'" pointer-events="all" role="button" aria-label="节点表格">';
   t.rows.forEach((row,r)=>{
    const fill=row.header?s.header:r%2===0?s.stripe:s.body;
    row.cells.forEach((lines,j)=>{const x=t.x+j*t.col,align=t.align[j],tx=align==='center'?x+t.col/2:align==='right'?x+t.col-10:x+10;
     html+='<g data-table-row="'+r+'" data-table-col="'+j+'"><rect x="'+x+'" y="'+y+'" width="'+t.col+'" height="'+row.h+'" fill="'+fill+'"'+(s.lines==='grid'?' stroke="'+s.border+'" stroke-width=".8"':'')+'/>';
     html+='<text pointer-events="none" font-family="'+E(stack)+'" font-size="'+t.size+'" font-weight="'+(row.header?600:400)+'" fill="'+s.text+'" text-anchor="'+(align==='center'?'middle':align==='right'?'end':'start')+'">';
     lines.forEach((text,i)=>html+='<tspan x="'+tx+'" y="'+(y+12+t.size+i*(t.size+6))+'">'+E(text)+'</tspan>');html+='</text></g>';
    });
    y+=row.h;
    if(s.lines==='rows'||(s.lines==='booktabs'&&(r===0||r===t.rows.length-1)))html+='<path d="M'+t.x+','+y+' H'+(t.x+t.w)+'" fill="none" stroke="'+s.border+'" stroke-width="'+(s.lines==='booktabs'?(r===t.rows.length-1?1.6:1):.8)+'" pointer-events="none"/>';
   });
   if(s.lines==='booktabs')html+='<path d="M'+t.x+','+t.y+' H'+(t.x+t.w)+'" fill="none" stroke="'+s.border+'" stroke-width="1.6" pointer-events="none"/>';
   html+='</g>';
  }
  return html+'</g>';
 };
 I.markup=function(...args){return inline(...args).replace(/<image class="node-inline-image"/g,'<image pointer-events="all" class="node-inline-image"');};
 Q.__qisiMedia=true;
}
const api={THEMES,theme,install};if(typeof module!=='undefined'&&module.exports)module.exports=api;
else {global.QisiMedia=api;install(global.ZCore,global.ZContent,global.ZInline);}
})(typeof globalThis!=='undefined'?globalThis:this);
