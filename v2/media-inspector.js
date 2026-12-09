/* Contextual media properties, automatic tables and undoable direct batch deletion. */
(()=>{
'use strict';
const C=ZCore,Q=ZContent,I=ZInline,P=ZClipboard,$=id=>document.getElementById(id),E=C.esc;
let api,inspector,appearance,inline,content,stage,selection,context=null,queued=false,busy=false,finishing=false,pop,themeOpen=false,themeBinding=null,hostKey='';
const drafts=new Map();let sourceTimer=null;
const ids=()=>api?.state.multiSelection?.size>1?[...api.state.multiSelection]:api?.state.selectionVisible&&!api.state.relationId?[api.state.sel]:[];
function target(){if(!api||ids().length!==1)return null;const m=api.map(),id=ids()[0];return m.nodes[id]?{mapId:m.id,nodeId:id,node:m.nodes[id]}:null;}
function current(){const t=target();if(!t)return null;if(context?.mapId===t.mapId&&context.nodeId===t.nodeId){if(context.kind==='text')return null;if(context.kind==='table')return t.node.table||context.draft?{...context,node:t.node}:null;const image=(context.inline?t.node.inlineImages:t.node.images)?.find(im=>im.id===context.id);if(image)return {...context,node:t.node,image};}return null;}
function infer(t){if(!t)return null;const n=t.node,hasText=I.label(n,'').trim();if(!hasText){if(n.table)return {mapId:t.mapId,nodeId:t.nodeId,kind:'table'};const im=n.inlineImages?.[0]||n.images?.[0];if(im)return {mapId:t.mapId,nodeId:t.nodeId,kind:'image',inline:!!n.inlineImages?.length,id:im.id};}return null;}
function focusMedia(ctx,show=true){closeThemes();context=ctx;if(show&&inspector){inspector.show('properties');}schedule();}
function deleteNodes(list){
 if(!api||!list?.length)return;api.finishEdit();const m=api.map(),valid=list.filter(id=>m.nodes[id]),top=ZSelectionCore.topLevel(m,valid,C.parentOf);if(!top.length)return;
 const roots=new Set(C.rootIds(m));if(top.filter(id=>roots.has(id)).length>=roots.size){api.toast('至少保留一个独立主题。',true);return;}
 const before={sel:api.state.sel,multi:[...api.state.multiSelection],visible:api.state.selectionVisible,focus:api.state.focus};
 const ok=api.commit(d=>{const removed=new Set(top.flatMap(id=>C.descendants(d,id)));for(const id of top)if(d.nodes[id])C.removeNode(d,id);if(removed.has(api.state.focus))api.state.focus=null;api.state.multiSelection.clear();api.state.selectionVisible=false;api.state.sel=d.rootId;},'批量删除节点');
 if(!ok){api.state.sel=before.sel;api.state.multiSelection=new Set(before.multi);api.state.selectionVisible=before.visible;api.state.focus=before.focus;api.renderAll();return;}
 context=null;inspector?.show('diagram');api.toast('已删除，Ctrl Z 可撤销。');schedule();
}
const featuresCreate=ZFeatures.create;
ZFeatures.create=function(a){api=a;return featuresCreate(a);};
const selectionCreate=ZSelectionUI.create;
ZSelectionUI.create=function(a){selection=selectionCreate({...a,deleteSelection:deleteNodes});return selection;};
const appearanceCreate=ZAppearance.create;
ZAppearance.create=function(a){appearance=appearanceCreate(a);const refresh=appearance.refresh;appearance.refresh=function(...args){const r=refresh(...args);schedule();return r;};return appearance;};
const contentCreate=ZContentUI.create;
ZContentUI.create=function(a){content=contentCreate(a);const paste=content.pasteImages;content.pasteImages=async function(...args){const result=await paste(...args),t=target(),im=t?.node.images?.at(-1);if(im)focusMedia({mapId:t.mapId,nodeId:t.nodeId,kind:'image',inline:false,id:im.id});return result;};return content;};
const stageCreate=ZCanvasInteractions.create;
ZCanvasInteractions.create=function(a){stage=stageCreate(a);return stage;};
const preview=ZPreviewCore.trial;
ZPreviewCore.trial=function(m,spec){if(spec.kind!=='qisi-table-theme')return preview(m,spec);const copy=C.clone(m),n=copy.nodes[spec.nodeId];if(n?.table)n.table=Q.table({...n.table,theme:spec.theme});return C.validateMap(copy);};
const inspectorCreate=ZInspector.create;
ZInspector.create=function(a){
 const x=inspectorCreate({...a,deleteSelection:deleteNodes}),show=x.show,handle=x.handle,shortcut=x.shortcut,sync=x.sync;
 x.show=function(tab,...args){if(tab==='content')tab='properties';const r=show(tab,...args);schedule();return r;};
 x.handle=function(name){if(['node-content','node-table','node-images'].includes(name)){if(name==='node-images')pickImage();else openTable();return true;}return handle(name);};
 x.shortcut=function(e){const typing=e.target.isContentEditable||/INPUT|TEXTAREA|SELECT/.test(e.target.tagName||'');if(!e.isComposing&&!typing&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!$('modal').open&&ids().length===1){const k=e.key.toLowerCase();if(['i','t'].includes(k)){e.preventDefault();k==='i'?pickImage():openTable();return true;}}return shortcut(e);};
 x.sync=function(...args){const r=sync(...args);schedule();return r;};inspector=x;return x;
};
const inlineCreate=ZInlineEditor.create;
ZInlineEditor.create=function(a){inline=inlineCreate({...a,finish(cancel){if(!cancel&&finishTableDraft())return;a.finish(cancel);}});return inline;};
function assignInline(n,model){n.title=model.title;if(model.inlineImages?.length)n.inlineImages=C.clone(model.inlineImages);else delete n.inlineImages;if(model.textRuns?.length)n.textRuns=C.clone(model.textRuns);else delete n.textRuns;}
function insertTable(result,model=null,range=null,typed=false){
 const t=target();if(!t||busy)return false;const nodeId=t.nodeId,base=model||I.validate(t.node);let remainder=base;
 if(typed)remainder={title:result.note&&result.note.length<=C.LIMITS.title?result.note:''};
 else if(model&&range&&!t.node.table)remainder=I.splice(base,range.start,range.end,{title:''});
 let id=nodeId;const note=typed&&remainder.title? '':result.note||'';
 if(api.state.editing){finishing=true;api.finishEdit(true);finishing=false;}
 const ok=api.commit(m=>{const n=m.nodes[nodeId];if(!n)throw Error('目标节点已改变。');if(model)assignInline(n,n.table?base:remainder);if(n.table){id=C.addNode(m,nodeId,'');}const dest=m.nodes[id];dest.table=Q.table({...result.table});if(note)dest.note=[dest.note,note].filter(Boolean).join('\n\n');},'自动识别表格');
 if(ok){api.select(id,{center:true});focusMedia({mapId:t.mapId,nodeId:id,kind:'table'});}return ok;
}
function finishTableDraft(){
 if(finishing||!api?.state.editing||!inline?.isOpen())return false;
 try{const model=inline.read();if(model.inlineImages?.length||!model.title.includes('|'))return false;const result=P.markdown(model.title)||P.markdown($('inline-editor').innerText);if(!result)return false;return insertTable(result,model,null,true);}catch{return false;}
}
function openTable(){const t=target();if(!t){api.toast('先选择一个节点。');return;}api.finishEdit();focusMedia({mapId:t.mapId,nodeId:t.nodeId,kind:'table',draft:true});sync();const source=$('qisi-table-source');if(source){source.closest('details').open=true;source.focus();}}
async function pickImage(replace=false){
 const t=target();if(!t||busy){if(!t)api.toast('先选择一个节点。');return;}api.finishEdit();const selected=current(),old=replace&&selected?.kind==='image'?selected:null;
 const input=$('qisi-media-file');input.value='';input.multiple=!old;
 input.onchange=async()=>{const files=[...input.files];if(!files.length)return;const imageBefore=old?JSON.stringify(old.image):null;busy=true;api.state.contentBusy=true;
  try{const prepared=[];for(const file of files)prepared.push(await content.prepare(file));const now=target();if(!now||now.mapId!==t.mapId||now.nodeId!==t.nodeId)throw Error('选择已改变，图片未插入。');let created;
   const ok=api.commit(m=>{const n=m.nodes[t.nodeId];if(old){const list=old.inline?n.inlineImages:n.images,im=list?.find(im=>im.id===old.id);if(!im||JSON.stringify(im)!==imageBefore)throw Error('原图片已改变，未覆盖。');Object.assign(im,{...prepared[0],id:im.id,width:im.width,...(old.inline?{at:im.at}:{})});created={kind:'image',id:im.id,inline:old.inline};}
    else{n.images=[...(n.images||[]),...prepared];created={kind:'image',id:prepared.at(-1).id,inline:false};}},old?'替换图片':'添加图片');
   if(ok){api.select(t.nodeId,{center:true});focusMedia({mapId:t.mapId,nodeId:t.nodeId,...created});}
  }catch(e){api.toast(e.message,true);}finally{busy=false;api.state.contentBusy=false;input.value='';}
 };input.click();
}
function removeMedia(){const c=current();if(!c)return;api.finishEdit();const ok=api.commit(m=>{const n=m.nodes[c.nodeId];if(c.kind==='table')delete n.table;else if(c.inline){const im=n.inlineImages?.find(x=>x.id===c.id);if(im)assignInline(n,I.splice(I.validate(n),im.at,im.at+1,{title:''}));}else{n.images=n.images.filter(im=>im.id!==c.id);if(!n.images.length)delete n.images;}},c.kind==='table'?'删除节点表格':'删除节点图片');if(ok){if(c.kind==='table')drafts.delete(sourceKey(c));context=null;hostKey='';schedule();}}
function modifyImage(field,value,binding){const c=binding||current();if(c?.kind!=='image'||api.map().id!==c.mapId||!api.map().nodes[c.nodeId])return;api.finishEdit();api.commit(m=>{const n=m.nodes[c.nodeId],im=(c.inline?n.inlineImages:n.images)?.find(im=>im.id===c.id);if(!im)throw Error('图片已移除。');if(field==='width'){const min=c.inline?12:80;if(!Number.isFinite(value)||value<min||value>800)throw Error('图片宽度范围 '+min+'–800 px。');}if(field==='alt'&&String(value).length>300)throw Error('图片说明最多300字。');im[field]=value;},'修改图片属性',{group:'media-image:'+c.nodeId+':'+c.id+':'+field});schedule();}
function modifyTable(field,value,binding){const c=binding||current();if(c?.kind!=='table'||api.map().id!==c.mapId)return;const n=api.map().nodes[c.nodeId];if(!n)return;if(!n.table&&field!=='markdown')return;api.finishEdit();const ok=api.commit(m=>{const n=m.nodes[c.nodeId];n.table=Q.table({...n.table,[field]:value});},'修改表格属性',{group:'media-table:'+c.nodeId+':'+field});schedule();return ok;}
function sourceKey(c){return c.mapId+':'+c.nodeId;}
function writeSource(source,c){
 if(!c||c.kind!=='table')return;const key=sourceKey(c),now=api.map();if(now.id!==c.mapId||!now.nodes[c.nodeId])return;
 const text=source;try{if(!text.trim()){drafts.set(key,{text,error:'表格尚未完整'});schedule();return;}const result=P.text(text);if(!result||result.note)throw Error('请输入一张完整表格。');
  const table=Q.table({...now.nodes[c.nodeId].table,markdown:result.table.markdown});const ok=api.commit(m=>{m.nodes[c.nodeId].table=table;},'编辑表格',{group:'media-table:'+key+':markdown'});
  if(ok||JSON.stringify(now.nodes[c.nodeId].table)===JSON.stringify(table))drafts.delete(key);
 }catch(error){drafts.set(key,{text,error:error.message});}schedule();
}
function miniature(t){return '<svg viewBox="0 0 64 40" aria-hidden="true"><rect x="3" y="3" width="58" height="34" rx="2" fill="'+t.body+'" stroke="'+t.border+'"/><path d="M3 3H61V13H3Z" fill="'+t.header+'"/><path d="M3 24H61V35H3Z" fill="'+t.stripe+'"/><path d="M3 13H61 M3 25H61'+(t.lines==='grid'?' M23 3V37 M43 3V37':'')+'" stroke="'+t.border+'" fill="none"/><path d="M8 8H18 M28 8H38 M48 8H56 M8 19H18 M28 19H38 M48 19H56 M8 31H18 M28 31H38 M48 31H56" stroke="'+t.text+'" opacity=".5"/></svg>';}
function closeThemes(){themeOpen=false;themeBinding=null;if(pop)pop.hidden=true;$('qisi-table-style-trigger')?.setAttribute('aria-expanded','false');stage?.clear('media-theme');}
function positionThemes(){const btn=$('qisi-table-style-trigger');if(!themeOpen||!btn)return;const r=btn.getBoundingClientRect(),d=$('inspector-dock').getBoundingClientRect(),w=Math.min(242,d.width-24);Object.assign(pop.style,{width:w+'px',left:Math.max(10,Math.min(d.width-w-10,r.right-d.left-w))+'px',top:r.bottom-d.top+5+'px'});const h=pop.getBoundingClientRect().height;if(r.bottom+5+h>d.bottom-8)pop.style.top=Math.max(8,r.top-d.top-h-5)+'px';}
function openThemes(){
 const c=current();if(!c?.node.table)return;closeThemes();themeBinding={...c};themeOpen=true;pop.replaceChildren();
 for(const t of QisiMedia.THEMES){const b=document.createElement('button');b.type='button';b.className='qisi-table-style-option';b.dataset.tableTheme=t.id;b.setAttribute('role','option');b.setAttribute('aria-selected',String((c.node.table.theme||'grid')===t.id));b.innerHTML=miniature(t)+'<span>'+E(t.name)+'</span>';
  b.onpointerenter=()=>{if(themeOpen&&current()?.nodeId===c.nodeId)stage.show({kind:'qisi-table-theme',nodeId:c.nodeId,theme:t.id},'media-theme');};b.onpointerleave=()=>stage.clear('media-theme');b.onfocus=b.onpointerenter;b.onblur=b.onpointerleave;
  b.onclick=()=>{const valid=current()?.nodeId===c.nodeId&&api.map().id===c.mapId;closeThemes();if(valid)modifyTable('theme',t.id);};pop.append(b);
 }pop.hidden=false;$('qisi-table-style-trigger').setAttribute('aria-expanded','true');positionThemes();
}
function mediaMarkup(c){
 if(c.kind==='image')return '<summary>图片</summary><div class="qisi-image-preview"><img id="qisi-image-preview" alt=""></div><div class="appearance-row"><label>宽度</label><div class="qisi-media-number"><input id="qisi-image-width" aria-label="图片显示宽度" type="number" max="800"><span>px</span></div></div><div class="appearance-row"><label>尺寸</label><span id="qisi-image-dimensions" class="qisi-media-meta"></span></div><div class="qisi-media-alt"><label for="qisi-image-alt">图片说明</label><input id="qisi-image-alt" maxlength="300" placeholder="可选"></div><div class="qisi-media-actions"><button data-media-action="replace">替换图片</button><button data-media-action="remove">移除图片</button></div>';
 return '<summary>表格</summary><div class="appearance-row"><label>风格</label><button type="button" class="visual-picker-trigger" id="qisi-table-style-trigger" aria-haspopup="listbox" aria-expanded="false"><span id="qisi-table-style-sample"></span><span id="qisi-table-style-name"></span><span class="visual-picker-chevron">⌄</span></button></div><div class="appearance-row"><label>宽度</label><div class="qisi-media-number"><input id="qisi-table-width" type="number" min="240" max="1000" aria-label="表格显示宽度"><span>px</span></div></div><div class="appearance-row"><label>字号</label><div class="font-stepper"><button data-table-step="-1" aria-label="减小表格字号">A−</button><input id="qisi-table-size" type="number" min="10" max="28" aria-label="表格字号"><span>px</span><button data-table-step="1" aria-label="增大表格字号">A＋</button></div></div><details class="qisi-table-source-details"><summary>编辑表格</summary><textarea id="qisi-table-source" aria-label="编辑表格内容" spellcheck="false" maxlength="20000" placeholder="粘贴表格，或输入 Markdown 表格"></textarea><p id="qisi-table-draft-status" role="status"></p></details><div class="qisi-media-actions"><button data-media-action="remove">移除表格</button></div>';
}
function value(el,v){if(el&&document.activeElement!==el&&String(el.value)!==String(v))el.value=String(v);}
function text(el,v){if(el&&el.textContent!==String(v))el.textContent=String(v);}
function paintProperties(c){
 const body=$('appearance-content'),textSection=body.querySelector('[data-appearance="node:fontSize"]')?.closest('details');if(!textSection)return;
 textSection.classList.toggle('qisi-text-replaced',!!c);let pane=$('qisi-media-properties');
 if(!c){pane?.remove();hostKey='';return;}
 const key=[c.mapId,c.nodeId,c.kind,c.id||''].join('|');if(!pane||key!==hostKey){pane?.remove();pane=document.createElement('details');pane.id='qisi-media-properties';pane.className='qisi-media-properties';pane.open=true;pane.innerHTML=mediaMarkup(c);textSection.after(pane);hostKey=key;
  if(c.kind==='image'){
   $('qisi-image-width').onchange=e=>modifyImage('width',Number(e.target.value),c);$('qisi-image-alt').onchange=e=>modifyImage('alt',e.target.value,c);
  }else{
   $('qisi-table-width').onchange=e=>modifyTable('width',Number(e.target.value),c);$('qisi-table-size').onchange=e=>modifyTable('fontSize',Number(e.target.value),c);
   $('qisi-table-style-trigger').onclick=()=>themeOpen?closeThemes():openThemes();
   const binding={mapId:c.mapId,nodeId:c.nodeId,kind:'table'};
   $('qisi-table-source').oninput=e=>{const source=e.target.value;drafts.set(sourceKey(binding),{text:source,error:''});clearTimeout(sourceTimer);sourceTimer=setTimeout(()=>writeSource(source,binding),400);};
   $('qisi-table-source').onblur=e=>{if(drafts.has(sourceKey(binding))){clearTimeout(sourceTimer);writeSource(e.target.value,binding);}};
   $('qisi-table-source').onpaste=e=>{try{const result=P.recognize(e.clipboardData,document);if(result.kind==='table'){e.preventDefault();e.target.value=result.table.markdown;writeSource(result.table.markdown,binding);}}catch(err){api.toast(err.message,true);}};
  }
  pane.onclick=e=>{const a=e.target.closest('[data-media-action]');if(a){e.preventDefault();a.dataset.mediaAction==='replace'?pickImage(true):removeMedia();}const step=e.target.closest('[data-table-step]');if(step){const t=current()?.node.table;if(t)modifyTable('fontSize',Math.max(10,Math.min(28,t.fontSize+Number(step.dataset.tableStep))));}};
 }
 if(c.kind==='image'){
  const im=c.image,p=$('qisi-image-preview');if(p.getAttribute('src')!==im.src)p.src=im.src;p.alt=im.alt||'所选图片';$('qisi-image-width').min=c.inline?12:80;value($('qisi-image-width'),im.width);value($('qisi-image-alt'),im.alt||'');text($('qisi-image-dimensions'),im.naturalWidth+' × '+im.naturalHeight);
 }else{
  const t=c.node.table,d=drafts.get(sourceKey(c));value($('qisi-table-width'),t?.width||480);value($('qisi-table-size'),t?.fontSize||14);value($('qisi-table-source'),d?.text??t?.markdown??'');text($('qisi-table-draft-status'),d?.error||'');
  const s=QisiMedia.theme(t?.theme),sample=$('qisi-table-style-sample');if(sample.dataset.theme!==s.id){sample.dataset.theme=s.id;sample.innerHTML=miniature(s);}text($('qisi-table-style-name'),s.name);$('qisi-table-style-trigger').disabled=!t;
  if(!t)$('qisi-table-source').closest('details').open=true;
 }
}
function mediaElement(c){const g=document.querySelector('.map-node[data-id="'+CSS.escape(c.nodeId)+'"]');if(!g)return null;return c.kind==='table'?g.querySelector('.node-table'):g.querySelector((c.inline?'[data-inline-id="':'[data-media-image="')+CSS.escape(c.id)+'"]');}
function paintSelection(c){
 $('qisi-media-selection')?.remove();if(!c||api.state.editing||api.state.inspectorMode!=='properties')return;const el=mediaElement(c),host=el?.parentNode;if(!el||!host)return;const box=el.getBBox(),NS='http://www.w3.org/2000/svg',halo=document.createElementNS(NS,'rect');
 for(const [k,v]of Object.entries({id:'qisi-media-selection',x:box.x-3,y:box.y-3,width:box.width+6,height:box.height+6,rx:4,fill:'none',stroke:'#aeb9c7','stroke-width':1.25,'vector-effect':'non-scaling-stroke','pointer-events':'none'}))halo.setAttribute(k,String(v));host.append(halo);
}
function sync(){
 queued=false;if(!api||!inspector)return;
 const doc=api.getLibrary?.();
 if(doc?.maps){const byId=new Map(doc.maps.map(m=>[m.id,m]));for(const k of [...drafts.keys()]){const at=k.indexOf(':'),mid=k.slice(0,at),nid=k.slice(at+1),m=byId.get(mid);if(!m||!m.nodes?.[nid])drafts.delete(k);}}
 const dock=$('inspector-dock');dock.querySelector('[data-inspector-tab="content"]')?.remove();dock.querySelectorAll('.batch-actions,.batch-note').forEach(el=>el.remove());
 if(api.state.inspectorMode==='content'){inspector.show('properties');return;}
 const t=target();if(!t){context=null;}else if(context?.mapId!==t.mapId||context.nodeId!==t.nodeId){context=infer(t);}
 const c=current();if(themeOpen&&(!c||c.kind!=='table'||c.nodeId!==themeBinding?.nodeId||api.state.inspectorMode!=='properties'||api.state.inspectorCollapsed))closeThemes();
 if(api.state.inspectorMode==='properties'&&!api.state.inspectorCollapsed)paintProperties(c);else{closeThemes();}
 paintSelection(c);
}
function schedule(){if(!queued){queued=true;requestAnimationFrame(sync);}}
function hitContext(e){
 const n=e.target.closest('.map-node');if(!n||!api)return null;const base={mapId:api.map().id,nodeId:n.dataset.id};const im=e.target.closest('.node-inline-image,.node-image');
 if(im)return {...base,kind:'image',inline:im.classList.contains('node-inline-image'),id:im.dataset.inlineId||im.dataset.mediaImage};if(e.target.closest('.node-table'))return {...base,kind:'table'};
 return e.target.closest('.node-title,.node-inline-title')?{...base,kind:'text'}:infer({...base,node:api.map().nodes[base.nodeId]})||{...base,kind:'text'};
}
document.addEventListener('paste',e=>{
 if(!api||e.defaultPrevented||!e.clipboardData||$('modal').open)return;const isInline=e.target.closest('#inline-editor'),canvas=e.target===$('canvas')||e.target.closest('#canvas')||e.target===document.body;
 if(!isInline&&!canvas)return;if(ids().length!==1)return;
 try{if(e.clipboardData.getData('application/x-zhijian-inline'))return;const r=P.recognize(e.clipboardData,document);if(r.kind!=='table')return;e.preventDefault();e.stopImmediatePropagation();insertTable(r,isInline?inline.read():null,isInline?inline.selection():null);}
 catch(error){e.preventDefault();e.stopImmediatePropagation();api.toast('未插入表格：'+error.message,true);}
},true);
document.addEventListener('pointerdown',e=>{
 if(!api)return;
 if(themeOpen&&!e.target.closest('#qisi-table-style-popover,#qisi-table-style-trigger'))closeThemes();
 if(api.state.editing&&!e.target.closest('#inline-editor,#inline-image-resizer')&&!finishing)finishTableDraft();
 const c=hitContext(e);if(c&&!e.ctrlKey&&!e.metaKey){context=c;closeThemes();schedule();}else if(e.target.closest('#canvas')&&!e.target.closest('.map-node')){context=null;closeThemes();schedule();}
},true);
document.addEventListener('click',e=>{
 if(!api)return;const menu=e.target.closest('#popup-menu [role=menuitem]');if(menu&&ids().length>1&&/批量删除|删除所选|删除选中/.test(menu.textContent)){e.preventDefault();e.stopImmediatePropagation();$('popup-menu').hidden=true;deleteNodes(ids());return;}
 const im=e.target.closest('#inline-editor img[data-inline-id]');if(im&&api.state.editing){context={mapId:api.map().id,nodeId:api.state.editing.id,kind:'image',inline:true,id:im.dataset.inlineId};schedule();}
},true);
document.addEventListener('dblclick',e=>{
 const c=hitContext(e);if(!c||c.kind==='text')return;e.preventDefault();e.stopImmediatePropagation();context=c;
 if(c.kind==='table'){inspector.show('properties');sync();const source=$('qisi-table-source');if(source){source.closest('details').open=true;source.focus();}}
 else if(c.inline){api.action('edit');const im=api.map().nodes[c.nodeId].inlineImages.find(im=>im.id===c.id);if(im)inline.setSelection(im.at,im.at+1);}
 else{inspector.show('properties');sync();$('qisi-image-width')?.focus();}
},true);
document.addEventListener('keydown',e=>{
 if(!api||e.isComposing||$('modal').open)return;
 if(themeOpen){if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();closeThemes();$('qisi-table-style-trigger')?.focus();return;}if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){const options=[...pop.querySelectorAll('[role=option]')],at=options.indexOf(document.activeElement),next=e.key==='Home'?0:e.key==='End'?options.length-1:Math.max(0,Math.min(options.length-1,at+(e.key==='ArrowDown'?1:-1)));e.preventDefault();e.stopImmediatePropagation();options[next]?.focus({preventScroll:true});options[next]?.scrollIntoView({block:'nearest'});return;}if(e.key==='Tab'||e.key==='F4')closeThemes();}
 const typing=e.target.isContentEditable||/INPUT|TEXTAREA|SELECT/.test(e.target.tagName||'');if(typing)return;
 const onStage=e.target===$('canvas')||e.target===document.body||!!e.target.closest('#canvas');
 if(onStage&&['Delete','Backspace'].includes(e.key)&&!e.ctrlKey&&!e.metaKey&&ids().length===1&&current()){e.preventDefault();e.stopImmediatePropagation();removeMedia();}
},true);
window.addEventListener('qisi-undo',()=>{clearTimeout(sourceTimer);sourceTimer=null;drafts.clear();});
window.addEventListener('load',()=>{
 pop=document.createElement('div');pop.id='qisi-table-style-popover';pop.className='visual-picker-popover qisi-table-style-popover';pop.setAttribute('role','listbox');pop.setAttribute('aria-label','表格风格');pop.hidden=true;$('inspector-dock').append(pop);
 const input=document.createElement('input');input.type='file';input.id='qisi-media-file';input.accept='image/png,image/jpeg,image/webp';input.hidden=true;document.body.append(input);
 const o=new MutationObserver(schedule);o.observe($('appearance-content'),{childList:true,subtree:true});o.observe($('inspector-content-pane'),{childList:true,subtree:true});o.observe($('inspector-dock'),{attributes:true,attributeFilter:['data-mode','class']});o.observe($('nodes'),{childList:true});
 $('inspector-dock').addEventListener('scroll',e=>{if(themeOpen&&!pop.contains(e.target))closeThemes();},{capture:true,passive:true});window.addEventListener('blur',closeThemes);window.addEventListener('resize',()=>{positionThemes();schedule();});
 sync();
},{once:true});
window.addEventListener('beforeunload',e=>{if(drafts.size){e.preventDefault();e.returnValue='';}});
})();
