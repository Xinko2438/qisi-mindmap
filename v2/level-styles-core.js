/* Values only. The caller supplies the actual tree depth and applies text runs
   to individual ranges after resolving this node's base style. */
(function(global){
'use strict';
const fields=Object.freeze(['fontFamily','fontSize','fontWeight','fontItalic','fontUnderline','textColor','fillColor','borderColor','shape']);
const levels=Object.freeze(['root','first','deeper']);
function levelForDepth(depth){return depth===0?'root':depth===1?'first':'deeper';}
function explicit(obj,key){
 if(!obj||!Object.prototype.hasOwnProperty.call(obj,key))return;
 const value=obj[key];
 if(value!==''&&value!=='auto'&&['string','number','boolean'].includes(typeof value))return value;
}
// Validity of individual values is checked at the document/catalog boundary
// by ZVisual.validateLevelStyles. Copy only sparse overrides, never display defaults.
function copyRules(rules){
 const copy={};
 for(const level of levels){
  const out={};
  for(const key of fields){
   const value=explicit(rules?.[level],key);
   if(value!==undefined)out[key]=value;
  }
  if(Object.keys(out).length)copy[level]=out;
 }
 return copy;
}
function resolveNodeStyle(map,node,depth,context={}){
 const rule=map.levelStyles?.[levelForDepth(depth)];
 const read=key=>explicit(node,key)??explicit(rule,key);
 const shape=read('shape')??explicit(map.appearance,'nodeShape')??'rounded';
 const branch=context.branchColor??context.branch??'#6489b9';
 return {
  fontFamily:read('fontFamily')??explicit(context,'inheritedFontFamily')??explicit(map.appearance,'fontFamily')??(depth<=1?'serif':'sans'),
  fontSize:read('fontSize')??(depth===0?22:depth===1?16:depth===2?15:14),
  fontWeight:read('fontWeight')??400,
  fontItalic:read('fontItalic')??false,
  fontUnderline:read('fontUnderline')??false,
  textColor:read('textColor')??'#333333',
  fillColor:read('fillColor')??(shape==='underline'||shape==='none'?'transparent':'#ffffff'),
  borderColor:read('borderColor')??(shape==='none'?'transparent':shape==='underline'?branch:depth===0?'#d0d0d0':'#e0e0e0'),
  shape
 };
}
const api={resolveNodeStyle,levelForDepth,copyRules,fields,levels};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
else global.QisiLevelStyles=api;
})(typeof globalThis!=='undefined'?globalThis:this);
