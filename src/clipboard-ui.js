/* Automatic paste uses data delivered by the browser paste event, never background clipboard access. */
(function(global){
'use strict';
function create(api){
 const C=global.ZCore,P=global.ZClipboard,$=id=>document.getElementById(id),{state,map,canvas,commit,toast,contentUI}=api;
 let lastCopyText=null,queue=Promise.resolve(),pending=0;
 const typing=e=>e.target?.isContentEditable||/INPUT|TEXTAREA|SELECT/.test(e.target?.tagName||'');
 const context=()=>({mapId:map().id,nodeId:state.sel,node:map().nodes[state.sel]});
 const selected=()=>state.selectionVisible!==false&&!state.relationId&&!state.linkFrom&&!!map().nodes[state.sel];
 const valid=t=>selected()&&map().id===t.mapId&&state.sel===t.nodeId&&map().nodes[t.nodeId]===t.node;
 const nearCanvas=e=>e.target===canvas||canvas.contains(e.target)||e.target===document.body||!!e.target?.closest?.('[data-outline]');
 function copiedText(clip){const rows=[];function visit(id,depth){const n=clip.nodes[id];if(!n)return;rows.push('  '.repeat(depth)+n.title);n.children.forEach(k=>visit(k,depth+1));}visit(clip.rootId||clip.root,0);return rows.join('\n');}
 document.addEventListener('copy',event=>{if(typing(event)||$('modal').open||!nearCanvas(event)||!selected()||!event.clipboardData)return;state.clipboard=C.copySubtree(map(),state.sel);lastCopyText=copiedText(state.clipboard);event.clipboardData.setData('text/plain',lastCopyText);event.clipboardData.setData('application/x-zhijian-copy','branch');event.preventDefault();},true);
 function notifyNoSelection(){toast('请先单击选中一个节点，再按 Ctrl V 粘贴。');}
 function insertTable(result,t){if(!valid(t)){notifyNoSelection();return;}let id=t.nodeId,child=false;
 const ok=commit(m=>{if(m.nodes[id].table){id=C.addNode(m,id,'表格');child=true;}const n=m.nodes[id];n.table=C.clone(result.table);if(result.note)n.note=[n.note,result.note].filter(Boolean).join('\n\n');},'粘贴表格');
 if(ok){api.select(id,{center:true});toast((child?'原表格已保留，新表格放入子节点。':'表格已直接插入节点。')+(result.notice?' '+result.notice+'。':'')+' Ctrl Z 可撤销。');}
 }
 function enqueue(t,work){if(pending>=8){toast('待处理的粘贴过多，请等待当前图片处理完成。',true);return;}pending++;state.pastePending=pending;
 queue=queue.then(async()=>{if(!valid(t)||$('modal').open){toast('目标节点已改变，这次内容未插入；请在需要的节点重新粘贴。');return;}await work();}).catch(error=>toast(error.message,true)).finally(()=>{pending--;state.pastePending=pending;});
 }
 function insertImages(files,t){enqueue(t,()=>contentUI.pasteImages(files,t));}
 function inlineFiles(urls){if(urls.length>4)throw Error('每节点最多 4 张图片，请分开粘贴。');return urls.map((src,i)=>{const info=global.ZContent.decodeDataURL(src),raw=src.slice(src.indexOf(',')+1),bytes=Uint8Array.from(atob(raw),c=>c.charCodeAt(0));return new File([bytes],'粘贴图片'+(i+1)+'.'+info.mime.split('/')[1],{type:info.mime});});}
 document.addEventListener('paste',event=>{
  if(event.defaultPrevented||typing(event)||!event.clipboardData)return;
  if($('modal').open){if(contentUI.editorOpen()){const files=P.images(event.clipboardData);if(files.length){event.preventDefault();contentUI.stageImages(files);}}return;}
  if(!nearCanvas(event))return;
  const dt=event.clipboardData,plain=dt.getData?.('text/plain')||'',branch=dt.getData?.('application/x-zhijian-copy');
  if(branch==='branch'&&lastCopyText===plain&&state.clipboard){event.preventDefault();if(!selected()){notifyNoSelection();return;}api.pasteBranch();return;}
  try{const result=P.recognize(dt,document);if(result.kind==='text')return;event.preventDefault();if(!selected()){notifyNoSelection();return;}const t=context();
   if(result.kind==='table'){if(pending)enqueue(t,()=>insertTable(result,t));else insertTable(result,t);}
   else if(result.kind==='images')insertImages(result.files,t);
   else if(result.kind==='embedded-images')insertImages(inlineFiles(result.urls),t);
   else toast(result.message,true);
  }catch(error){event.preventDefault();toast('未自动粘贴：'+error.message,true);}
 },true);
 function copySelection(){if(!selected()){notifyNoSelection();return;}state.clipboard=C.copySubtree(map(),state.sel);lastCopyText=null;canvas.focus({preventScroll:true});let written=false;try{written=document.execCommand('copy');}catch{}toast(written?'分支已复制，可在目标节点 Ctrl V 粘贴。':'分支已复制到工作台。浏览器未允许系统复制，可用节点右键“粘贴为子节点”。');}
 return {copySelection,get pending(){return pending;}};
}
 global.ZClipboardUI={create};
})(window);
