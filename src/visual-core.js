/* Validated visual data shared by live canvas, layout, templates and image export. */
(function(global){
'use strict';
const FONTS={sans:'"Noto Sans CJK SC", "Microsoft YaHei", "PingFang SC", sans-serif',serif:'"Noto Serif CJK SC", "SimSun", "Songti SC", serif',system:'system-ui, "Microsoft YaHei", sans-serif',mono:'Consolas, "Noto Sans Mono CJK SC", "Microsoft YaHei", monospace'};
const DEFAULT={background:'#fbfcfa',pattern:'none',patternColor:'#dce4dd',lineStyle:'curve',lineDash:'solid',lineWidth:1.3,lineOpacity:.55,lineColor:'',nodeShape:'auto',horizontalGap:48,verticalGap:18};
const SHAPES=['auto','rounded','square','pill','ellipse','diamond','hexagon','underline','none'];
const HEX=/^#[0-9a-f]{6}$/i;
const own=(x,k)=>Object.prototype.hasOwnProperty.call(x,k);
function color(value,empty=false,transparent=false){return typeof value==='string'&&(HEX.test(value)||(empty&&value==='')||(transparent&&value==='transparent'));}
function normalizeAppearance(raw){
 if(raw===undefined)return {...DEFAULT};
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('外观配置必须是对象。');
 const out={...DEFAULT};
 for(const k of ['background','patternColor','lineColor'])if(own(raw,k)){if(!color(raw[k],k==='lineColor'))throw Error('外观颜色必须是 #RRGGBB。');out[k]=raw[k];}
 const enums={pattern:['none','dots','grid'],lineStyle:['curve','elbow','straight'],lineDash:['solid','dashed','dotted','longdash','dashdot'],nodeShape:SHAPES};
 for(const [k,values]of Object.entries(enums))if(own(raw,k)){if(!values.includes(raw[k]))throw Error('不支持的外观样式：'+k);out[k]=raw[k];}
 if(own(raw,'fontFamily')){if(!['auto',...Object.keys(FONTS)].includes(raw.fontFamily))throw Error('不支持的默认字体。');if(raw.fontFamily!=='auto')out.fontFamily=raw.fontFamily;}
 for(const [k,min,max]of [['lineWidth',.5,5],['lineOpacity',.15,1],['horizontalGap',20,180],['verticalGap',8,100]])if(own(raw,k)){if(!Number.isFinite(raw[k])||raw[k]<min||raw[k]>max)throw Error('连线数值超过范围：'+k);out[k]=Math.round(raw[k]*100)/100;}
 return out;
}
function validateNodeExtras(n,out){
 for(const k of ['textColor','fillColor','borderColor'])if(own(n,k)){if(!color(n[k],false,k!=='textColor'))throw Error('节点颜色格式不正确：'+k);out[k]=n[k];}
 if(own(n,'fontFamily')){if(!['auto',...Object.keys(FONTS)].includes(n.fontFamily))throw Error('字体须使用内置字体族。');out.fontFamily=n.fontFamily;}
 if(own(n,'fontWeight')){if(![400,600].includes(n.fontWeight))throw Error('字体粗细只支持常规或加粗。');out.fontWeight=n.fontWeight;}
 if(own(n,'shape')){if(!SHAPES.includes(n.shape))throw Error('节点形状不受支持。');out.shape=n.shape;}
 if(own(n,'nodeWidth')){if(!Number.isFinite(n.nodeWidth)||n.nodeWidth<80||n.nodeWidth>800)throw Error('节点宽度范围为 80–800 px。');out.nodeWidth=Math.round(n.nodeWidth);}
 return out;
}
// Sparse overrides only. The same validator is used by disk, portable
// documents and style presets. Never store computed inherited values.
function validateLevelStyles(raw){
 const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
 const allowed=['fontFamily','fontSize','fontWeight','fontItalic','fontUnderline','textColor','fillColor','borderColor','shape'];
 if(!object(raw))throw Error('层级规则无效。');
 const result={};
 for(const [level,rule] of Object.entries(raw)){
  if(!['root','first','deeper'].includes(level)||!object(rule)||Object.keys(rule).some(k=>!allowed.includes(k)))throw Error('层级样式包含不支持的字段。');
  const out={};
  validateNodeExtras(rule,out);
  if(own(rule,'fontSize')){
   if(!Number.isFinite(rule.fontSize)||rule.fontSize<10||rule.fontSize>48)throw Error('层级字号无效。');
   out.fontSize=rule.fontSize;
  }
  for(const k of ['fontItalic','fontUnderline'])if(own(rule,k)){
   if(typeof rule[k]!=='boolean')throw Error('层级文字样式无效。');
   out[k]=rule[k];
  }
  for(const k of ['fontFamily','shape'])if(out[k]==='auto')delete out[k];
  if(Object.keys(out).length)result[level]=out;
 }
 return result;
}
function style(m,n,d,branch='#6489b9',inheritedFontFamily){
 if(m.levelStyles){
  const levels=typeof module!=='undefined'&&module.exports?require('../v2/level-styles-core.js'):global.QisiLevelStyles;
  if(!levels?.resolveNodeStyle)throw Error('缺少层级样式模块，无法安全显示。');
  const s=levels.resolveNodeStyle(m,n,d,{branchColor:branch,inheritedFontFamily});
  return {size:s.fontSize,family:s.fontFamily,stack:FONTS[s.fontFamily],weight:s.fontWeight,
   text:s.textColor,fill:s.fillColor,border:s.borderColor,shape:s.shape,
   radius:s.shape==='square'?0:s.shape==='pill'?999:d===0?9:6,
   italic:s.fontItalic,underline:s.fontUnderline};
 }
 const a=normalizeAppearance(m.appearance),family=n.fontFamily&&n.fontFamily!=='auto'?n.fontFamily:(a.fontFamily&&a.fontFamily!=='auto'?a.fontFamily:(d<=1?'serif':'sans'));
 const shape=n.shape&&n.shape!=='auto'?n.shape:(a.nodeShape==='auto'?'rounded':a.nodeShape);
 return {size:n.fontSize||(d===0?22:d===1?16:d===2?15:14),family,stack:FONTS[family],weight:n.fontWeight||400,
 text:n.textColor||'#333333',fill:n.fillColor||(shape==='underline'||shape==='none'?'transparent':'#ffffff'),
 border:n.borderColor||(shape==='none'?'transparent':shape==='underline'?branch:d===0?'#d0d0d0':'#e0e0e0'),shape,
 radius:shape==='square'?0:shape==='pill'?999:d===0?9:6};
}
function dash(a){const width=a.lineWidth;return a.lineDash==='dashed'?`${6*width} ${4*width}`:a.lineDash==='dotted'?`.1 ${3.3*width}`:a.lineDash==='longdash'?`${16*width} ${7*width}`:a.lineDash==='dashdot'?`${10*width} ${4*width} ${width} ${4*width}`:'';}
function edgePath(a,b,raw){
 const v=normalizeAppearance(raw),right=b.side!=='left',x1=right?a.x+a.w:a.x,y1=a.y+(a.shape==='underline'?a.h:a.h/2),x2=right?b.x:b.x+b.w,y2=b.y+(b.shape==='underline'?b.h:b.h/2),mid=(x1+x2)/2;
 if(v.lineStyle==='straight'||Math.abs(y1-y2)<.01)return `M${x1},${y1} L${x2},${y2}`;
 if(v.lineStyle==='curve')return `M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`;
 const dx=Math.sign(x2-x1)||1,dy=Math.sign(y2-y1),r=Math.min(10,Math.abs(x2-x1)/4,Math.abs(y2-y1)/2);
 return `M${x1},${y1} H${mid-dx*r} Q${mid},${y1} ${mid},${y1+dy*r} V${y2-dy*r} Q${mid},${y2} ${mid+dx*r},${y2} H${x2}`;
}
function svgColor(c){return c==='transparent'?'none':c;}
const api={DEFAULT,FONTS,SHAPES,color,normalizeAppearance,validateNodeExtras,validateLevelStyles,style,dash,edgePath,svgColor};
if(typeof module!=='undefined'&&module.exports)module.exports=api;global.ZVisual=api;
})(typeof globalThis!=='undefined'?globalThis:this);
