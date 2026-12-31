/* Node-local rich editing: validated bitmaps, plain text and styled runs.
   Replaces the classic inline editor while preserving every existing behaviour:
   image picking and resizing, paste of validated payloads, async target guards,
   composition handling, in-editor undo/redo and preview-driven sizing.
   Text-run maths is delegated to QisiRichText (text-model workspace, API.md). */
(function(global){
'use strict';
function create(api){
 const I=global.ZInline,C=global.ZCore,Q=global.ZContent,P=global.ZClipboard,R=global.QisiRichText;
 const el=document.getElementById('inline-editor'),handle=document.getElementById('inline-image-resizer'),area=document.getElementById('canvas-area');
 let active=false,epoch=0,revision=0,composing=false,pending=false,assets=new Map(),last={title:''},beforeRange={start:0,end:0},undos=[],redos=[],pickedId=null,resizeJob=null,inputStyle=null;
 const copy=I.clone,clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
 function sameStyle(a,b){
  for(const key of Object.keys(a))if(a[key]!==b[key])return false;
  for(const key of Object.keys(b))if(a[key]!==b[key])return false;
  return true;
 }
 function pairSplit(title,at){
  if(at<=0||at>=title.length)return false;
  const before=title.charCodeAt(at-1),after=title.charCodeAt(at);
  return before>=0xd800&&before<=0xdbff&&after>=0xdc00&&after<=0xdfff;
 }
 function model(node){
  const source=node||{};
  const safe=I.validate({title:source.title,inlineImages:source.inlineImages});
  const out={title:safe.title};
  if(safe.inlineImages&&safe.inlineImages.length)out.inlineImages=safe.inlineImages;
  if(R&&Array.isArray(source.textRuns)&&source.textRuns.length){
   const runs=R.normalizeRuns(source.textRuns,safe.title);
   if(runs&&runs.length)out.textRuns=runs;
  }
  return out;
 }
 function length(n){if(n.nodeType===3)return n.data.length;if(n.nodeType!==1)return 0;if(n.tagName==='IMG'||n.tagName==='BR')return 1;return [...n.childNodes].reduce((s,c)=>s+length(c),0);}
 function offset(n,at){if(n!==el&&!el.contains(n))return null;let total=n.nodeType===3?at:[...n.childNodes].slice(0,at).reduce((s,c)=>s+length(c),0);while(n!==el){for(let p=n.previousSibling;p;p=p.previousSibling)total+=length(p);n=n.parentNode;if(!n)return null;}return total;}
 function domSelection(){const s=global.getSelection();if(!s.rangeCount)return {start:last.title.length,end:last.title.length};const r=s.getRangeAt(0),start=offset(r.startContainer,r.startOffset),end=offset(r.endContainer,r.endOffset);return start===null||end===null?{start:last.title.length,end:last.title.length}:{start,end};}
 function picked(){return pickedId?assets.get(pickedId):null;}
 function selection(){const im=picked();return im?{start:im.at,end:im.at+1}:domSelection();}
 function point(at){const walk=document.createTreeWalker(el,NodeFilter.SHOW_TEXT|NodeFilter.SHOW_ELEMENT);let n,total=0;while(n=walk.nextNode()){if(n.nodeType===3){if(at<=total+n.data.length)return[n,Math.max(0,at-total)];total+=n.data.length;}else if(n.tagName==='IMG'||n.tagName==='BR'){const index=[...n.parentNode.childNodes].indexOf(n);if(at<=total)return[n.parentNode,index];total++;if(at<=total)return[n.parentNode,index+1];}}return[el,el.childNodes.length];}
 function setDomSelection(start,end=start){const r=document.createRange(),a=point(start),b=point(end);r.setStart(...a);r.setEnd(...b);const s=global.getSelection();s.removeAllRanges();s.addRange(r);}
 function clearPicked(){if(!pickedId)return;el.querySelectorAll('img.inline-picked').forEach(x=>x.classList.remove('inline-picked'));pickedId=null;handle.hidden=true;}
 function positionHandle(){const img=pickedId&&el.querySelector('img[data-inline-id="'+CSS.escape(pickedId)+'"]');if(!active||!img){handle.hidden=true;return;}const ir=img.getBoundingClientRect(),ar=area.getBoundingClientRect();handle.hidden=false;handle.style.left=(ir.right-ar.left-6)+'px';handle.style.top=(ir.bottom-ar.top-6)+'px';}
 function pickImage(id){const im=assets.get(id),img=el.querySelector('img[data-inline-id="'+CSS.escape(id)+'"]');if(!im||!img)return;clearPicked();pickedId=id;img.classList.add('inline-picked');setDomSelection(im.at+1);beforeRange={start:im.at,end:im.at+1};requestAnimationFrame(positionHandle);}
 function setSelection(start,end=start){const im=assets.get((last.inlineImages||[]).find(x=>x.at===start)?.id);if(end===start+1&&last.title[start]===I.OBJECT&&im){pickImage(im.id);return;}clearPicked();setDomSelection(start,end);beforeRange={start,end};}
 /* ---------- DOM -> model ---------- */
 function runStyleOf(node){
  if(node.nodeType!==1||!node.dataset||node.dataset.qisiRun===undefined)return null;
  try{const style=JSON.parse(node.dataset.qisiRun);return R?R.checkStyle(style):style;}catch{return null;}
 }
 /* Per-character effective style, so nested or partially styled spans can never
    produce overlapping ranges. */
 function compact(units,title){
  const draft=[];
  let at=0;
  while(at<units.length){
   const style=units[at];
   if(!style||!Object.keys(style).length){at++;continue;}
   let to=at+1;
   while(to<units.length&&units[to]&&sameStyle(units[to],style))to++;
   draft.push({start:at,end:to,style});
   at=to;
  }
  for(const run of draft){
   if(pairSplit(title,run.start))run.start-=1;
   if(pairSplit(title,run.end))run.end+=1;
  }
  const fixed=new Array(title.length).fill(null);
  for(const run of draft){
   const from=Math.max(0,run.start),to=Math.min(title.length,run.end);
   if(title.slice(from,to).includes(I.OBJECT))continue;
   for(let k=from;k<to;k++)fixed[k]=run.style;
  }
  const out=[];
  at=0;
  while(at<fixed.length){
   const style=fixed[at];
   if(!style){at++;continue;}
   let to=at+1;
   while(to<fixed.length&&fixed[to]&&sameStyle(fixed[to],style))to++;
   out.push({start:at,end:to,style});
   at=to;
  }
  return out;
 }
 function read(){
  if(el.childNodes.length===1&&el.firstChild.nodeName==='BR')return model({title:''});
  if(!el.querySelector('img')){const brs=el.querySelectorAll('br').length;let emptyText=true;const w=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);let t;while(t=w.nextNode())if(t.data){emptyText=false;break;}if(emptyText&&brs<=1)return model({title:''});}
  let title='',inlineImages=[];
  const units=[],stack=[];
  function effective(){const out={};for(const frame of stack)Object.assign(out,frame);return Object.keys(out).length?out:null;}
  function walk(n){
   if(n.nodeType===3){for(let i=0;i<n.data.length;i++){units.push(effective());title+=n.data[i];}return;}
   if(n.nodeType!==1)return;
   if(n.tagName==='IMG'){const im=assets.get(n.dataset.inlineId);if(im){inlineImages.push({...im,at:title.length});title+=I.OBJECT;units.push(null);}return;}
   if(n.tagName==='BR'){title+='\n';units.push(null);return;}
   const style=runStyleOf(n);
   if(style)stack.push(style);
   for(const child of n.childNodes)walk(child);
   if(style)stack.pop();
  }
  for(const n of el.childNodes)walk(n);
  const safe=I.validate({title,inlineImages});
  const out={title:safe.title};
  if(safe.inlineImages&&safe.inlineImages.length)out.inlineImages=safe.inlineImages;
  if(R){
   const runs=R.normalizeRuns(compact(units,safe.title),safe.title);
   if(runs&&runs.length)out.textRuns=runs;
  }
  return out;
 }
 /* ---------- model -> DOM ---------- */
 /* Every text chunk carries its own resolved style, including the node defaults.
    The container never applies italic or underline: text-decoration propagates to
    descendants and cannot be cancelled by a child, so a partial "remove
    underline" would be invisible if the container owned the decoration. */
 function resolved(style,base){
  const out={
   size:style.fontSize!==undefined?style.fontSize:base.size,
   stack:style.fontFamily!==undefined&&style.fontFamily!=='auto'&&global.ZVisual.FONTS[style.fontFamily]?global.ZVisual.FONTS[style.fontFamily]:base.stack,
   weight:style.fontWeight!==undefined?style.fontWeight:base.weight,
   italic:style.fontItalic!==undefined?style.fontItalic:base.italic,
   underline:style.fontUnderline!==undefined?style.fontUnderline:base.underline,
   text:style.textColor!==undefined?style.textColor:base.text};
  return out;
 }
 function cssOf(style,base){
  const r=resolved(style,base);
  let css='font-weight:'+r.weight+';font-style:'+(r.italic?'italic':'normal')+';text-decoration:'+(r.underline?'underline':'none')+';';
  if(r.stack)css+='font-family:'+r.stack+';';
  if(r.size)css+='font-size:'+r.size+'px;';
  if(r.text)css+='color:'+r.text+';';
  return css;
 }
 function runAt(runs,at){for(const run of runs)if(run.start<=at&&at<run.end)return run;return null;}
 function render(m,range,base){
  clearPicked();
  assets=new Map((m.inlineImages||[]).map(im=>[im.id,{...im}]));
  const byAt=new Map((m.inlineImages||[]).map(im=>[im.at,im])),runs=m.textRuns||[];
  el.replaceChildren();
  let buffer='',span=null,spanRun=null;
  const flush=()=>{if(!buffer)return;span.append(document.createTextNode(buffer));buffer='';};
  const close=()=>{if(span){el.append(span);span=null;spanRun=null;}};
  const open=run=>{
   span=document.createElement('span');
   span.className=run?'qisi-run':'qisi-run qisi-run-base';
   if(run)span.dataset.qisiRun=JSON.stringify(run.style);
   span.style.cssText=cssOf(run?run.style:{},base);
   spanRun=run;
  };
  for(let at=0;at<m.title.length;at++){
   const im=byAt.get(at);
   if(im){
    flush();close();
    const img=document.createElement('img');
    img.src=im.src;img.alt=im.alt;img.dataset.inlineId=im.id;img.contentEditable='false';img.draggable=false;
    img.style.width=im.width+'px';img.style.maxHeight='480px';
    el.append(img);
    continue;
   }
   const run=runAt(runs,at);
   if(!span||run!==spanRun){flush();close();open(run);}
   buffer+=m.title[at];
  }
  flush();close();
  if(!el.childNodes.length)el.append(document.createTextNode(''));
  last=copy(m);
  if(range)setSelection(range.start,range.end);
  resize();
 }
 function baseStyleOf(){
  const id=api.state.editing?api.state.editing.id:null;
  const document_=global.Zhijian&&global.Zhijian.getDocument?global.Zhijian.getDocument():null;
  const m=document_?(document_.maps||[]).find(x=>x.id===document_.activeId):null;
  const node=id&&m&&m.nodes[id]?m.nodes[id]:null;
  if(m?.levelStyles && node){
   const s=global.ZVisual.style(m,node,global.ZCore.depthOf(m,node.id),api.state.layout?.byId?.[id]?.color);
   return {size:s.size,stack:s.stack,weight:s.weight,italic:s.italic,underline:s.underline,text:s.text};
  }
  /* The editor keeps its own UI metrics: only node-level emphasis is inherited. */
  return {size:null,stack:null,weight:node&&node.fontWeight?node.fontWeight:400,italic:!!(node&&node.fontItalic),underline:!!(node&&node.fontUnderline),text:null};
 }
 function resize(){
 if(!active||el.hidden)return;
 const current=read(),info=api.preview?.(current),r=api.canvas.getBoundingClientRect();
 if(info){const b=info.box,v=info.view;el.style.width=b.w+'px';el.style.fontSize=b.size+'px';el.style.transform='scale('+v.k+')';el.style.left=Math.max(8,Math.min(r.width-b.w*v.k-8,v.x+b.x*v.k))+'px';el.style.top=Math.max(8,Math.min(r.height-48,v.y+b.y*v.k))+'px';}
 el.style.height='auto';el.style.height=Math.min(480,Math.max(40,el.scrollHeight+2))+'px';positionHandle();
}
 function growEditorFor(width){/* The current draft layout determines both growth and shrinkage. */}
 function remember(m,range){undos.push({model:copy(m),range:{...range},input:inputStyle?{...inputStyle}:null});if(undos.length>80)undos.shift();redos=[];}
 function accept(){if(!active||composing||resizeJob)return;try{const next=read();if(JSON.stringify(next)!==JSON.stringify(last)){remember(last,beforeRange);last=copy(next);assets=new Map((next.inlineImages||[]).map(im=>[im.id,{...im}]));revision++;}beforeRange=selection();resize();}catch(error){render(last,beforeRange,baseStyleOf());api.toast(error.message,true);}}
 function replace(fragment,range=selection(),typing){
 try{const base=read(),part=model(fragment);const next=R?R.splice(base,range.start,range.end,part,typing===undefined?inputStyle:typing):I.splice(base,range.start,range.end,part);remember(base,range);revision++;render(next,{start:range.start+part.title.length,end:range.start+part.title.length},baseStyleOf());return true;}catch(error){api.toast(error.message,true);return false;}
}
 function applyRange(start,end,patch){
  if(!active||!R||composing||resizeJob)return false;
  try{
   const base=read(),next=R.apply(base,start,end,patch);
   if(JSON.stringify(next)===JSON.stringify(base))return true;
   remember(base,{start,end});
   revision++;
   render(next,{start,end},baseStyleOf());
   return true;
  }catch(error){api.toast(error.message,true);return false;}
 }
 function undo(redo=false){const source=redo?redos:undos,target=redo?undos:redos;if(!source.length)return;const next=source.pop();target.push({model:copy(read()),range:selection(),input:inputStyle?{...inputStyle}:null});revision++;inputStyle=next.input?{...next.input}:null;render(next.model,next.range,baseStyleOf());}
 function open(n){active=true;epoch++;revision=0;composing=false;pending=false;resizeJob=null;undos=[];redos=[];inputStyle=null;el.removeAttribute('aria-busy');el.hidden=false;const base=baseStyleOf();render(model(n),null,base);el.focus({preventScroll:true});setSelection(0,n.title.length);}
 function close(){const m=read();active=false;epoch++;pending=false;resizeJob=null;inputStyle=null;api.state.inlineBusy=false;el.removeAttribute('aria-busy');clearPicked();el.hidden=true;api.clearPreview?.();return m;}
 function sameRange(a,b){return a.start===b.start&&a.end===b.end;}
 async function pasteImages(files){if(pending){api.toast('图片正在处理，文字与选区仍会保留。');return;}const targetEpoch=epoch,targetRevision=revision,range=selection();pending=true;api.state.inlineBusy=true;el.setAttribute('aria-busy','true');try{const images=[];for(const f of files)images.push(await api.prepare(f));if(!active||epoch!==targetEpoch||revision!==targetRevision||!sameRange(range,selection())){api.toast('编辑位置已改变，未替换原内容。');return;}replace(I.prepared(images,C.uid),range);}catch(error){api.toast(error.message,true);}finally{if(epoch===targetEpoch){pending=false;api.state.inlineBusy=false;el.removeAttribute('aria-busy');}}}
 function dataFiles(urls){return urls.map((src,i)=>{const info=Q.decodeDataURL(src),bytes=Uint8Array.from(atob(src.slice(src.indexOf(',')+1)),c=>c.charCodeAt(0));return new File([bytes],'内联图片'+i,{type:info.mime});});}
 el.addEventListener('paste',event=>{
  if(!active||!event.clipboardData)return;event.preventDefault();event.stopPropagation();const dt=event.clipboardData;
  try{const custom=dt.getData('application/x-zhijian-inline');if(custom){const part=model(JSON.parse(custom));for(const im of part.inlineImages||[])im.id=C.uid('inline');replace(part);return;}const files=P.images(dt);if(files.length){pasteImages(files);return;}const recognized=P.recognize(dt,document);if(recognized.kind==='embedded-images'){pasteImages(dataFiles(recognized.urls));return;}if(recognized.kind==='unsupported-image'){api.toast(recognized.message,true);return;}const text=dt.getData('text/plain');if(!text)return;replace({title:text.replaceAll(I.OBJECT,'').replace(/\r\n?/g,'\n')});}catch(error){api.toast('未粘贴：'+error.message,true);}
 });
 function copyEvent(event,cut){
  if(!active||!event.clipboardData)return;
  const range=selection();
  if(range.start===range.end)return;
  const part=R?R.slice(read(),range.start,range.end):I.slice(read(),range.start,range.end);
  event.preventDefault();event.stopPropagation();
  event.clipboardData.setData('application/x-zhijian-inline',JSON.stringify(part));
  event.clipboardData.setData('text/plain',I.label(part,''));
  const byAt=new Map((part.inlineImages||[]).map(im=>[im.at,im]));
  const styleAt=at=>{for(const run of part.textRuns||[])if(run.start<=at&&at<run.end)return run.style;return null;};
  let html='',open=null;
  for(let at=0;at<part.title.length;at++){
   const im=byAt.get(at);
   if(im){if(open){html+='</span>';open=null;}html+='<img src="'+C.esc(im.src)+'" alt="'+C.esc(im.alt)+'" width="'+im.width+'">';continue;}
   const style=styleAt(at);
   if(style!==open){if(open){html+='</span>';open=null;}if(style){html+='<span data-qisi-run="'+C.esc(JSON.stringify(style))+'">';open=style;}}
   html+=C.esc(part.title[at]);
  }
  if(open)html+='</span>';
  event.clipboardData.setData('text/html',html);
  if(cut)replace({title:''},range);
 }
 el.addEventListener('copy',e=>copyEvent(e,false));el.addEventListener('cut',e=>copyEvent(e,true));
 el.addEventListener('beforeinput',event=>{if(!active)return;beforeRange=selection();
  if(pickedId&&event.inputType?.startsWith('delete')){event.preventDefault();replace({title:''},selection());return;}
  if(pickedId&&event.inputType?.startsWith('insert')&&event.data!=null&&!event.inputType.includes('Paste')){event.preventDefault();replace({title:event.data},selection());return;}
  /* A pending input style must reach natively typed text: the browser would drop it into the neighbouring span, so take the insert over and splice it styled. */
  if(inputStyle&&(event.inputType==='insertText'||event.inputType==='insertReplacementText')&&typeof event.data==='string'&&event.data){event.preventDefault();replace({title:event.data},selection());return;}
  if(composing||event.isComposing)return;if(event.inputType==='historyUndo'||event.inputType==='historyRedo'){event.preventDefault();if(event.inputType==='historyUndo'&&revision===0&&!undos.length&&!redos.length&&api.state.editing?.creationUndo){api.finish(true);api.undoCreation();return;}undo(event.inputType==='historyRedo');return;}if(event.inputType==='insertParagraph'||event.inputType==='insertLineBreak'){event.preventDefault();replace({title:'\n'});return;}if(event.inputType==='deleteContentBackward'||event.inputType==='deleteContentForward'){const range=selection(),back=event.inputType==='deleteContentBackward',at=back?range.start-1:range.start;if(range.start===range.end&&last.title[at]===I.OBJECT){event.preventDefault();replace({title:''},{start:at,end:at+1});}}});
 el.addEventListener('input',accept);el.addEventListener('compositionstart',()=>{composing=true;beforeRange=selection();});el.addEventListener('compositionend',()=>{composing=false;accept();});
 el.addEventListener('keydown',e=>{if(e.isComposing||composing||e.keyCode===229)return;const mod=e.ctrlKey||e.metaKey,k=e.key.toLowerCase();if(resizeJob&&e.key==='Escape'){e.preventDefault();e.stopPropagation();finishResize(true);return;}if(mod&&(k==='z'||k==='y')){e.preventDefault();e.stopPropagation();if(k==='z'&&!e.shiftKey&&revision===0&&!undos.length&&!redos.length&&api.state.editing?.creationUndo){api.finish(true);api.undoCreation();return;}undo(k==='y'||e.shiftKey);return;}if(pickedId&&['Backspace','Delete'].includes(e.key)){e.preventDefault();replace({title:''},selection());return;}if((e.key==='Enter'||(e.key==='Tab'&&!e.ctrlKey&&!e.metaKey&&!e.altKey))&&!e.shiftKey){e.preventDefault();e.stopPropagation();api.finish();api.canvas.focus({preventScroll:true});}else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();api.finish(true);api.canvas.focus();}});
 el.addEventListener('blur',()=>{if(active&&!resizeJob)api.finish();});
 // Native dragging of an existing text selection conflicts with selecting a
 // smaller range after open() selects the title. Text dropping is unsupported;
 // a plain mouse drag therefore starts a fresh selection at the pressed caret.
 el.addEventListener('mousedown',e=>{
  if(!active||composing||e.button!==0||e.shiftKey||e.detail>1||e.target.closest('img'))return;
  const selected=global.getSelection();if(!selected?.rangeCount||selected.isCollapsed)return;
  let point=null;
  if(document.caretRangeFromPoint){const r=document.caretRangeFromPoint(e.clientX,e.clientY);if(r)point={node:r.startContainer,at:r.startOffset};}
  else if(document.caretPositionFromPoint){const p=document.caretPositionFromPoint(e.clientX,e.clientY);if(p)point={node:p.offsetNode,at:p.offset};}
  if(point){const at=offset(point.node,point.at);if(at!==null)setSelection(at);}
 });
 el.addEventListener('dragstart',e=>{if(active)e.preventDefault();});
 el.addEventListener('click',e=>{const img=e.target.closest('img[data-inline-id]');if(img){e.preventDefault();e.stopPropagation();el.focus({preventScroll:true});pickImage(img.dataset.inlineId);}else clearPicked();});
 document.addEventListener('selectionchange',()=>{if(!active||composing||resizeJob||!pickedId)return;try{const im=picked(),r=domSelection();if(!im||r.start!==r.end||r.start!==im.at+1)clearPicked();}catch{clearPicked();}});
 el.addEventListener('scroll',positionHandle,{passive:true});
 global.addEventListener('resize',positionHandle);
 el.addEventListener('drop',e=>{if(active){e.preventDefault();api.toast('节点编辑时请用 Ctrl V 插入图片。');}});
 handle.addEventListener('pointerdown',e=>{if(e.button!==0||!pickedId)return;e.preventDefault();e.stopPropagation();const im=picked();if(!im)return;resizeJob={pointer:e.pointerId,startX:e.clientX,startWidth:im.width,scale:el.getBoundingClientRect().width/el.offsetWidth,before:read(),range:{start:im.at,end:im.at+1}};handle.setPointerCapture(e.pointerId);});
 handle.addEventListener('pointermove',e=>{if(!resizeJob||resizeJob.pointer!==e.pointerId)return;const im=picked();if(!im)return;const width=clamp(Math.round(resizeJob.startWidth+(e.clientX-resizeJob.startX)/resizeJob.scale),12,800);im.width=width;const img=el.querySelector('img[data-inline-id="'+CSS.escape(im.id)+'"]');if(img)img.style.width=width+'px';growEditorFor(width);resize();});
 function finishResize(cancel=false){if(!resizeJob)return;const job=resizeJob;resizeJob=null;try{if(handle.hasPointerCapture(job.pointer))handle.releasePointerCapture(job.pointer);}catch{}if(cancel){render(job.before,job.range,baseStyleOf());return;}const after=read();if(JSON.stringify(after)!==JSON.stringify(job.before)){remember(job.before,job.range);last=copy(after);revision++;}const im=(after.inlineImages||[]).find(x=>x.id===pickedId);if(im)pickImage(im.id);resize();}
 handle.addEventListener('pointerup',e=>{if(resizeJob?.pointer===e.pointerId)finishResize(false);});handle.addEventListener('pointercancel',e=>{if(resizeJob?.pointer===e.pointerId)finishResize(true);});global.addEventListener('blur',()=>finishResize(true));
 return {open,close,read,selection,setSelection,resize,isOpen:()=>active,pasteImages,applyRange,setInputStyle:value=>{inputStyle=value&&Object.keys(value).length?{...value}:null;},inputStyle:()=>inputStyle?{...inputStyle}:null};
}
global.ZInlineEditor={create};
})(window);
