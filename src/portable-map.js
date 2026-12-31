/* Single-map JSON only. No handles, storage, navigation or network.
 * CommonJS uses the same pure validator registrations as the disk host.
 * In the page load this after the editor's model extensions. */
(function(global){
'use strict';
const common=typeof module!=='undefined'&&module.exports;
const {Core:C,Content:Q}=common?require('../local/model.cjs'):{Core:global.ZCore,Content:global.ZContent};
const shareNotice='文件包含本图的正文、备注、图片（含内联图片）、图注、表格及关系说明。图片按原样保留，可能含个人元信息。图注可能含原文件名，请核对后再分享。';
const own=(obj,key)=>Object.hasOwn(obj,key);
const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const encoder=new TextEncoder();
function stop(code,message){
 const err=Error(message+' 请保留原件。');
 err.code=code;
 throw err;
}
function unknown(){
 stop('QISI_UNSUPPORTED_EXTENSION','含未识别的字段或版本，无法确认分享范围或完整读回。请用支持该格式的版本处理。');
}
function invalid(){
 stop('QISI_PORTABLE_INVALID','单图内容、结构或附件无法完整读取，未生成副本。');
}
function checkBytes(text){
 if(text.length>C.LIMITS.file||encoder.encode(text).length>C.LIMITS.file)
  stop('QISI_PORTABLE_LIMIT','单图文件超过 24 MB。');
}
function checked(fn){
 try{return fn();}
 catch(err){
  if(err?.code==='QISI_UNSUPPORTED_EXTENSION')unknown();
  // Do not echo raw JSON, unknown keys, personal paths or decoder input.
  invalid();
 }
}

// Main-library normalization explicitly retains opaque map/node extensions;
// some nested validators instead discard extra keys. Neither behavior alone
// is a safe sharing boundary. Check the original, before unpack/validation.
const fields=names=>new Set(names.split(' '));
const point=fields('x y'),camera=fields('x y k');
const appearance=fields('background pattern patternColor lineStyle lineDash lineWidth lineOpacity lineColor nodeShape horizontalGap verticalGap fontFamily layoutMode pathMode');
const image=fields('id src alt width naturalWidth naturalHeight');
const inline=fields('id src alt width naturalWidth naturalHeight at');
const table=fields('markdown width fontSize theme');
const link=fields('id from to label start end c1 c2 style');
const anchor=fields('side t'),free=fields('mode x y');
const linkStyle=fields('kind color width dash opacity startArrow endArrow labelSize labelColor labelFontFamily labelFontWeight labelItalic labelUnderline');

function properties(obj,keys){
 if(!record(obj))invalid();
 for(const key of Object.keys(obj))if(!keys.has(key))unknown();
}
function list(value){
 if(value===undefined)return [];
 if(!Array.isArray(value))invalid();
 return value;
}
function inspect(map,pool){
 if(!record(map)||!record(map.nodes))invalid();
 if(C.extensionKeys(map,'map').length)unknown();
 if(map.layout!==undefined&&!['both','left','right'].includes(map.layout))unknown();
 if(map.view!==undefined)properties(map.view,camera);
 if(map.appearance!==undefined)properties(map.appearance,appearance);
 if(map.rootPositions!==undefined){
  if(!record(map.rootPositions))invalid();
  for(const p of Object.values(map.rootPositions))properties(p,point);
 }
 if(Object.keys(map.nodes).length>C.LIMITS.nodes)invalid();
 const assets=Object.create(null);
 let expandedBytes=0;
 for(const node of Object.values(map.nodes)){
  if(!record(node))invalid();
  if(C.extensionKeys(node,'node').length)unknown();
  // The local editor can display archived, oversized notes. A new file
  // must also pass in a clean editor without that library's exception.
  if(typeof node.note==='string'&&node.note.length>C.LIMITS.note)
   stop('QISI_PORTABLE_LIMIT','本图包含超过编辑上限的旧备注，不能截断后分享。');
  if(node.collapsed!==undefined&&typeof node.collapsed!=='boolean')invalid();
  if(node.side!==undefined&&!['left','right'].includes(node.side))unknown();
  if(node.color!==undefined&&(typeof node.color!=='string'||!/^#[a-f\d]{6}$/i.test(node.color)))invalid();
  if(node.fontSize!==undefined&&(!Number.isFinite(node.fontSize)||node.fontSize<10||node.fontSize>48))invalid();
  if(node.table!==undefined)properties(node.table,table);
  if(node.summaryOffset!==undefined)properties(node.summaryOffset,point);
  for(const id of list(node.summaryOf))if(typeof id!=='string'||!own(map.nodes,id))invalid();
  // Rich text runs and level rules already have strict field allowlists
  // in the installed validators. Images additionally need reference scoping.
  for(const key of ['images','inlineImages']){
   for(const item of list(node[key])){
    properties(item,key==='images'?image:inline);
    let src=item.src;
    if(typeof src!=='string')invalid();
    if(src.startsWith('@image:')){
     const id=src.slice(7);
     if(!/^img\d{1,5}$/.test(id)||!record(pool)||!own(pool,id))invalid();
     src=assets[id]=pool[id];
    }
    if(typeof src!=='string')invalid();
    expandedBytes+=src.length;
    if(expandedBytes>C.LIMITS.file)stop('QISI_PORTABLE_LIMIT','独立文件内的图片展开后超过 24 MB。');
   }
  }
 }
 for(const relation of list(map.relations)){
  properties(relation,link);
  if(relation.style!==undefined)properties(relation.style,linkStyle);
  for(const key of ['start','end']){
   const value=relation[key];
   if(value!==undefined)properties(value,value?.mode==='free'?free:anchor);
  }
  for(const key of ['c1','c2'])if(relation[key]!==undefined)properties(relation[key],point);
 }
 return assets;
}

// Core checks type, dimensions and size. Verify container boundaries only;
// keep embedded profiles and metadata byte-for-byte without interpreting them.
function imageLimit(){
 stop('QISI_PORTABLE_IMAGE','图片文件不完整或结尾有异常数据，已停止分享。请检查图片后重新插入。');
}
function checkImage(src){
 const {mime}=Q.decodeDataURL(src);
 const data=atob(src.slice(src.indexOf(',')+1));
 const byte=i=>data.charCodeAt(i);
 const u16=i=>byte(i)*256+byte(i+1);
 if(mime==='image/webp'){
  const length=byte(4)+byte(5)*256+byte(6)*65536+byte(7)*16777216;
  if(length+8!==data.length)imageLimit();
  return;
 }
 if(mime==='image/png'){
  let pixels=false;
  for(let i=8;i+12<=data.length;){
   const length=u16(i)*65536+u16(i+2),type=data.slice(i+4,i+8);
   if(length>data.length-i-12)imageLimit();
   if(type==='IDAT'&&length)pixels=true;
   i+=length+12;
   if(type==='IEND'){
    if(!pixels||length||i!==data.length)imageLimit();
    return;
   }
  }
 }else if(mime==='image/jpeg'){
  // Skip arbitrary length-prefixed segments (including multi-part ICC)
  // and stuffed bytes in scan data to find the actual end marker.
  let scan=false,i=2;
  while(i<data.length){
   if(scan)i=data.indexOf('\xff',i);
   if(i<0||byte(i++)!==255)imageLimit();
   while(byte(i)===255)i++;
   const marker=byte(i++);
   if(scan&&(marker===0||(marker>=208&&marker<=215)))continue;
   if(marker===217){
    if(!scan||i!==data.length)imageLimit();
    return;
   }
   const length=u16(i);
   if(i+2>data.length||length<2||length>data.length-i)imageLimit();
   i+=length;
   scan=marker===218;
  }
 }
 imageLimit();
}

function validate(raw,pool){
 const assets=inspect(raw,pool);
 const map=checked(()=>{
  const expanded=Object.keys(assets).length?Q.unpack({maps:[raw],imageAssets:assets}).maps[0]:raw;
  return C.validateMap(expanded);
 });
 try{Q.budget({maps:[map]});}
 catch{stop('QISI_PORTABLE_LIMIT','图片数量或总大小超过上限，请先拆分副本。');}
 return map;
}
function encode(map){
 const seen=new Set();
 for(const n of Object.values(map.nodes)){
  for(const {src} of [...(n.images||[]),...(n.inlineImages||[])]){
   if(!seen.has(src))checkImage(src);
   seen.add(src);
  }
 }
 // Window state and source edit time are not part of a shared document.
 // Images are already expanded; never attach an entire library asset pool.
 const {view,updatedAt,...body}=map;
 const text=JSON.stringify(C.fileMap(body));
 checkBytes(text);
 return text;
}
function serialize(map){
 return encode(validate(map));
}
// Accept an expanded editor library or a parsed, packed library. No fallback
// to activeId: selection and identity must be explicit even after tab changes.
function fromLibrary(library,mapId){
 if(library?.format!=='zhijian'||library.version!==1||!Array.isArray(library.maps))unknown();
 if(typeof mapId!=='string'||!mapId)invalid();
 const selected=library.maps.filter(m=>m?.id===mapId);
 if(selected.length!==1)stop('QISI_PORTABLE_SELECTION','指定的导图不存在或标识重复，未导出其他图。');
 const map=validate(selected[0],library.imageAssets);
 // Check the producer's minimum reader without traversing other maps, notes,
 // templates, snapshots or their unselected resources.
 if(library.minEditor!==undefined)checked(()=>C.validateLibrary({format:'zhijian',version:1,
  libraryId:library.libraryId,minEditor:library.minEditor,maps:[map]}));
 return encode(map);
}
// The single-file reader never treats a library or a content template as a map.
function parse(source){
 let text=source;
 if(source instanceof Uint8Array){
  if(source.byteLength>C.LIMITS.file)stop('QISI_PORTABLE_LIMIT','单图文件超过 24 MB。');
  text=checked(()=>new TextDecoder('utf-8',{fatal:true}).decode(source));
 }
 if(typeof text!=='string')invalid();
 checkBytes(text);
 const file=checked(()=>JSON.parse(text.replace(/^\uFEFF/,'')));
 if(!record(file))invalid();
 if(file.format!==undefined&&file.format!=='qisi-map')unknown();
 const raw=checked(()=>C.unwrapMap(file));
 const map=validate(raw);
 // Same boundary as local/library.mjs: explicit off and level-aware maps
 // require v2, and legacy maps stay plain. Never downgrade a new file.
 if(C.needsLevelFormat(map)!==(raw!==file))unknown();
 return map;
}
function importCopy(library,source){
 const map=parse(source);
 if(library?.format!=='zhijian'||library.version!==1||!Array.isArray(library.maps))invalid();
 if(library.maps.length>=C.LIMITS.maps)stop('QISI_PORTABLE_LIMIT','图库已满，仍可单独打开这张图。');
 // Only the map ID is global. Keep all graph references and the root's
 // original text, including its final UTF-16 units, rich runs and objects.
 map.id=C.uid('map');
 map.view={x:0,y:0,k:1};
 map.updatedAt=new Date().toISOString();
 checked(()=>{
  const base=Q.unpack(library);
  const next={...base,maps:[...base.maps,map]};
  C.validateLibrary(next);
  C.serializeLibrary(next);
 });
 return map; // Detached candidate; the caller owns preview and acceptance.
}

const api=Object.freeze({serialize,fromLibrary,parse,importCopy,shareNotice});
if(common)module.exports=api;else global.ZPortableMap=api;
})(typeof globalThis!=='undefined'?globalThis:this);
