/* Validated editor extensions. Shared source files and document identity stay intact. */
(function(global){
'use strict';
const FONT_OPTIONS=[
 ['yahei','微软雅黑','"Microsoft YaHei", "PingFang SC", sans-serif'],
 ['dengxian','等线','DengXian, "Microsoft YaHei", sans-serif'],
 ['simsun','宋体 SimSun','SimSun, "Songti SC", serif'],
 ['kaiti','楷体','KaiTi, STKaiti, serif'],
 ['fangsong','仿宋','FangSong, STFangsong, serif'],
 ['simhei','黑体','SimHei, "Microsoft YaHei", sans-serif'],
 ['arial','Arial','Arial, "Microsoft YaHei", sans-serif'],
 ['times','Times New Roman','"Times New Roman", SimSun, serif'],
 ['georgia','Georgia','Georgia, SimSun, serif'],
 ['consolas','Consolas','Consolas, "Courier New", "Microsoft YaHei", monospace']
];
const LAYOUTS=[['both','左右分布'],['right','向右展开'],['left','向左展开'],['org-down','组织图 · 向下'],['org-up','组织图 · 向上'],['directory-right','目录树 · 向右'],['directory-left','目录树 · 向左'],['timeline-h','横向时间轴'],['timeline-v','纵向时间轴'],['fishbone-right','鱼骨图 · 向右'],['fishbone-left','鱼骨图 · 向左'],['radial','放射图'],['bubble','气泡图']];
const idOK=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(id)&&!['__proto__','constructor','prototype'].includes(id);
function install(C,V,G,R){
 if(C.__qisiEditorTools)return;
 const fonts=Object.fromEntries(FONT_OPTIONS.map(x=>[x[0],x[2]]));Object.assign(V.FONTS,fonts);
 const normalize=V.normalizeAppearance;
 V.normalizeAppearance=function(raw){
  const out=normalize(raw);if(!raw)return out;
  if(raw.fontFamily!==undefined){if(!['auto',...Object.keys(V.FONTS)].includes(raw.fontFamily))throw Error('不支持的默认字体。');if(raw.fontFamily!=='auto')out.fontFamily=raw.fontFamily;}
  if(raw.layoutMode!==undefined){if(!LAYOUTS.some(x=>x[0]===raw.layoutMode))throw Error('不支持的扩展布局。');out.layoutMode=raw.layoutMode;}
  if(raw.pathMode!==undefined){if(raw.pathMode!=='orthogonal')throw Error('不支持的扩展路径。');out.pathMode=raw.pathMode;}
  return out;
 };
 const baseVisualStyle=V.style;
 V.style=function(m,n,d,branch){
  if(m?.levelStyles && n?.id && m.nodes?.[n.id]){
   // Focus and layout can rebase display depth. Only the actual parent
   // chain decides which level applies. Never persist the resolved values.
   let depth=0,family;
   for(let p=C.parentOf(m,n.id);p;p=C.parentOf(m,p.id)){
    depth++;
    if(!family && p.fontFamily && p.fontFamily!=='auto' && V.FONTS[p.fontFamily])family=p.fontFamily;
   }
   return baseVisualStyle(m,n,depth,branch,family);
  }
  const out=baseVisualStyle(m,n,d,branch);
  if(!n||(n.fontFamily&&n.fontFamily!=='auto'))return out;
  let inherited='';
  if(m&&m.nodes&&n.id){
   let p=C.parentOf(m,n.id);
   while(p){if(p.fontFamily&&p.fontFamily!=='auto'&&V.FONTS[p.fontFamily]){inherited=p.fontFamily;break;}p=C.parentOf(m,p.id);}
  }
  if(!inherited&&m&&m.appearance&&m.appearance.fontFamily&&m.appearance.fontFamily!=='auto'&&V.FONTS[m.appearance.fontFamily])inherited=m.appearance.fontFamily;
  if(inherited){out.family=inherited;out.stack=V.FONTS[inherited];}
  return out;
 };
 // One read model for whole-node commands and the brush. It is never
 // assigned wholesale to a document node.
 V.nodeStyleValues=function(m,n,d,branch){
  const s=V.style(m,n,d,branch);
  return {fontFamily:s.family,fontSize:s.size,fontWeight:s.weight,
   fontItalic:s.italic??!!n.fontItalic,fontUnderline:s.underline??!!n.fontUnderline,
   textColor:s.text,fillColor:s.fill,borderColor:s.border,shape:s.shape};
 };
 const nodeExtras=V.validateNodeExtras;
 V.validateNodeExtras=function(n,out){
  nodeExtras(n,out);
  for(const k of ['fontItalic','fontUnderline'])if(n[k]!==undefined){if(typeof n[k]!=='boolean')throw Error('文字样式无效。');out[k]=n[k];}
  if(n.summaryOf!==undefined){if(!Array.isArray(n.summaryOf)||!n.summaryOf.length||n.summaryOf.length>2000||!n.summaryOf.every(idOK)||n.summaryOf.includes(n.id))throw Error('概要范围无效。');out.summaryOf=[...new Set(n.summaryOf)];}
  if(n.summaryOffset!==undefined){const p=n.summaryOffset;if(!p||![p.x,p.y].every(v=>Number.isFinite(v)&&Math.abs(v)<=1000000))throw Error('概要偏移超出范围。');out.summaryOffset={x:p.x,y:p.y};}
  return out;
 };
 // Relationship labels share the added font families and text styling.
 const rStyle=R.style,rExtras=R.extras,rGeo=R.geometry,rLabelStyle=R.labelStyle,rLabel=R.labelMarkup,rMarkup=R.markup,rBounds=R.bounds;
 function safeStyle(raw={}){if(!raw||typeof raw!=='object'||Array.isArray(raw))return raw;return {...raw,...(fonts[raw.labelFontFamily]?{labelFontFamily:'system'}:{})};}
 R.style=function(raw={}){const out=rStyle(safeStyle(raw));if(fonts[raw.labelFontFamily])out.labelFontFamily=raw.labelFontFamily;for(const k of ['labelItalic','labelUnderline'])if(raw[k]!==undefined){if(typeof raw[k]!=='boolean')throw Error('关系文字样式无效。');if(raw[k])out[k]=true;}return out;};
 R.extras=function(r){const out=rExtras({...r,...(r.style?{style:safeStyle(r.style)}:{})});if(r.style)out.style=R.style(r.style);return out;};
 R.geometry=function(r,a,b){const g=rGeo({...r,style:safeStyle(r.style)},a,b);g.style=R.style(r.style);return g;};
 R.labelStyle=function(raw={}){const out=rLabelStyle(safeStyle(raw));if(fonts[raw?.labelFontFamily]){out.family=raw.labelFontFamily;out.stack=fonts[raw.labelFontFamily];}out.italic=!!raw?.labelItalic;out.underline=!!raw?.labelUnderline;return out;};
 function labelHTML(html,raw={}){return html.replace(/<text\b[^>]*class="relation-label"[^>]*>/g,tag=>tag.replace(/font-family="[^"]*"/,'font-family="'+C.esc(R.labelStyle(raw).stack)+'"').replace('<text','<text font-style="'+(raw.labelItalic?'italic':'normal')+'" text-decoration="'+(raw.labelUnderline?'underline':'none')+'"'));}
 R.labelMarkup=function(r,g,o){return labelHTML(rLabel({...r,style:safeStyle(r.style)},{...g,style:safeStyle(g.style)},o),r.style||g.style);};
 R.markup=function(r,g,o){return labelHTML(rMarkup({...r,style:safeStyle(r.style)},{...g,style:safeStyle(g.style)},o),r.style||g.style);};
 R.bounds=function(m,l,show){return rBounds({...m,relations:m.relations.map(r=>({...r,style:safeStyle(r.style)}))},l,show);};
 const nodeHTML=G.nodeMarkup,svg=G.svgDocument;
 function decorate(html,n){if(!n)return html;const attrs=' font-style="'+(n.fontItalic?'italic':'normal')+'" text-decoration="'+(n.fontUnderline?'underline':'none')+'"';return html.replace('<g class="node-inline-title"','<g class="node-inline-title"'+attrs).replace(/<text\b([^>]*class="(?:node-title|inline-text)[^"]*"[^>]*)>/g,'<text$1'+attrs+'>');}
 function emphasis(m,b){
  const n=m.nodes[b.id];
  if(!m.levelStyles)return n;
  const s=V.style(m,n,b.d,b.color);
  return {fontItalic:s.italic,fontUnderline:s.underline};
 }
 G.nodeMarkup=function(m,b,o){return decorate(nodeHTML(m,b,o),emphasis(m,b));};
 G.svgDocument=function(m,l,show){let result=svg(m,l,show);for(const b of l.nodes){const original=nodeHTML(m,b,{controls:false});result=result.replace(original,()=>decorate(original,emphasis(m,b)));}return result;};
 const move=C.moveNode;
 C.moveNode=function(m,id,parent,index){const ret=move(m,id,parent,index);for(const n of Object.values(m.nodes))if(n.summaryOf){const desc=new Set(C.descendants(m,n.id));n.summaryOf=n.summaryOf.filter(k=>m.nodes[k]&&!desc.has(k));if(!n.summaryOf.length){delete n.summaryOf;delete n.summaryOffset;}}return ret;};
 const remove=C.removeNode;
 C.removeNode=function(m,id){const ret=remove(m,id);for(const n of Object.values(m.nodes))if(n.summaryOf){n.summaryOf=n.summaryOf.filter(id=>m.nodes[id]);if(!n.summaryOf.length){delete n.summaryOf;delete n.summaryOffset;}}return ret;};
 const paste=C.pasteSubtree;
 C.pasteSubtree=function(m,clip,parent,index){const safe=C.clone(clip);for(const n of Object.values(safe.nodes||{})){delete n.summaryOf;delete n.summaryOffset;}return paste(m,safe,parent,index);};
 C.__qisiEditorTools=true;
}
const api={install,FONT_OPTIONS,LAYOUTS};if(typeof module!=='undefined'&&module.exports)module.exports=api;else{global.QisiEditorTools=api;install(global.ZCore,global.ZVisual,global.ZGraphics,global.ZRelations);}
})(typeof globalThis!=='undefined'?globalThis:this);
