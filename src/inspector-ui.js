/* Docked, selection-driven editing. UI preferences and unfinished drafts are not document content. */
(function(global){
'use strict';
function create(api){
 const C=global.ZCore,Q=global.ZContent,V=global.ZVisual,S=global.ZSelectionCore,$=id=>document.getElementById(id),E=C.esc,{state,map,commit,canvas,toast,appearanceUI,relationUI,contentUI}=api;
 const dock=$('inspector-dock'),slot=$('inspector-slot'),content=$('inspector-content-pane'),prefKey=api.storageKey+':inspector';
 let noteView='edit',referenceId=null,collapsed=innerWidth<820,width=320,manual=false,nodeTab='properties',mode='diagram',key='',locked=false,tableTimer=null,tableBinding=null,mediaBusy=false,serial=0;const drafts=new Map(),folds={},boundDetails=new WeakSet();
 // RC4 seeded 320 even when the handle was never touched. Retain the stored
 // number and mark explicit adjustments from now on, including exactly 320.
 let originalWidth=width;
 try{
  const p=JSON.parse(localStorage.getItem(prefKey)||'{}');
  if(p.folds&&typeof p.folds==='object')for(const [k,v]of Object.entries(p.folds).slice(0,40))if(typeof v==='boolean'&&k.length<100)folds[k]=v;
  if(typeof p.collapsed==='boolean')collapsed=p.collapsed;
  if(Number.isFinite(p.width)){
   width=p.width;manual=typeof p.manualWidth==='boolean'?p.manualWidth:width!==320;
   originalWidth=Number.isFinite(p.originalWidth)?p.originalWidth:width;
  }
 }catch{}
 for(const id of ['appearance-panel','detail-panel','relation-panel'])slot.append($(id));
 const selectionIds=()=>state.multiSelection?.size>1?[...state.multiSelection].filter(id=>map().nodes[id]):state.selectionVisible&&!state.relationId&&map().nodes[state.sel]?[state.sel]:[];
 const batchIds=()=>selectionIds().length>1?selectionIds():[];
 const selected=()=>selectionIds().length===1&&!state.relationId;
 const suggested=()=>innerWidth<1000?252:innerWidth<1250?260:280;
 const maximum=()=>Math.min(560,Math.max(suggested(),innerWidth-460));
 const limit=v=>Math.max(252,Math.min(maximum(),Math.round(v)));
 const actual=()=>manual?limit(width):suggested();
 function persist(){try{localStorage.setItem(prefKey,JSON.stringify({collapsed,width,originalWidth,manualWidth:manual,folds}));}catch{}}
 function paintFrame(){
  dock.dataset.mode=mode;dock.classList.toggle('collapsed',collapsed);
  dock.style.width=(collapsed?32:Math.min(actual(),innerWidth*.94))+'px';
  $('inspector-toggle').setAttribute('aria-expanded',String(!collapsed));$('inspector-toggle').title=collapsed?'展开编辑面板 · F4':'收起编辑面板 · F4';$('inspector-toggle').textContent=collapsed?'‹':'›';$('inspector-main').hidden=collapsed;
  state.inspectorCollapsed=collapsed;state.inspectorMode=mode;
  handle.setAttribute('aria-valuenow',actual());handle.setAttribute('aria-valuemax',maximum());
  positionCanvas();
 }
 function deactivate(){if(!['notes','reference'].includes(mode))api.closeDetail();for(const id of ['appearance-panel','detail-panel','relation-panel'])$(id).hidden=true;content.hidden=true;}
 function bindFolds(){for(const d of slot.querySelectorAll('details')){if(d.closest('[hidden]')||boundDetails.has(d))continue;const label=d.querySelector('summary')?.firstChild?.textContent?.trim();if(!label)continue;const k=mode+':'+label;
  if(Object.hasOwn(folds,k))d.open=folds[k];else if(mode==='diagram'&&d.parentElement===$('appearance-content'))d.open=false;
  boundDetails.add(d);d.addEventListener('toggle',()=>{if(d.isConnected){folds[k]=d.open;persist();}});
 }}
 function sync(force=false){if(locked)return;locked=true;state.inspectorChanging=true;try{
 for(const k of drafts.keys()){const [m,id]=k.split(':');if(m===map().id&&!map().nodes[id])drafts.delete(k);}state.inspectorDraft=drafts.size>0;
  const relation=state.relationId&&map().relations.find(r=>r.id===state.relationId),relationLabel=!!relation&&state.relationFocus==='label',batch=batchIds(),n=!referenceId&&!batch.length&&selected()?map().nodes[state.sel]:null;
  const next=referenceId?'reference':relationLabel?'relationLabel':relation?'relation':batch.length&&nodeTab!=='diagram'?'batch':n?nodeTab:'diagram',nextKey=map().id+'|'+(referenceId||(relation?relation.id+(relationLabel?':label':':geometry'):null)||(batch.length?'batch:'+batch.slice().sort().join(','):n?.id)||'canvas')+'|'+next+(next==='notes'?':'+noteView:'');
  mode=next;paintFrame();$('inspector-relation-tab').hidden=!relation||relationLabel;
  for(const b of dock.querySelectorAll('[data-inspector-tab]')){const active=mode==='batch'||mode==='relationLabel'?b.dataset.inspectorTab==='properties':b.dataset.inspectorTab===mode;b.classList.toggle('active',active);b.setAttribute('aria-selected',String(active));if(['content','notes'].includes(b.dataset.inspectorTab))b.disabled=!n;if(b.dataset.inspectorTab==='properties')b.disabled=!n&&!batch.length&&!relationLabel;}
  if(collapsed)return;
  const missing=mode==='properties'||mode==='diagram'||mode==='relationLabel'?$('appearance-panel').hidden:mode==='notes'||mode==='reference'?$('detail-panel').hidden:mode==='relation'?$('relation-panel').hidden:content.hidden;
 if(force||nextKey!==key||missing){flushTable();key=nextKey;deactivate();
   if(mode==='reference')api.showReference(referenceId);else if(mode==='relation')relationUI.openPanel();else if(mode==='relationLabel')appearanceUI.open('relation-label');else if(mode==='batch'){content.hidden=false;renderBatch(batch);}else if(mode==='notes')api.showDetail(n.id,noteView);else if(mode==='content'){content.hidden=false;renderContent(n);}else appearanceUI.open(mode==='diagram'?'diagram':'node');
  }else if(mode==='content'){renderImages(n);if(tableBinding&&document.activeElement!==$('dock-table-source')&&!tableBinding.dirty){const text=n.table?.markdown||'';if($('dock-table-source').value!==text)$('dock-table-source').value=text;renderTablePreview();}}
 }finally{state.inspectorChanging=false;locked=false;if(!collapsed)bindFolds();}}
 function show(tab,focus=false){referenceId=null;const relationLabel=!!state.relationId&&state.relationFocus==='label';if(tab==='notes'&&focus)noteView='edit';if(tab==='relation'&&!state.relationId)return;if(tab!=='relation'&&tab!=='diagram'&&!selectionIds().length&&!(tab==='properties'&&relationLabel)){toast('先选择一个节点。');return;}nodeTab=tab==='diagram'?'diagram':tab==='relation'?nodeTab:tab;collapsed=false;key='';sync(true);persist();api.panelChanged(false);if(focus&&tab==='notes')$('note-editor')?.focus();if(focus&&tab==='content')$('dock-table-source')?.focus();}
 function selectionChanged(){flushTable();referenceId=null;if(nodeTab==='diagram')nodeTab='properties';if(selectionIds().length){collapsed=false;persist();}key='';sync(true);if(selectionIds().length)api.panelChanged(true);}
 function toggle(){flushTable();collapsed=!collapsed;key='';sync();if(collapsed)api.closeDetail();persist();api.panelChanged(false);if(!state.editing)canvas.focus({preventScroll:true});}
 $('inspector-toggle').onpointerdown=e=>{if(state.editing){e.preventDefault();e.stopPropagation();}};
 $('inspector-toggle').onclick=e=>{e.stopPropagation();toggle();};
 dock.querySelectorAll('[data-inspector-tab]').forEach(b=>b.onclick=()=>show(b.dataset.inspectorTab));
 function target(){return {mapId:map().id,nodeId:state.sel,node:map().nodes[state.sel]};}
 function valid(t){return selected()&&map().id===t.mapId&&state.sel===t.nodeId&&map().nodes[t.nodeId]===t.node;}
 function mixed(ids,key){const values=ids.map(id=>{const n=map().nodes[id],b=state.layout?.byId[id],s=V.style(map(),n,b?.d??C.depthOf(map(),id),b?.color||'#6489b9');return key==='mark'?n.mark||'':key==='fontSize'?s.size:key==='nodeWidth'?n.nodeWidth??'auto':key==='fontFamily'?n.fontFamily||'auto':key==='fontWeight'?String(s.weight):key==='shape'?n.shape||'auto':key==='textColor'?s.text:key==='fillColor'?s.fill:key==='borderColor'?s.border:key==='color'?b?.color||'#6489b9':n[key];});return S.common(values);}
 function batchSelect(field,label,items,value){let html='<label class="batch-field"><span>'+E(label)+'</span><select data-batch-field="'+E(field)+'">';if(value.mixed)html+='<option value="__mixed" selected>混合</option>';for(const item of items)html+='<option value="'+E(item[0])+'" '+(!value.mixed&&String(value.value)===String(item[0])?'selected':'')+'>'+E(item[1])+'</option>';return html+'</select></label>';}
 function renderBatch(ids){content.hidden=false;const val=k=>mixed(ids,k),font=val('fontSize'),labels={textColor:'文字颜色',fillColor:'填充颜色',borderColor:'边框颜色',color:'分支颜色'};let html='<div class="batch-panel"><div class="batch-summary"><strong>已选择 '+ids.length+' 个节点</strong><small>一次修改 · 一次撤销</small></div><div class="batch-grid">';
  html+='<label class="batch-field"><span>字号</span><input data-batch-field="fontSize" type="number" min="10" max="48" placeholder="'+(font.mixed?'混合':'')+'" value="'+(font.mixed?'':E(font.value))+'"></label>';
  html+=batchSelect('fontFamily','字体',[['auto','默认'],['sans','无衬线'],['serif','衬线'],['system','系统'],['mono','等宽']],val('fontFamily'));
  html+=batchSelect('fontWeight','字重',[['400','常规'],['600','加粗']],val('fontWeight'));
  html+=batchSelect('shape','形状',[['auto','跟随全图'],['rounded','圆角矩形'],['square','直角矩形'],['pill','胶囊'],['ellipse','椭圆'],['diamond','菱形'],['hexagon','六边形'],['underline','下划线'],['none','仅文字']],val('shape'));
  html+=batchSelect('mark','标记',[['','无'],['todo','待办'],['done','完成'],['star','重点']],val('mark'));
  for(const k of ['textColor','fillColor','borderColor','color']){const v=val(k);html+='<label class="batch-field"><span>'+labels[k]+(v.mixed?' <small class="batch-mixed">混合</small>':'')+'</span><input data-batch-field="'+k+'" type="text" maxlength="11" placeholder="'+(k==='fillColor'?'#RRGGBB / transparent':'#RRGGBB')+'" value="'+(v.mixed?'':E(v.value))+'"></label>';}
  html+='</div><div class="batch-actions"><button data-batch-reset>恢复所选节点样式</button><button class="danger" data-batch-delete>删除所选</button></div><p class="batch-note">只修改框选节点本身，不自动扩展到折叠的隐藏后代。标题、备注、图片和表格仍各自独立。</p></div>';content.innerHTML=html;
 }
 function applyBatch(field,raw){const ids=batchIds();if(ids.length<2||raw==='__mixed')return;let value=raw,reset=false;if(field==='fontSize'){value=Number(raw);if(!Number.isFinite(value)||value<10||value>48){toast('字号范围为 10–48 px。',true);sync(true);return;}}if(field==='nodeWidth'){if(!String(raw).trim())reset=true;else{value=Number(raw);if(!Number.isFinite(value)||value<80||value>800){toast('节点宽度范围为 80–800 px。',true);sync(true);return;}}}if(field==='fontWeight')value=Number(raw);if(['fontFamily','shape'].includes(field)&&value==='auto')reset=true;if(['textColor','borderColor','color'].includes(field)&&!V.color(value)){toast('颜色请使用六位十六进制，例如 #6589B9。',true);sync(true);return;}if(field==='fillColor'&&value!=='transparent'&&!V.color(value)){toast('填充颜色请使用 #RRGGBB 或 transparent。',true);sync(true);return;}const ok=commit(m=>{for(const id of ids){if(field==='mark'){if(value)m.nodes[id].mark=value;else delete m.nodes[id].mark;}else{if(reset)delete m.nodes[id][field];else m.nodes[id][field]=value;if(m.nodes[id].textRuns?.length&&['fontFamily','fontSize','fontWeight','textColor'].includes(field)){const cleaned=[];for(const run of m.nodes[id].textRuns){const rs={...run.style};delete rs[field];if(Object.keys(rs).length)cleaned.push({start:run.start,end:run.end,style:rs});}if(cleaned.length)m.nodes[id].textRuns=cleaned;else delete m.nodes[id].textRuns;}}}},'批量修改节点',{group:'batch:'+map().id+':'+ids.slice().sort().join(',')+':'+field});if(ok)renderBatch(ids);}
 function renderImages(n){const host=$('dock-image-list');if(!host||!n)return;const signature=JSON.stringify((n.images||[]).map(im=>[im.id,im.width,im.alt,im.naturalWidth,im.naturalHeight,im.src.length]));if(host.dataset.signature===signature)return;if(host.contains(document.activeElement)&&/INPUT/.test(document.activeElement.tagName))return;host.dataset.signature=signature;
  host.innerHTML=(n.images||[]).map((im,i)=>`<section class="dock-image" data-dock-image="${E(im.id)}"><img src="${E(im.src)}" alt="${E(im.alt)}"><div><label>宽度<input type="number" data-dock-image-field="width" min="80" max="800" value="${im.width}"></label><input data-dock-image-field="alt" maxlength="300" aria-label="图片说明" placeholder="图片说明" value="${E(im.alt)}"><div class="dock-image-actions"><button data-image-cmd="replace">替换</button><button data-image-cmd="up" ${i===0?'disabled':''}>↑</button><button data-image-cmd="down" ${i===(n.images.length-1)?'disabled':''}>↓</button><button data-image-cmd="remove">移除</button></div></div></section>`).join('')||'<p class="inspector-hint">粘贴截图，或选择图片。图片直接显示在节点中。</p>';
 }
 function renderContent(n){const k=map().id+':'+n.id,draft=drafts.get(k);tableBinding={...target(),key:k,dirty:!!draft};
  content.innerHTML=`<details open><summary>图片 <span>I / Ctrl V</span></summary><div id="dock-image-list"></div><button id="dock-add-image" class="dock-button">添加图片</button><p class="inspector-hint" id="dock-media-status" role="status"></p></details><details open><summary>表格 <span>T / 直接粘贴</span></summary><textarea id="dock-table-source" aria-label="节点表格 Markdown" spellcheck="false" placeholder="粘贴 Markdown 或表格区域，自动识别。">${E(draft?.text??n.table?.markdown??'')}</textarea><div class="dock-pair"><label>宽度<input id="dock-table-width" type="number" min="240" max="1000" value="${draft?.width??n.table?.width??480}"></label><label>字号<input id="dock-table-font" type="number" min="10" max="28" value="${draft?.font??n.table?.fontSize??14}"></label></div><div class="dock-pair"><button id="dock-table-example" class="dock-button">插入示例</button><button id="dock-table-remove" class="dock-button">移除表格</button></div><p id="dock-table-status" class="inspector-hint" aria-live="polite"></p><div id="dock-table-preview" class="markdown"></div></details>`;
  renderImages(n);$('dock-add-image').onclick=()=>pick();$('dock-table-source').oninput=()=>queueTable();$('dock-table-source').onblur=flushTable;for(const id of ['dock-table-width','dock-table-font'])$(id).onchange=()=>queueTable(true);
  $('dock-table-source').addEventListener('paste',e=>{const input=e.currentTarget;if(input.value&&!(input.selectionStart===0&&input.selectionEnd===input.value.length))return;try{const r=global.ZClipboard.recognize(e.clipboardData,document);if(r.kind==='table'){e.preventDefault();input.value=r.table.markdown;queueTable(true);}}catch{}});
 $('dock-table-source').onkeydown=e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();flushTable();}};
  $('dock-table-example').onclick=()=>{if($('dock-table-source').value.trim()){toast('已存在表格，未用示例覆盖。');return;}$('dock-table-source').value='| 项目 | 状态 |\n| --- | --- |\n| 示例 | 待办 |';queueTable(true);};
  $('dock-table-remove').onclick=()=>{$('dock-table-source').value='';queueTable(true);};renderTablePreview();
 }
 function captureDraft(){if(!tableBinding||!$('dock-table-source'))return;const d={text:$('dock-table-source').value,width:Number($('dock-table-width').value),font:Number($('dock-table-font').value)};drafts.set(tableBinding.key,d);while(drafts.size>60)drafts.delete(drafts.keys().next().value);tableBinding.dirty=true;state.inspectorDraft=true;return d;}
 function queueTable(immediate=false){captureDraft();renderTablePreview();clearTimeout(tableTimer);if(immediate)flushTable();else tableTimer=setTimeout(flushTable,450);}
 function renderTablePreview(){if(!$('dock-table-preview'))return;const source=$('dock-table-source').value;try{if(!source.trim()){$('dock-table-preview').innerHTML='';$('dock-table-status').textContent='没有表格。输入完整格式后自动保存。';return;}Q.table({markdown:source,width:Number($('dock-table-width').value),fontSize:Number($('dock-table-font').value)});$('dock-table-preview').innerHTML=C.renderMarkdown(source);$('dock-table-status').textContent=tableBinding?.dirty?'草稿，格式正确后自动保存':'已保存到节点';}catch(e){$('dock-table-status').textContent=e.message+' 草稿已留在本次编辑中。';$('dock-table-preview').innerHTML='';}}
 function flushTable(){clearTimeout(tableTimer);tableTimer=null;const t=tableBinding;if(!t?.dirty)return;const d=drafts.get(t.key);if(!d)return;try{const table=d.text.trim()?Q.table({markdown:d.text,width:d.width,fontSize:d.font}):null;if(map().id!==t.mapId||!map().nodes[t.nodeId])return;
  t.dirty=false;const ok=commit(m=>{if(table)m.nodes[t.nodeId].table=table;else delete m.nodes[t.nodeId].table;},'编辑节点表格',{group:'dock-table:'+t.key});if(ok||JSON.stringify(map().nodes[t.nodeId].table||null)===JSON.stringify(table)){drafts.delete(t.key);state.inspectorDraft=drafts.size>0;}else t.dirty=true;
  if(mode==='content')renderTablePreview();
 }catch{if(mode==='content')renderTablePreview();}}
 function pick(replaceId=null){if(!selected())return;show('content');if(mediaBusy){toast('正在处理上一批图片。');return;}const t=target(),input=$('dock-image-input');input.value='';input.multiple=!replaceId;input.onchange=()=>addImages([...input.files],t,replaceId);input.click();}
 async function addImages(files,t,replaceId){if(!files.length||!valid(t))return;if((t.node.images?.length||0)+(replaceId?0:files.length)>4){toast('每个节点最多4张图片。',true);return;}mediaBusy=true;state.inspectorMediaBusy=true;const job=++serial;$('dock-media-status').textContent='本机处理图片中…';try{const images=[];for(const f of files)images.push(await contentUI.prepare(f));if(!valid(t)||job!==serial){toast('目标已变化，图片没有插入。');return;}commit(m=>{const n=m.nodes[t.nodeId];if(replaceId){const i=n.images.findIndex(x=>x.id===replaceId);if(i<0)throw Error('原图已移除。');images[0].width=n.images[i].width;n.images[i]=images[0];}else n.images=[...(n.images||[]),...images];},'编辑节点图片');renderImages(map().nodes[t.nodeId]);api.ensureSelectionVisible();}catch(e){toast(e.message,true);}finally{mediaBusy=false;state.inspectorMediaBusy=false;if($('dock-media-status'))$('dock-media-status').textContent='';}}
 content.addEventListener('change',e=>{const batch=e.target.dataset.batchField;if(batch){applyBatch(batch,e.target.value);return;}const card=e.target.closest('[data-dock-image]'),field=e.target.dataset.dockImageField;if(!card||!field||!selected())return;const id=card.dataset.dockImage,value=field==='width'?Number(e.target.value):e.target.value;const ok=commit(m=>{const im=m.nodes[state.sel].images.find(x=>x.id===id);if(im)im[field]=value;},'编辑节点图片属性');if(!ok)e.target.value=map().nodes[state.sel].images.find(x=>x.id===id)?.[field]||'';});
 content.addEventListener('click',e=>{if(e.target.closest('[data-batch-reset]')){const ids=batchIds();if(ids.length>1){commit(m=>{for(const id of ids)for(const k of ['fontSize','fontFamily','fontWeight','textColor','fillColor','borderColor','shape','color','nodeWidth'])delete m.nodes[id][k];},'恢复批量节点样式');renderBatch(ids);}return;}if(e.target.closest('[data-batch-delete]')){api.deleteSelection(batchIds());return;}const thumb=e.target.closest('.dock-image img');if(thumb&&selected()){const id=thumb.closest('[data-dock-image]').dataset.dockImage,im=map().nodes[state.sel].images?.find(x=>x.id===id);if(im){const preview=document.createElement('dialog');preview.className='image-lightbox';preview.innerHTML=`<button aria-label="关闭图片预览">关闭</button><img src="${E(im.src)}" alt="${E(im.alt)}"><p>${E(im.alt)}</p>`;document.body.append(preview);preview.querySelector('button').onclick=()=>preview.close();preview.addEventListener('close',()=>preview.remove());preview.showModal();}return;}const b=e.target.closest('[data-image-cmd]'),card=b?.closest('[data-dock-image]');if(!card||!selected())return;const id=card.dataset.dockImage,cmd=b.dataset.imageCmd;if(cmd==='replace'){pick(id);return;}commit(m=>{const n=m.nodes[state.sel],i=n.images.findIndex(x=>x.id===id);if(i<0)return;if(cmd==='remove')n.images.splice(i,1);else{const j=i+(cmd==='up'?-1:1);if(j>=0&&j<n.images.length)[n.images[i],n.images[j]]=[n.images[j],n.images[i]];}},'整理节点图片');renderImages(map().nodes[state.sel]);});
 let resize=null;const handle=$('inspector-resizer'),editor=$('inline-editor'),area=$('canvas-area');
 handle.setAttribute('aria-valuemin','252');
 handle.title='拖动调宽 · 双击或 Home 自动适配 · 右键或 End 还原 '+originalWidth+' px';
 handle.setAttribute('aria-description',handle.title);
 handle.onpointerdown=e=>{
  if(e.button!==0){if(e.button===2){e.preventDefault();e.stopPropagation();}return;}
  e.preventDefault();e.stopPropagation();
  resize={id:e.pointerId,width,manual,start:actual(),x:e.clientX};
  handle.setPointerCapture(e.pointerId);handle.classList.add('moving');
 };
 handle.onpointermove=e=>{
  if(resize?.id!==e.pointerId)return;
  width=limit(resize.start+resize.x-e.clientX);manual=true;paintFrame();
 };
 function endResize(cancel){
  if(!resize)return;
  if(cancel){width=resize.width;manual=resize.manual;}
  resize=null;handle.classList.remove('moving');paintFrame();persist();api.panelChanged(false);
 }
 handle.onpointerup=()=>endResize(false);handle.onpointercancel=()=>endResize(true);
 handle.ondblclick=()=>{manual=false;paintFrame();persist();};
 function restoreWidth(){width=originalWidth;manual=true;paintFrame();persist();}
 handle.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();restoreWidth();};
 handle.onkeydown=e=>{
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
  e.preventDefault();e.stopPropagation();
  if(e.key==='End')return restoreWidth();
  if(e.key==='Home')manual=false;
  else{width=limit(actual()+(e.key==='ArrowLeft'?10:-10));manual=true;}
  paintFrame();persist();
 };
 global.addEventListener('resize',paintFrame);
 global.addEventListener('keydown',e=>{
  if(resize&&e.key==='Escape'){e.preventDefault();e.stopPropagation();endResize(true);}
  else if(state.editing&&e.key==='F4'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!$('modal').open&&!e.isComposing){
   e.preventDefault();e.stopPropagation();if(!e.repeat)toggle();
  }
 },true);

 // Translate the SVG viewport and its HTML editor together. Pointer conversion
 // uses the SVG bounding rect, so dragging, hit testing and caret offsets stay
 // in the same coordinate system. No setView, history or draft for dock changes.
 let frame=0,offset=0,anchor=0,free=false,lastTarget='',lastWidth=0,lastMap='',wasEditing=false;
 // During live editing, a wheel zoom can require one extra shift to keep
 // the input clear of the inspector. Adopt the shift after layout, not just
 // the offset observed by the wheel listener before the zoom runs.
 let zoomingMap=null;
 // Keep only deliberate, window-local zoom offsets. Navigating to a map
 // must neither borrow the previous offset nor forget this map's own one.
 const anchors=new Map();
 function setAnchor(x){
  anchor=x;
  const id=map().id;
  if(x)anchors.set(id,x);else anchors.delete(id);
 }
 function moveScreen(x){
  if(offset===x)return;
  offset=x;
  canvas.style.translate=editor.style.translate=x?x+'px 0':'';
  canvas.style.minWidth=x<0?'calc(100% + '+(-x)+'px)':'';
 }
 function positionCanvas(){
  if(frame)return;
  frame=requestAnimationFrame(()=>{
   frame=0;
   const m=map(),v=m.view;
   const target=state.editing?.id||(state.selectionVisible?state.sel:'');
   const w=collapsed?0:Math.round(dock.getBoundingClientRect().width);
   if(lastMap!==m.id){anchor=anchors.get(m.id)||0;zoomingMap=null;}
   if(lastMap!==m.id||w!==lastWidth||target!==lastTarget||wasEditing!==!!state.editing)free=false;
   wasEditing=!!state.editing;
   lastMap=m.id;lastWidth=w;lastTarget=target;
   if(collapsed||!state.layout){zoomingMap=null;moveScreen(anchor);return;}
   if(free||state.pointer||state.pinch||state.nodeWidthDragging)return;
   const bounds=area.getBoundingClientRect(),right=dock.getBoundingClientRect().left-bounds.left-26;
   const boxes=state.layout.nodes.map(b=>({id:b.id,l:anchor+v.x+b.x*v.k,r:anchor+v.x+(b.x+b.w)*v.k}));
   const focus=boxes.find(b=>b.id===target);
   if(focus&&state.editing&&!editor.hidden){
    const box=editor.getBoundingClientRect();
    focus.l=Math.min(focus.l,box.left-bounds.left-offset+anchor);
    focus.r=Math.max(focus.r,box.right-bounds.left-offset+anchor);
   }
   const min=focus?Math.min(0,14-focus.l):-Infinity;
   const max=focus?right-focus.r:0;
   // Favor the active node, then fit the visible tips. When a whole diagram
   // cannot fit, leave the cut between columns rather than through a title.
   let shift=Math.min(0,max);
   for(const b of boxes){
    if(b.l>=bounds.width||b.r<=0||b.r>bounds.width+1&&b.l>=right)continue;
    const fit=right-b.r;
    if(fit>=min)shift=Math.min(shift,fit);
   }
   const cut=boxes.filter(b=>b.id!==target&&b.l+shift<0&&b.r+shift>0);
   const extra=Math.max(0,...cut.map(b=>b.r+shift+3));
   if(extra<60&&shift-extra>=min)shift-=extra;
   moveScreen(anchor+Math.floor(shift));
   if(zoomingMap===m.id){setAnchor(offset);zoomingMap=null;}
  });
 }
 // A deliberate pan takes ownership of the screen position. Fold the visual
 // offset into that gesture's origin, never into the map on opening/closing.
 global.addEventListener('pointermove',e=>{
  const p=state.pointer;
  if(!p||p.mode!=='pan'||e.pointerId!==p.pointerId||Math.hypot(e.clientX-p.x,e.clientY-p.y)<=5)return;
  free=true;zoomingMap=null;setAnchor(0);
  if(offset){p.view.x+=offset;moveScreen(0);}
 },true);
 // Zoom is anchored at the pointer in the translated viewport. Keep that
 // origin local until the next explicit pan or fit, even if the dock closes.
 canvas.addEventListener('wheel',e=>{
  if(!e.deltaY||state.pointer||state.pinch||state.relationDragging||state.nodeWidthDragging)return;
  setAnchor(offset);free=!state.editing;
  zoomingMap=state.editing&&!collapsed?map().id:null;
  if(state.editing)positionCanvas();
 },{passive:true});
 function beforeFit(){setAnchor(0);free=false;zoomingMap=null;moveScreen(0);}
 // The shared fit command resets this offset for all entry points.
 global.addEventListener('pointerup',positionCanvas);
 new ResizeObserver(positionCanvas).observe(dock);
 new MutationObserver(positionCanvas).observe(editor,{attributes:true,attributeFilter:['style','hidden']});
 window.addEventListener('beforeunload',e=>{flushTable();if(drafts.size||mediaBusy){e.preventDefault();e.returnValue='';}});window.addEventListener('blur',()=>endResize(true));
 function shortcut(e){if(e.isComposing)return false;if(e.key==='F4'&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&!$('modal').open){e.preventDefault();toggle();return true;}if(/INPUT|TEXTAREA|SELECT/.test(e.target?.tagName||'')||e.target?.isContentEditable||$('modal').open)return false;const area=e.target===canvas||canvas.contains(e.target)||e.target===document.body||e.target.closest?.('[data-outline]');if(!area)return false;const k=e.key.toLowerCase();if(!e.ctrlKey&&!e.metaKey&&!e.altKey&&['i','t','n','a'].includes(k)){e.preventDefault();if(k==='a'&&state.relationId)show('relation');else if(k==='i')pick();else show(k==='t'?'content':k==='n'?'notes':selectionIds().length?'properties':'diagram',k==='t'||k==='n');return true;}return false;}
 function readReference(id){flushTable();referenceId=id;collapsed=false;key='';sync(true);persist();}
 function showNotes(view='edit',focus=false){noteView=view;show('notes',focus);}
 paintFrame();return {beforeFit,showNotes,readReference,sync,selectionChanged,show,toggle,flush:flushTable,shortcut,isRouting:()=>locked,isCollapsed:()=>collapsed,mode:()=>mode,handle(name){if(name==='toggle-inspector'){toggle();return true;}if(name==='node-images'){pick();return true;}if(name==='node-table'||name==='node-content'){show('content',name==='node-table');return true;}if(name==='note'){show('notes',true);return true;}if(name==='appearance'){show(selected()?'properties':'diagram');return true;}if(name==='node-appearance'){show('properties');return true;}return false;}};
}
 global.ZInspector={create};
})(window);
