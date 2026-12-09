/* Local text styling: compact textRuns over UTF-16 offsets. No browser APIs required.
   Contract: see API.md in this directory. */
(function(global){
'use strict';
/* In Node the classic modules are loaded from source; in the browser they are
   already installed as globals by the time this module runs. */
const NODE=typeof module!=='undefined'&&module.exports;
const req=p=>require(p);
if(NODE&&typeof globalThis.ZInline==='undefined'){
 const dir=__dirname;
 globalThis.ZContent=req(dir+'/../../../src/content-core.js');
 globalThis.ZRelations=req(dir+'/../../../src/relations-core.js');
 globalThis.ZVisual=req(dir+'/../../../src/visual-core.js');
 globalThis.ZInline=req(dir+'/../../../src/inline-core.js');
 globalThis.ZCore=req(dir+'/../../../src/core.js');
 globalThis.ZGraphics=req(dir+'/../../../src/graphics.js');
 globalThis.ZPreviewCore=req(dir+'/../../../src/preview-core.js');
}
const OBJECT='\uFFFC';
const MAX_TEXT=320;
const STYLE_KEYS=['fontFamily','fontSize','fontWeight','fontItalic','fontUnderline','textColor'];
const HEX=/^#[0-9a-f]{6}$/i;
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const isHigh=c=>c>=0xd800&&c<=0xdbff;
const isLow=c=>c>=0xdc00&&c<=0xdfff;
const E=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

/* Pre-install engine references are captured once, so wrappers never recurse. */
let base=null;
function ensureBase(refs){
 if(base)return base;
 const g=typeof globalThis!=='undefined'?globalThis:global;
 const I=(refs&&refs.ZInline)||g.ZInline,V=(refs&&refs.ZVisual)||g.ZVisual,C=(refs&&refs.ZCore)||g.ZCore,G=(refs&&refs.ZGraphics)||g.ZGraphics;
 if(!I||!V)throw Error('QisiRichText needs ZInline and ZVisual.');
 base={I,V,C,G,fonts:V.FONTS,
  validate:I.validate,extras:I.extras,splice:I.splice,slice:I.slice,layout:I.layout,markup:I.markup,suffix:I.suffix,plainTitle:I.plainTitle,label:I.label,
  nodeMarkup:G&&G.nodeMarkup,svgDocument:G&&G.svgDocument};
 return base;
}

function fontStacks(){return ensureBase().fonts;}

/* ---------- style validation ---------- */
function checkColor(value){return typeof value==='string'&&(HEX.test(value)||value==='transparent');}
function checkStyleValue(key,value){
 if(key==='fontFamily'){if(value==='auto')return;if(typeof value==='string'&&own(fontStacks(),value))return;throw Error('Unsupported run font family.');}
 if(key==='fontSize'){if(Number.isInteger(value)&&value>=10&&value<=48)return;throw Error('Run font size must be an integer between 10 and 48.');}
 if(key==='fontWeight'){if(value===400||value===600)return;throw Error('Run font weight supports 400 or 600.');}
 if(key==='fontItalic'||key==='fontUnderline'){if(typeof value==='boolean')return;throw Error('Run style switches must be boolean.');}
 if(key==='textColor'){if(checkColor(value))return;throw Error('Run text color must be #RRGGBB or transparent.');}
 throw Error('Unsupported run style: '+key);
}
function checkStyle(style,options){
 const patch=!!(options&&options.patch);
 if(!style||typeof style!=='object'||Array.isArray(style))throw Error('Run style must be an object.');
 const keys=Object.keys(style);
 if(!keys.length)throw Error('Run style must not be empty.');
 for(const k of keys){
  if(!STYLE_KEYS.includes(k))throw Error('Unsupported run style: '+k);
  const v=style[k];
  if(v===null){if(!patch)throw Error('Persisted run styles do not accept null.');continue;}
  if(v===undefined)throw Error('Run style values must not be undefined.');
  checkStyleValue(k,v);
 }
 return style;
}
function sameStyle(a,b){const ka=Object.keys(a),kb=Object.keys(b);if(ka.length!==kb.length)return false;for(const k of ka)if(a[k]!==b[k])return false;return true;}
function copyStyle(s){return s?{...s}:null;}

/* ---------- run validation ---------- */
function splitsPair(title,offset){return offset>0&&offset<title.length&&isHigh(title.charCodeAt(offset-1))&&isLow(title.charCodeAt(offset));}
function holdsObject(title,start,end){for(let i=start;i<end;i++)if(title[i]===OBJECT)return true;return false;}
function mergeRuns(runs,title){
 const out=[];
 for(const r of runs){
  if(!r||r.end<=r.start)continue;
  const last=out[out.length-1];
  if(last&&last.end===r.start&&sameStyle(last.style,r.style))last.end=r.end;else out.push(r);
 }
 for(const r of out){
  if(!Number.isInteger(r.start)||!Number.isInteger(r.end)||r.start<0||r.end>title.length||r.end<=r.start)throw Error('Run range is invalid.');
  if(splitsPair(title,r.start)||splitsPair(title,r.end))throw Error('Run range must not split a surrogate pair.');
  if(holdsObject(title,r.start,r.end))throw Error('Image placeholders cannot carry run styles.');
 }
 return out;
}
function normalizeRuns(runs,title){
 if(runs===undefined)return undefined;
 if(!Array.isArray(runs))throw Error('textRuns must be an array.');
 if(!runs.length)return [];
 if(typeof title!=='string')throw Error('Node text is required to validate textRuns.');
 const checked=[];let prior=0;
 for(const run of runs){
  if(!run||typeof run!=='object'||Array.isArray(run))throw Error('Each run must be an object.');
  for(const k of Object.keys(run))if(!['start','end','style'].includes(k))throw Error('Unknown run field: '+k);
  if(!own(run,'start')||!own(run,'end')||!own(run,'style'))throw Error('A run needs start, end and style.');
  const start=run.start,end=run.end;
  if(!Number.isInteger(start)||!Number.isInteger(end))throw Error('Run offsets must be integers.');
  if(start<0||end>title.length||end<=start)throw Error('Run range is out of bounds or empty.');
  if(start<prior)throw Error('Runs must be ordered and must not overlap.');
  if(splitsPair(title,start)||splitsPair(title,end))throw Error('Run range must not split a surrogate pair.');
  if(holdsObject(title,start,end))throw Error('Image placeholders cannot carry run styles.');
  checkStyle(run.style);
  checked.push({start,end,style:{...run.style}});
  prior=end;
 }
 return mergeRuns(checked,title);
}
function unitStyles(model){
 const units=new Array(model.title.length).fill(null);
 for(const r of model.textRuns||[])for(let i=r.start;i<r.end;i++)units[i]={...r.style};
 return units;
}
function compactUnits(units,title){
 const runs=[];let i=0;
 while(i<units.length){
  const s=units[i];
  if(!s||!Object.keys(s).length){i++;continue;}
  let j=i+1;
  while(j<units.length&&units[j]&&sameStyle(units[j],s))j++;
  runs.push({start:i,end:j,style:{...s}});
  i=j;
 }
 for(const r of runs){
  if(splitsPair(title,r.start))r.start-=1;
  if(splitsPair(title,r.end))r.end+=1;
 }
 return mergeRuns(runs,title);
}
function runAt(model,offset){
 for(const r of model.textRuns||[])if(offset>=r.start&&offset<r.end)return r.style;
 return null;
}
function assemble(title,inlineImages,runs){
 const model={title};
 if(inlineImages&&inlineImages.length)model.inlineImages=inlineImages;
 if(runs&&runs.length)model.textRuns=runs;
 return model;
}
/* Operations that can change length must re-enter the existing inline validator so the
   document never holds text or image counts the engine would refuse to save. */
function finalize(title,inlineImages,runs){
 const checked=ensureBase().validate({title,inlineImages});
 const next=assemble(checked.title,checked.inlineImages,runs);
 if(next.textRuns)next.textRuns=normalizeRuns(next.textRuns,next.title);
 return next;
}

/* ---------- public inline model operations ---------- */
function normalize(node){
 const b=ensureBase();
 const inline=b.validate({title:node&&node.title,inlineImages:node&&node.inlineImages});
 const runs=normalizeRuns(node&&node.textRuns,inline.title);
 return assemble(inline.title,inline.inlineImages,runs);
}
function checkRange(title,start,end){
 if(!Number.isInteger(start)||!Number.isInteger(end))throw Error('Selection offsets must be integers.');
 if(start<0||end>title.length||end<start)throw Error('Selection is outside the node text.');
 if(splitsPair(title,start)||splitsPair(title,end))throw Error('Selection must not split a surrogate pair.');
}
function apply(node,start,end,stylePatch){
 const model=normalize(node);
 checkStyle(stylePatch,{patch:true});
 checkRange(model.title,start,end);
 if(start===end)return assemble(model.title,model.inlineImages,normalizeRuns(model.textRuns,model.title));
 const units=unitStyles(model);
 for(let i=start;i<end;i++){
  if(model.title[i]===OBJECT)continue;
  const current=units[i]?{...units[i]}:{};
  for(const k of Object.keys(stylePatch)){
   const v=stylePatch[k];
   if(v===null)delete current[k];else current[k]=v;
  }
  units[i]=Object.keys(current).length?current:null;
 }
 return assemble(model.title,model.inlineImages,compactUnits(units,model.title));
}
function splice(node,start,end,fragment,typingStyle){
 const model=normalize(node),part=normalize(fragment||{title:''});
 checkRange(model.title,start,end);
 /* Only an explicit typing style applies; inserted text never silently inherits an
    adjacent run, so delete-then-retype cannot change styling by accident. */
 const insertStyle=(typingStyle===undefined||typingStyle===null)?null:checkStyle(typingStyle,{patch:true});
 const baseUnits=unitStyles(model),partUnits=unitStyles(part);
 const units=new Array(model.title.length-(end-start)+part.title.length).fill(null);
 for(let i=0;i<start;i++)units[i]=baseUnits[i];
 for(let k=0;k<part.title.length;k++){
  if(part.title[k]===OBJECT)continue;
  const explicit=partUnits[k];
  units[start+k]=(explicit&&Object.keys(explicit).length)?explicit:(insertStyle?{...insertStyle}:null);
 }
 const shift=start+part.title.length;
 for(let i=end;i<model.title.length;i++)units[shift+(i-end)]=baseUnits[i];
 const delta=part.title.length-(end-start),images=[];
 for(const im of model.inlineImages||[]){if(im.at<start)images.push({...im});else if(im.at>=end)images.push({...im,at:im.at+delta});}
 for(const im of part.inlineImages||[])images.push({...im,at:im.at+start});
 const title=model.title.slice(0,start)+part.title+model.title.slice(end);
 return finalize(title,images,compactUnits(units,title));
}
function slice(node,start,end){
 const model=normalize(node);
 checkRange(model.title,start,end);
 const units=unitStyles(model).slice(start,end);
 const images=(model.inlineImages||[]).filter(im=>im.at>=start&&im.at<end).map(im=>({...im,at:im.at-start}));
 const title=model.title.slice(start,end);
 return assemble(title,images,compactUnits(units,title));
}
function suffix(node,text){
 const model=normalize(node),tail=String(text);
 if(!model.title.trim())return node;
 const keep=Math.max(0,MAX_TEXT-tail.length);
 const cut=slice(model,0,Math.min(model.title.length,keep));
 const next=splice(cut,cut.title.length,cut.title.length,{title:tail});
 node.title=next.title;
 if(next.inlineImages)node.inlineImages=next.inlineImages;else delete node.inlineImages;
 if(next.textRuns)node.textRuns=next.textRuns;else delete node.textRuns;
 return node;
}
function plainTitle(node,text){const out=ensureBase().plainTitle(node,text);delete node.textRuns;return out;}

/* ---------- effective styles ---------- */
/* Internal, measure-oriented shape used by layout: stack/size/weight/italic/underline/text. */
function measureStyle(run,defaults){
 const out={...defaults};
 if(!run)return out;
 if(run.fontFamily!==undefined&&run.fontFamily!=='auto')out.stack=fontStacks()[run.fontFamily];
 if(run.fontSize!==undefined)out.size=run.fontSize;
 if(run.fontWeight!==undefined)out.weight=run.fontWeight;
 if(run.fontItalic!==undefined)out.italic=run.fontItalic;
 if(run.fontUnderline!==undefined)out.underline=run.fontUnderline;
 if(run.textColor!==undefined)out.text=run.textColor;
 return out;
}
/* Public shape mirrors the data-model whitelist so callers never translate names. */
function styleAt(node,offset,defaults){
 const model=normalize(node),fallback=defaults||{};
 if(!Number.isInteger(offset)||offset<0||offset>model.title.length)throw Error('Offset is outside the node text.');
 const run=offset<model.title.length?runAt(model,offset):null;
 const out={...fallback};
 if(!run)return out;
 for(const k of STYLE_KEYS)if(run[k]!==undefined&&run[k]!=='auto')out[k]=run[k];
 return out;
}
function selectionStyle(node,start,end,defaults){
 const model=normalize(node),fallback=defaults||{};
 checkRange(model.title,start,end);
 if(start===end)return {style:{...fallback},mixed:[]};
 const first=styleAt(model,start,fallback),mixed=[];
 for(let i=start+1;i<end;i++){
  const next=styleAt(model,i,fallback);
  for(const k of STYLE_KEYS)if(!mixed.includes(k)&&first[k]!==next[k])mixed.push(k);
 }
 for(const k of mixed)delete first[k];
 return {style:first,mixed};
}
function runsWithDefaults(node,defaults){
 const model=normalize(node),fallback=defaults||{};
 return (model.textRuns||[]).map(r=>({start:r.start,end:r.end,style:styleAt(model,r.start,fallback)}));
}

/* ---------- layout and SVG ---------- */
function layout(node,options){
 const b=ensureBase(),model=normalize(node),opts=options||{};
 if(!model.textRuns||!model.textRuns.length)return b.layout(model,opts);
 const maxWidth=opts.maxWidth,minWidth=opts.minWidth,minHeight=opts.minHeight,size=opts.size,measure=opts.measure;
 if(typeof measure!=='function')throw Error('Rich layout requires a measure function.');
 const defaults={size,stack:opts.stack,weight:opts.weight,text:opts.text,italic:!!node.fontItalic,underline:!!node.fontUnderline};
 const byAt=new Map((model.inlineImages||[]).map(im=>[im.at,im]));
 const lines=[];let row={parts:[],w:0,h:size+6},at=0;
 const pushRow=()=>{lines.push(row);row={parts:[],w:0,h:size+6};};
 for(const ch of model.title){
  const im=byAt.get(at);
  if(ch==='\n'){pushRow();at+=ch.length;continue;}
  if(im){
   const width=Math.min(im.width,maxWidth),height=Math.min(480,width*im.naturalHeight/im.naturalWidth);
   if(row.parts.length&&row.w+width>maxWidth)pushRow();
   row.parts.push({kind:'image',id:im.id,src:im.src,alt:im.alt,w:width,h:height,x:row.w});
   row.w+=width;row.h=Math.max(row.h,height);at+=ch.length;continue;
  }
  const run=runAt(model,at),st=measureStyle(run,defaults);
  const width=measure(ch,st.size,st.stack,st.weight),height=st.size+6;
  if(row.parts.length&&row.w+width>maxWidth)pushRow();
  // Branch inheritance is resolved after measuring the tree. Only explicit
  // run colors belong here; markup supplies the final node color otherwise.
  row.parts.push({kind:'text',glyph:ch,w:width,h:height,x:row.w,size:st.size,stack:st.stack,weight:st.weight,italic:st.italic,underline:st.underline,color:run?.textColor});
  row.w+=width;row.h=Math.max(row.h,height);
  at+=ch.length;
 }
 pushRow();
 const w=Math.max(minWidth,...lines.map(l=>l.w+30));
 const bodyHeight=lines.reduce((h,l)=>h+l.h,0)+Math.max(0,lines.length-1)*6;
 const h=Math.max(minHeight,bodyHeight+20);
 let y=(h-bodyHeight)/2;
 for(const l of lines){l.y=y;l.x=(w-l.w)/2;y+=l.h+6;}
 return {w,h,size,lines,rich:true};
}
function markup(content,style,boxWidth){
 const shift=(boxWidth-content.w)/2;
 let html='<g class="node-inline-title" pointer-events="none">';
 for(const l of content.lines)for(const p of l.parts){
  const x=shift+l.x+p.x;
  if(p.kind==='image'){
   html+='<image class="node-inline-image" data-inline-id="'+E(p.id)+'" pointer-events="all" x="'+x+'" y="'+(l.y+(l.h-p.h)/2)+'" width="'+p.w+'" height="'+p.h+'" href="'+E(p.src)+'" preserveAspectRatio="xMidYMid meet"><title>'+E(p.alt)+'</title></image>';
   continue;
  }
  const size=p.size===undefined?content.size:p.size,stack=p.stack===undefined?style.stack:p.stack,weight=p.weight===undefined?style.weight:p.weight,color=p.color===undefined?style.text:p.color,fill=color==='transparent'?'none':color;
  html+='<text class="node-run" x="'+x+'" y="'+(l.y+(l.h-size)/2+size*.82)+'" font-family="'+E(stack)+'" font-size="'+size+'" font-weight="'+weight+'" font-style="'+(p.italic?'italic':'normal')+'" text-decoration="'+(p.underline?'underline':'none')+'" fill="'+E(fill)+'" xml:space="preserve">'+E(p.glyph)+'</text>';
 }
 return html+'</g>';
}
/* Node-level emphasis lives on the title group, where decoration propagates to every
   descendant and cannot be switched off per run. Rich titles carry their own per-run
   attributes, so the group-level pair is removed for exactly those nodes. */
function stripGroupEmphasis(html){
 return html.replace(/<g class="node-inline-title"([^>]*)>/,function(all,attrs){
  const cleaned=attrs.replace(/\s+font-style="[^"]*"/g,'').replace(/\s+text-decoration="[^"]*"/g,'');
  return cleaned===attrs?all:'<g class="node-inline-title"'+cleaned+'>';
 });
}
function isRich(model){return !!(model&&model.textRuns&&model.textRuns.length);}

/* ---------- install ---------- */
function install(refs){
 const b=ensureBase(refs),I=b.I,C=b.C,G=b.G;
 if(I.__qisiRichText)return false;
 I.validate=function(node){
  const inline=b.validate(node);
  const runs=normalizeRuns(node&&node.textRuns,inline.title);
  if(runs&&runs.length)inline.textRuns=runs;
  return inline;
 };
 I.extras=function(node,out){
  b.extras(node,out);
  const runs=normalizeRuns(node&&node.textRuns,node&&node.title);
  if(runs&&runs.length)out.textRuns=runs;else delete out.textRuns;
  return out;
 };
 I.splice=function(node,start,end,fragment,typingStyle){return splice(node,start,end,fragment,typingStyle);};
 I.slice=function(node,start,end){return slice(node,start,end);};
 I.suffix=function(node,text){return suffix(node,text);};
 I.plainTitle=function(node,text){const out=b.plainTitle(node,text);delete node.textRuns;return out;};
 I.layout=function(node,options){return layout(node,options);};
 I.markup=function(content,style,boxWidth){return content&&content.rich?markup(content,style,boxWidth):b.markup(content,style,boxWidth);};
 if(C){
  C.assignTitle=function(node,text){return I.plainTitle(node,text);};
  C.richText=api;
 }
 if(G){
  G.nodeMarkup=function(m,bx,o){
   const html=b.nodeMarkup(m,bx,o);
   return (m.nodes&&isRich(m.nodes[bx.id]))?stripGroupEmphasis(html):html;
  };
  G.svgDocument=function(m,l,show){
   let out=b.svgDocument(m,l,show);
   for(const bx of (l&&l.nodes)||[]){
    const node=m.nodes[bx.id];
    if(!isRich(node))continue;
    const decorated=b.nodeMarkup(m,bx,{controls:false});
    const stripped=stripGroupEmphasis(decorated);
    if(stripped!==decorated&&out.indexOf(decorated)>=0)out=out.replace(decorated,()=>stripped);
   }
   return out;
  };
 }
 I.__qisiRichText=true;
 return true;
}

const api={OBJECT,MAX_TEXT,STYLE_KEYS,normalize,normalizeRuns,apply,splice,slice,suffix,plainTitle,styleAt,selectionStyle,runsWithDefaults,layout,markup,install,checkStyle,measureStyle,isRich,stripGroupEmphasis};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
global.QisiRichText=api;
})(typeof globalThis!=='undefined'?globalThis:this);

