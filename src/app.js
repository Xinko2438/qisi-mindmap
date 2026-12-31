/* 枝间 workbench: local-first, no external scripts or network requests. */
(()=>{
'use strict';
const C=window.ZCore,V=window.ZVisual,G=window.ZGraphics,S=window.ZSelectionCore,I=window.ZInline,$=id=>document.getElementById(id),NS='http://www.w3.org/2000/svg';
const PORTABLE_TEMPLATE='<!doctype html>\n'+document.documentElement.outerHTML;
const seed=C.validateLibrary(JSON.parse($('seed').textContent));
const STORAGE_KEY='zhijian:v1:'+seed.libraryId,INSTANCE=C.uid('window');
let lib=C.clone(seed),lastRevision='',rawBroken='',bootWarning='',storageBlocked=false;
try{const raw=localStorage.getItem(STORAGE_KEY);if(raw){try{lib=C.validateLibrary(JSON.parse(raw));lastRevision=lib.revision;}catch(err){rawBroken=raw;storageBlocked=true;bootWarning='浏览器记录未能读取，已暂停写入。';try{const old=localStorage.getItem(STORAGE_KEY+':previous');if(old)lib=C.validateLibrary(JSON.parse(old));}catch{}}}}catch{bootWarning='当前浏览器不允许本地存储，请使用“保存文件”保留内容。';}
const state={sel:null,selectionVisible:true,focus:null,layout:null,tab:'outline',query:'',matches:new Set(),sidebar:false,mini:false,multiSelection:new Set(),detail:null,noteMode:'preview',showRelations:true,linkFrom:null,pointer:null,pinch:null,touches:new Map(),space:false,editing:null,clipboard:null,histories:new Map(),dirty:false,conflict:false,fileHandle:null,fileWriting:false,filePending:false,fileError:false,saveTimer:null,viewTimer:null,lastContextDrag:0,miniTransform:null,lastSnapshot:0,loading:true};
let appearanceUI=null,dragUI=null,workspaceUI=null,relationUI=null,contentUI=null,inspectorUI=null,selectionUI=null,inlineUI=null,stageUI=null,visualUI=null;const navigation=new Map();
const fileSession=new window.ZFiles.FileSession();
 function map(){return lib.maps.find(m=>m.id===lib.activeId)||lib.maps[0];}
function history(){if(!state.histories.has(map().id))state.histories.set(map().id,{undo:[],redo:[],group:null,at:0});return state.histories.get(map().id);}
const icon=(id,cls='')=>`<svg class="icon ${cls}"><use href="#i-${id}"/></svg>`;
const element=(tag,attrs={},text)=>{const e=document.createElementNS(NS,tag);for(const[k,v]of Object.entries(attrs))e.setAttribute(k,String(v));if(text!=null)e.textContent=text;return e;};
function toast(message,error=false,action){const e=document.createElement('div');e.className='toast'+(error?' error':'');const t=document.createElement('span');t.textContent=message;e.append(t);if(action){const b=document.createElement('button');b.textContent=action.label;b.onclick=()=>{action.fn();e.remove();};e.append(b);}$('toasts').append(e);setTimeout(()=>e.remove(),error?8500:4500);}
function status(text,warning=false){$('save-status').textContent=text;$('save-status').classList.toggle('warning',warning);}
function snapshot(reason='自动快照',force=false,m=map()){
 const time=Date.now();if(!force&&time-state.lastSnapshot<120000)return;state.lastSnapshot=time;
 lib.snapshots.push({id:C.uid('snap'),time:new Date().toISOString(),reason,map:C.clone(m)});lib.snapshots=lib.snapshots.slice(-8);
}
function scheduleSave(){state.dirty=true;status(state.conflict?'另一个窗口已更新':storageBlocked?'写入已暂停':state.fileError?'文件未同步 · 请保留备份':'尚未保存',state.conflict||storageBlocked||state.fileError);clearTimeout(state.saveTimer);state.saveTimer=setTimeout(saveLocal,350);}
function setConflict(){state.conflict=true;clearTimeout(state.saveTimer);$('conflict-banner').hidden=false;status('保存冲突：写入已暂停',true);}
function saveLocal(){
 if(state.documentSync?.composing)return false;
 clearTimeout(state.saveTimer);if(state.loading||!state.dirty||state.conflict||storageBlocked)return false;
 let old=null;try{
  old=localStorage.getItem(STORAGE_KEY);if(old===null&&lastRevision){setConflict();return false;}if(old){let remote;try{remote=JSON.parse(old);}catch{throw Error('存储记录异常，请先备份。');}if(String(remote.revision||'')!==lastRevision&&remote.writer!==INSTANCE){setConflict();return false;}}
  lib.revision=C.uid('rev');lib.writer=INSTANCE;lib.updatedAt=new Date().toISOString();const text=C.serializeLibrary(lib);
  if(text.length>4000000)throw Error('图片或资料超过浏览器暂存预算，请下载 JSON 或便携 HTML 保留最新内容。');
  localStorage.setItem(STORAGE_KEY,text);lastRevision=lib.revision;state.dirty=false;state.storageErrorShown=false;
  if(old){try{localStorage.setItem(STORAGE_KEY+':previous',old);}catch{}}
  status(state.fileHandle?'浏览器已保存 · 正在同步文件':'已保存在此浏览器');
  if(state.fileHandle){state.filePending=true;writeFile();}return true;
 }catch(err){status('浏览器保存失败 · 请保存文件',true);if(!state.storageErrorShown){state.storageErrorShown=true;toast('浏览器保存失败：'+err.message,true,{label:'导出备份',fn:()=>exportJSON()});}if(state.fileHandle){state.filePending=true;writeFile();}return false;}
}
async function writeFile(){
 if(state.fileWriting||!state.fileHandle||state.conflict)return;if(fileSession.blocked){state.filePending=false;state.fileError=true;status('外部文件有变化 · 同步已暂停',true);return;}state.fileWriting=true;const handle=state.fileHandle;
 try{while(state.filePending&&state.fileHandle===handle&&!state.conflict){state.filePending=false;const revision=lib.revision;await fileSession.write(C.serializeLibrary(lib,2));state.fileError=false;if(revision===lib.revision&&!state.dirty)status('已同步到本地文件');}}
 catch(err){const alreadyShown=state.fileError;state.fileError=true;status(state.dirty?'文件与浏览器保存均未完成':'文件同步失败 · 浏览器记录仍保留',true);if(!alreadyShown)toast('文件未能写入：'+err.message,true,{label:'下载备份',fn:()=>exportJSON()});}
 finally{state.fileWriting=false;}
}
function download(content,name,mime){const url=URL.createObjectURL(content instanceof Blob?content:new Blob([content],{type:mime}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);}
function filename(title=map().title){return title.replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').slice(0,90).replace(/[. ]+$/,'')||'枝间导图';}
function exportJSON(){finishEdit();download(C.serializeLibrary(lib,2),'栖思-整库-'+lib.maps.length+'张.zhijian.json','application/json;charset=utf-8');toast('已导出完整资料库：导图、备注、外观、模板、关系线和快照。');}
async function saveDocument(asNew=false){inspectorUI?.flush();
 finishEdit();if(state.viewTimer){clearTimeout(state.viewTimer);state.viewTimer=null;state.dirty=true;}saveLocal();if(state.conflict){exportJSON();return;}
 if(state.fileWriting){toast('文件正在同步，请稍后。');return;}
 if(state.fileHandle&&!asNew){state.filePending=true;await writeFile();if(fileSession.blocked)toast('外部文件有变化。请从导出菜单下载备份、另存为或解除绑定。',true);return;}
 if(typeof window.showSaveFilePicker==='function'&&window.isSecureContext){try{const handle=await window.showSaveFilePicker({suggestedName:'栖思-整库-'+lib.maps.length+'张.zhijian.json',types:[{description:'枝间资料库',accept:{'application/json':['.json']}}]});await fileSession.bind(handle);state.fileHandle=handle;state.fileError=false;state.filePending=true;await writeFile();if(!state.fileError)toast('文件已保存；本页打开期间会自动同步后续修改。');return;}catch(err){if(err.name==='AbortError')return;fileSession.detach();state.fileHandle=null;state.filePending=false;state.fileError=false;}}
 exportJSON();
}
function sameAssetSources(a,b){
 const sources=map=>{const found=new Set();for(const n of Object.values(map.nodes||{})){for(const image of n.images||[])found.add(image.src);for(const image of n.inlineImages||[])found.add(image.src);}return found;};
 const before=sources(a),after=sources(b);return before.size===after.size&&[...before].every(src=>after.has(src));
}
function commit(fn,label='编辑',{group=null,render=true}={}){
 visualUI?.cancel();
 if(state.conflict){toast('存在另一窗口的更新。请先选择加载，或将当前编辑另存为副本。',true);return false;}
 const m=map(),before=C.clone(m),oldSel=state.sel;
 try{fn(m);m.title=C.label(m.nodes[m.rootId],'未命名导图');C.validateMap(m);if(!sameAssetSources(before,m))window.ZContent.budget({...lib,snapshots:lib.snapshots.concat({map:before}).slice(-8)});if(lib.maps.reduce((s,x)=>s+Object.keys(x.nodes).length,0)>C.LIMITS.totalNodes)throw Error('资料库节点总数已达上限。');}catch(err){lib.maps[lib.maps.findIndex(x=>x.id===m.id)]=before;state.sel=oldSel;toast(err.message,true);if(render)renderAll();return false;}
 if(JSON.stringify(m)===JSON.stringify(before))return false;
 const h=history(),now=Date.now();if(!group||h.group!==group||now-h.at>1200){h.undo.push({map:before,sel:oldSel,label});h.undo=h.undo.slice(-80);while(h.undo.length>1&&h.undo.reduce((s,x)=>s+JSON.stringify(x.map).length,0)>24000000)h.undo.shift();}h.group=group;h.at=now;h.redo=[];
 snapshot('编辑前自动快照',false,before);m.updatedAt=new Date().toISOString();scheduleSave();if(render)renderAll();else refreshStatus();return true;
}
function undo(redo=false){relationUI?.cancel();finishEdit();state.linkFrom=null;const h=history(),source=redo?h.redo:h.undo,target=redo?h.undo:h.redo;if(!source.length||state.conflict)return;
 if(state.allowHistory && !state.allowHistory(source.at(-1),redo))return;
 const entry=source.pop();target.push({map:C.clone(map()),sel:state.sel,label:entry.label});const idx=lib.maps.findIndex(x=>x.id===map().id);const camera={...map().view};lib.maps[idx]=entry.map;lib.maps[idx].view=camera;state.sel=entry.map.nodes[entry.sel]?entry.sel:entry.map.rootId;if(!state.relationId&&map().nodes[state.sel])state.selectionVisible=true;for(const id of [...state.multiSelection])if(!map().nodes[id])state.multiSelection.delete(id);if(state.multiSelection.size&&!state.multiSelection.has(state.sel))state.multiSelection.clear();h.group=null;if(state.focus&&!map().nodes[state.focus])state.focus=null;selectionUI?.syncValidity();window.dispatchEvent(new CustomEvent('qisi-undo'));scheduleSave();renderAll();if(state.detail?.type==='node')showDetail(state.sel);}
function select(id,{center=false,show=false}={}){inspectorUI?.flush();selectionUI?.single();relationUI?.deselect();if(!map().nodes[id])return;finishEdit();state.sel=id;state.selectionVisible=true;inspectorUI?.selectionChanged();if(center)reveal(id);renderMap();if(!workspaceUI?.syncTreeSelection())renderSidebar();refreshStatus();if(show||state.detail?.type==='node')showDetail(id);if(center)centerSelection();}
// A search hit may be behind several folds. Open its path only for
// rendering; the editor model, snapshots, undo and exports keep their flags.
const temporaryPath=new Set();
function displayMap(m=map()){
 if(!temporaryPath.size)return m;
 const nodes={...m.nodes};
 for(const id of temporaryPath)if(nodes[id]?.collapsed)nodes[id]={...nodes[id],collapsed:false};
 return {...m,nodes};
}
function reveal(id){
 const m=map();
 if(state.focus&&!C.descendants(m,state.focus).includes(id))state.focus=null;
 temporaryPath.clear();
 for(let p=C.parentOf(m,id);p;p=C.parentOf(m,p.id))if(p.collapsed)temporaryPath.add(p.id);
 renderMap();
}
function locate(mapId,nodeId){
 if(!lib.maps.find(m=>m.id===mapId)?.nodes[nodeId])return toast('这项内容已变化，请重新查找。',true);
 const query=state.tab==='library'?state.query:'';
 if(mapId!==lib.activeId&&!switchMap(mapId))return;
 if(query){state.query=query;$('search').value=query;}
 select(nodeId,{center:true,show:true});
}
let composing=false;
window.addEventListener('compositionstart',()=>{composing=true;},true);
window.addEventListener('compositionend',()=>{composing=false;},true);
function handoffBlocked(){
 return composing||state.documentSync?.composing||state.inlineBusy||state.pastePending||state.contentBusy;
}
function guardNavigation(e){
 if(!e.target.closest?.('[data-map],[data-map-menu],[data-map-id][data-node-id],[data-v2-nav]'))return;
 if(handoffBlocked()){
  e.preventDefault();e.stopImmediatePropagation();
  if(e.type==='click')toast('请先完成当前输入或粘贴。');
 }else if(e.type==='pointerdown'&&state.editing){
  // finishEdit renders a new list. Keep the intended button alive until
  // click, where switchMap() finishes the input on the original map.
  e.preventDefault();e.stopPropagation();
 }
}
window.addEventListener('pointerdown',guardNavigation,true);
window.addEventListener('click',guardNavigation,true);
function switchMap(id){if(handoffBlocked()){toast('请先完成当前输入或粘贴。');return false;}inspectorUI?.flush();selectionUI?.clearMultiOnly();relationUI?.deselect();finishEdit();if(state.conflict||!lib.maps.some(m=>m.id===id))return;if(state.viewTimer){clearTimeout(state.viewTimer);state.viewTimer=null;state.dirty=true;}saveLocal();if(state.conflict)return;navigation.set(map().id,{sel:state.sel,focus:state.focus,selectionVisible:state.selectionVisible});temporaryPath.clear();state.switching=true;closeDetail();appearanceUI?.close();lib.activeId=id;const prior=navigation.get(id);state.sel=prior&&map().nodes[prior.sel]?prior.sel:map().rootId;state.selectionVisible=prior?prior.selectionVisible!==false:true;state.focus=prior&&map().nodes[prior.focus]?prior.focus:null;state.linkFrom=null;state.query='';$('search').value='';scheduleSave();renderAll();if(map().view.x===0&&map().view.y===0)fit();else applyView();state.switching=false;return true;}
const measureCanvas=document.createElement('canvas'),measureContext=measureCanvas.getContext('2d');
function measure(text,size,depth,stack,weight=400){measureContext.font=`${weight} ${size}px ${stack||V.FONTS[depth<=1?'serif':'sans']}`;return measureContext.measureText(text).width;}
function getLayout(all=false,m=displayMap()){const l=C.layout(m,{focusId:state.focus,measure,expandAll:all});l.bounds=window.ZRelations.bounds(map(),l,state.showRelations);return l;}
function nodeSelected(id){return !state.relationId&&(state.multiSelection?.size>1?state.multiSelection.has(id):state.selectionVisible&&state.sel===id);}
function renderMap(){
 visualUI?.cancel();stageUI?.invalidate();
 const m=displayMap();if(!m.nodes[state.sel])state.sel=m.rootId;if(state.focus&&!m.nodes[state.focus])state.focus=null;
 const l=state.layout=getLayout(false,m),priorSelection=state.sel;while(!l.byId[state.sel]&&C.parentOf(m,state.sel))state.sel=C.parentOf(m,state.sel).id;if(state.sel!==priorSelection)renderSidebar();
 $('edges').innerHTML=l.edges.map(e=>G.edgeMarkup(m,l.byId[e.from],l.byId[e.to])).join('');
 $('nodes').innerHTML=l.nodes.map(b=>G.nodeMarkup(m,b,{selected:nodeSelected(b.id),match:state.matches.has(b.id)})).join('');
 renderRelations();applyView();$('focus-crumb').hidden=!state.focus;$('focus-label').textContent=state.focus?m.nodes[state.focus].title:'';$('canvas').classList.toggle('linking',!!state.linkFrom);$('mode-hint').hidden=!state.linkFrom;$('mode-hint').textContent=state.linkFrom?'点击目标节点建立关系 · 点击空白 / 右键 / Esc 取消':'';refreshStatus();appearanceUI?.refresh();inspectorUI?.sync();stageUI?.sync();visualUI?.sync();
}

function paintTransient(m,editingId=null){
 m=displayMap(m);
 const l=C.layout(m,{focusId:state.focus,measure}),R=window.ZRelations,v=map().view;
 $('edges').innerHTML=l.edges.map(e=>G.edgeMarkup(m,l.byId[e.from],l.byId[e.to])).join('');
 $('nodes').innerHTML=l.nodes.map(b=>G.nodeMarkup(m,b,{selected:nodeSelected(b.id),match:state.matches.has(b.id)})).join('');
 if(editingId)$('nodes').querySelector('[data-id="'+CSS.escape(editingId)+'"]')?.classList.add('editing-proxy');
 $('relation-overlay').innerHTML='';const rels=state.showRelations?m.relations.filter(r=>l.byId[r.from]&&l.byId[r.to]):[],$bg=V.normalizeAppearance(m.appearance).background;$('relation-lines').innerHTML=rels.map(r=>R.markup(r,R.geometry(r,l.byId[r.from],l.byId[r.to]),{background:$bg,hideLabel:true})).join('');$('relation-labels').innerHTML=rels.map(r=>R.labelMarkup(r,R.geometry(r,l.byId[r.from],l.byId[r.to]),{background:$bg})).join('');
 const appearance=V.normalizeAppearance(m.appearance);$('canvas-area').style.setProperty('--canvas',appearance.background);
 $('canvas-backdrop').innerHTML=G.backgroundMarkup(m,{x:0,y:0,w:'100%',h:'100%'},'canvas-pattern',`translate(${v.x},${v.y}) scale(${v.k})`);
 return l;
}
// Layout hover uses a display-only camera; it must never change map().view or save state.
function fitPreview(m,l){
 const r=workArea(),b=window.ZRelations.bounds(m,l,state.showRelations);
 if(!b||![b.x,b.y,b.w,b.h,r.left,r.top,r.width,r.height].every(Number.isFinite)||b.w<=0||b.h<=0)return;
 const k=Math.min(1.05,Math.max(.08,Math.min((r.width-16)/b.w,(r.height-16)/b.h)));
 const v={k,x:r.left+r.width/2-(b.x+b.w/2)*k,y:r.top+r.height/2-(b.y+b.h/2)*k};
 $('world').setAttribute('transform',`translate(${v.x},${v.y}) scale(${v.k})`);
 $('canvas-backdrop').innerHTML=G.backgroundMarkup(m,{x:0,y:0,w:'100%',h:'100%'},'canvas-pattern',`translate(${v.x},${v.y}) scale(${v.k})`);
 $('zoom-label').textContent=Math.round(v.k*100)+'%';
}
function restorePreviewView(){const v=map().view;$('world').setAttribute('transform',`translate(${v.x},${v.y}) scale(${v.k})`);$('zoom-label').textContent=Math.round(v.k*100)+'%';}
function renderRelations(){relationUI?.render();}
function applyView(){const v=map().view,a=V.normalizeAppearance(map().appearance);$('canvas-area').style.setProperty('--canvas',a.background);$('canvas-backdrop').innerHTML=G.backgroundMarkup(map(),{x:0,y:0,w:'100%',h:'100%'},'canvas-pattern',`translate(${v.x},${v.y}) scale(${v.k})`);$('world').setAttribute('transform',`translate(${v.x},${v.y}) scale(${v.k})`);$('zoom-label').textContent=Math.round(v.k*100)+'%';drawMini();stageUI?.sync();relationUI?.syncEditor?.();stageUI?.refreshPreviewView();}
function viewChanged(){clearTimeout(state.viewTimer);state.viewTimer=setTimeout(()=>{state.viewTimer=null;scheduleSave();},250);}
function setView(v,save=true){map().view={x:v.x,y:v.y,k:Math.max(.08,Math.min(3,v.k))};applyView();if(save)viewChanged();}
function workArea(){const r=$('canvas').getBoundingClientRect();return workspaceUI?.visibleArea()||window.ZWorkspace.area(r.width,r.height);}
function fit(){if(!state.layout)return;finishEdit();inspectorUI?.beforeFit?.();const r=workArea(),b=state.layout.bounds;const k=Math.min(1.05,Math.max(.08,Math.min((r.width-16)/b.w,(r.height-16)/b.h)));setView({k,x:r.left+r.width/2-(b.x+b.w/2)*k,y:r.top+r.height/2-(b.y+b.h/2)*k});}
function zoom(factor,x,y){const r=$('canvas').getBoundingClientRect(),v=map().view;if(x==null){x=r.width/2;y=r.height/2;}const k=Math.max(.08,Math.min(3,v.k*factor));setView({x:x-(x-v.x)/v.k*k,y:y-(y-v.y)/v.k*k,k});if(state.editing)inlineUI?.resize();}
function centerSelection(){const b=state.layout?.byId[state.sel];if(!b)return;const r=workArea(),v=map().view;setView({x:r.left+r.width/2-(b.x+b.w/2)*v.k,y:r.top+r.height/2-(b.y+b.h/2)*v.k,k:v.k});}
function ensureSelectionVisible(){
 const b=state.layout?.byId[state.sel];if(!b)return;const r=canvas.getBoundingClientRect(),v=map().view;
 const {left,right,top,bottom}=workArea();
 
 const x=v.x+b.x*v.k,y=v.y+b.y*v.k,w=b.w*v.k,h=b.h*v.k;
 const dx=w>right-left?(left+right-w)/2-x:x<left?left-x:x+w>right?right-x-w:0;
 const dy=h>bottom-top?(top+bottom-h)/2-y:y<top?top-y:y+h>bottom?bottom-y-h:0;
 if(Math.abs(dx)>.1||Math.abs(dy)>.1)setView({...v,x:v.x+dx,y:v.y+dy},false);
}
function drawMini(){if(!state.mini||!state.layout)return;const svg=$('minimap'),l=state.layout,b=l.bounds;svg.replaceChildren();const k=Math.min(160/b.w,86/b.h),ox=87-(b.x+b.w/2)*k,oy=50-(b.y+b.h/2)*k;state.miniTransform={k,ox,oy};for(const n of l.nodes)svg.append(element('rect',{x:ox+n.x*k,y:oy+n.y*k,width:Math.max(2,n.w*k),height:Math.max(2,n.h*k),rx:.8,fill:n.color,opacity:nodeSelected(n.id)?.8:.26}));const r=$('canvas').getBoundingClientRect(),v=map().view;svg.append(element('rect',{x:ox-v.x/v.k*k,y:oy-v.y/v.k*k,width:r.width/v.k*k,height:r.height/v.k*k,fill:'#a7bfdb','fill-opacity':.05,stroke:'#9bb4d0','stroke-width':1}));}
function miniNavigate(e){if(!state.miniTransform)return;const r=$('minimap').getBoundingClientRect(),t=state.miniTransform;const x=((e.clientX-r.left)/r.width*174-t.ox)/t.k,y=((e.clientY-r.top)/r.height*100-t.oy)/t.k;const c=$('canvas').getBoundingClientRect(),v=map().view;setView({x:c.width/2-x*v.k,y:c.height/2-y*v.k,k:v.k});}
function renderSidebar(){
 workspaceUI?.searchMeta();if(workspaceUI?.library())return;
 const m=displayMap(),query=state.query.trim().toLocaleLowerCase(),scroll=$('sidebar-scroll').scrollTop;const matches=new Set();
 if(query){for(const n of Object.values(m.nodes))if(C.searchText(n).toLocaleLowerCase().includes(query))matches.add(n.id);}
 state.matches=matches;$('outline').hidden=!!query||state.tab!=='outline';$('search-results').hidden=!query;$('library-list').hidden=!!query||state.tab!=='library';$('sidebar-label').textContent=query?`${matches.size} 个结果`:state.tab==='outline'?'当前导图':'我的导图';
 $('tab-outline').classList.toggle('active',state.tab==='outline');$('tab-library').classList.toggle('active',state.tab==='library');$('tab-outline').setAttribute('aria-selected',String(state.tab==='outline'));$('tab-library').setAttribute('aria-selected',String(state.tab==='library'));
 if(query){const box=$('search-results');box.replaceChildren();for(const id of [...matches].slice(0,100)){const n=m.nodes[id],b=document.createElement('button');b.className='search-item';b.dataset.searchId=id;const strong=document.createElement('strong');strong.textContent=n.title;const p=document.createElement('p');const pos=n.note.toLowerCase().indexOf(query);p.textContent=n.note?n.note.slice(Math.max(0,pos-15),Math.max(0,pos-15)+90).replace(/\n/g,' '):'标题匹配';b.append(strong,p);box.append(b);}if(!matches.size)box.innerHTML='<p class="empty-text">没有找到匹配的内容</p>';}
 if(state.tab==='outline'&&!query){let html='';function visit(id,d){const n=m.nodes[id];html+=`<div class="outline-row ${nodeSelected(id)?'selected':''} ${d===0?'root-row':''}" data-outline="${C.esc(id)}" role="treeitem" tabindex="${id===state.sel?0:-1}" ${n.children.length?`aria-expanded="${!n.collapsed}"`:""} aria-level="${d+1}" aria-selected="${nodeSelected(id)}" style="padding-left:${6+Math.min(d,10)*13}px"><button class="tree-toggle" tabindex="-1" data-tree-fold="${C.esc(id)}" aria-label="${n.collapsed?'展开':'收起'}" ${n.children.length?'':'disabled'}>${n.children.length?n.collapsed?'›':'⌄':''}</button><span class="outline-label" title="${C.esc(C.label(n))}">${C.esc(C.label(n))}</span>${n.note?'<span class="note-mark">≡</span>':''}</div>`;if(!n.collapsed||C.isRoot(m,id))n.children.forEach(k=>visit(k,d+1));}C.rootIds(m).forEach(id=>visit(id,0));$('outline').innerHTML=html;}
 if(state.tab==='library'&&!query){$('library-list').innerHTML=lib.maps.map(m=>`<div class="library-card ${m.id===lib.activeId?'active':''}" data-map="${m.id}"><div class="lib-info"><strong>${C.esc(m.title)}</strong><small>${Object.keys(m.nodes).length} 个节点 · ${dateText(m.updatedAt)}</small></div><button class="icon-button" data-map-menu="${m.id}" aria-label="导图操作">${icon('more')}</button></div>`).join('');}
 $('sidebar-scroll').scrollTop=scroll;$('docs-count').textContent=lib.docs.length;
}
function dateText(s){const d=new Date(s);return isNaN(d)?'未记录':new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(d);}
function refreshStatus(){const m=map(),h=history();$('document-title').textContent=m.title;document.title=m.title+' · 思维导图工作台';$('undo-btn').disabled=!h.undo.length||state.conflict;$('redo-btn').disabled=!h.redo.length||state.conflict;$('node-stats').textContent=Object.keys(m.nodes).length+' 个节点 · '+(state.layout?.nodes.length||0)+' 个可见';const count=state.multiSelection?.size>1?state.multiSelection.size:(state.selectionVisible?1:0);$('selection-status').textContent=count>1?'已选中 '+count+' 个节点':count===1?'选中：'+(m.nodes[state.sel]?C.label(m.nodes[state.sel]):''):'未选中节点';}
function renderAll(){renderSidebar();renderMap();$('sidebar').hidden=!state.sidebar;$('show-sidebar').hidden=state.sidebar;$('minimap-wrap').hidden=!state.mini;$('show-minimap').hidden=state.mini;refreshStatus();}
function toggleNode(id){if(C.isRoot(map(),id))return;if(temporaryPath.has(id)){temporaryPath.clear();renderAll();return;}commit(m=>{if(m.nodes[id].children.length)m.nodes[id].collapsed=!m.nodes[id].collapsed;},'展开 / 收起');}
function setDepth(level){finishEdit();temporaryPath.clear();commit(m=>{for(const n of Object.values(m.nodes)){n.collapsed=!C.isRoot(m,n.id)&&level!==Infinity&&C.depthOf(m,n.id)>=level; }},'调整展开层级');fit();}
function startEdit(id=state.sel){finishEdit();if(!map().nodes[id])return;select(id);reveal(id);const n=map().nodes[id],b=state.layout.byId[id],v=map().view,r=$('canvas').getBoundingClientRect();if(!b)return;state.editing={id,original:I.validate(n)};const input=$('inline-editor'),w=Math.min(Math.max(210,b.w),Math.min(820,r.width-16));input.style.width=w+'px';input.style.fontSize=Math.max(14,Math.min(36,b.size))+'px';input.style.left=Math.max(8,Math.min(r.width-w-8,v.x+(b.x+b.w/2)*v.k-w/2))+'px';input.style.top=Math.max(8,Math.min(r.height-140,v.y+b.y*v.k))+'px';inlineUI.open(n);inlineUI.resize();stageUI?.sync();}
function finishEdit(cancel=false){if(!state.editing)return;const {id,original}=state.editing;state.editing=null;const next=inlineUI.close();if(!cancel&&JSON.stringify(next)!==JSON.stringify(original))commit(m=>{if(!m.nodes[id])return;m.nodes[id].title=next.title;if(next.inlineImages)m.nodes[id].inlineImages=next.inlineImages;else delete m.nodes[id].inlineImages;},'编辑节点图文');else renderMap();}
function addChild(sibling=false){if(sibling&&C.isRoot(map(),state.sel)){const p=C.rootPoint(map(),state.sel);newIndependent({x:p.x+260,y:p.y+180});return;}finishEdit();const m=map();let parent=state.sel,index;const n=m.nodes[state.sel];if(sibling&&state.sel!==m.rootId){const p=C.parentOf(m,state.sel);parent=p.id;index=p.children.indexOf(state.sel)+1;}let id;const ok=commit(m=>{id=C.addNode(m,parent,'新节点',index);if(C.isRoot(m,parent)){const old=n.side;if(sibling&&old)m.nodes[id].side=old;}state.sel=id;},sibling?'添加同级':'添加子节点');if(ok){reveal(id);centerSelection();startEdit(id);}}
function duplicateNode(){if(C.isRoot(map(),state.sel)){duplicateRoot();return;}const id=state.sel,p=C.parentOf(map(),id),clip=C.copySubtree(map(),id);commit(m=>{state.sel=C.pasteSubtree(m,clip,p.id,p.children.indexOf(id)+1);},'复制分支');}
function deleteNode(){const id=state.sel;if(C.isRoot(map(),id)&&C.rootIds(map()).length===1){toast('最后一个主题保留；可以先新建其他主题。');return;}const count=C.descendants(map(),id).length;const run=()=>{if(state.focus&&C.descendants(map(),id).includes(state.focus))state.focus=null;commit(m=>{state.sel=C.removeNode(m,id);},'删除分支');closeDetail();toast('已删除 '+count+' 个节点。',false,{label:'撤销',fn:()=>undo()});};if(count>1)confirmDialog('删除这条分支？',`将删除“${C.esc(map().nodes[id].title)}”及其子节点，共 ${count} 个节点。可通过撤销恢复。`,run,'删除分支',true);else run();}
function deleteSelection(ids){const m=map(),top=S.topLevel(m,ids,C.parentOf);if(ids.length===1&&top.length===1){state.sel=top[0];state.selectionVisible=true;deleteNode();return;}const roots=new Set(C.rootIds(m)),rootCount=top.filter(id=>roots.has(id)).length;if(rootCount>=roots.size){toast('批量删除必须至少保留一个独立主题。',true);return;}const all=new Set();for(const id of top)for(const k of C.descendants(m,id))all.add(k);const primary=state.sel,previous=[...ids];const run=()=>{state.multiSelection.clear();state.selectionVisible=false;const ok=commit(d=>{for(const id of top)if(d.nodes[id])C.removeNode(d,id);},'批量删除节点');if(!ok){selectionUI?.apply(previous,primary);return;}closeDetail();toast('已删除 '+all.size+' 个节点，可用 Ctrl Z 撤销。');};confirmDialog('删除选中的节点？','将删除 '+top.length+' 个顶层选择及其子分支，共 '+all.size+' 个节点。此操作可撤销。',run,'批量删除',true);}
function applySelectionUI(){inspectorUI?.selectionChanged();renderMap();if(!workspaceUI?.syncTreeSelection())renderSidebar();refreshStatus();}
function newIndependent(point){inspectorUI?.flush();finishEdit();state.focus=null;if(!point){const a=workArea(),v=map().view;point={x:((a.left+a.right)/2-v.x)/v.k,y:((a.top+a.bottom)/2-v.y)/v.k};const roots=C.rootIds(map());while(roots.some(id=>{const p=C.rootPoint(map(),id);return Math.hypot(p.x-point.x,p.y-point.y)<180;}))point={x:point.x+260,y:point.y+130};}let id;if(commit(m=>{id=C.addRoot(m,'新主题',point);state.sel=id;state.selectionVisible=true;},'新建独立主题')){select(id);startEdit(id);}}
function detachSelection(){if(!state.selectionVisible)return;const b=state.layout.byId[state.sel];if(!b||C.isRoot(map(),state.sel))return;const id=state.sel;commit(m=>C.detachRoot(m,id,{x:b.x+b.w/2,y:b.y+b.h/2}),'分离为独立主题');select(id);}
function duplicateRoot(){const id=state.sel,m=map(),clip=C.copySubtree(m,id),p=C.rootPoint(m,id);let created;if(commit(d=>{const holder=C.addRoot(d,d.nodes[id].title,{x:p.x+280,y:p.y+180}),child=C.pasteSubtree(d,clip,holder),n=d.nodes[child];d.nodes[holder]={...n,id:holder};delete d.nodes[child];for(const r of d.relations){if(r.from===child)r.from=holder;if(r.to===child)r.to=holder;}created=holder;},'复制独立主题'))select(created,{center:true});}
function arrangeRoots(){state.focus=null;const m=map(),l=C.layout(m,{measure});let x=0;commit(d=>{for(const id of C.rootIds(d)){if(d.nodes[id]?.summaryOf)continue;const tree=l.nodes.filter(b=>C.rootOf(d,b.id)===id),left=Math.min(...tree.map(b=>b.x)),right=Math.max(...tree.map(b=>b.x+b.w)),p=C.rootPoint(d,id);C.setRootPoint(d,id,{x:x+p.x-left,y:0});x+=right-left+120;}},'整理独立主题');fit();}
function reorder(delta){const id=state.sel,p=C.parentOf(map(),id);if(!p)return;const i=p.children.indexOf(id),j=i+delta;if(j<0||j>=p.children.length)return;commit(()=>{[p.children[i],p.children[j]]=[p.children[j],p.children[i]];},'调整顺序');}
function indent(out=false){const id=state.sel,p=C.parentOf(map(),id);if(!p)return;if(out){const grand=C.parentOf(map(),p.id);if(grand)commit(m=>C.moveNode(m,id,grand.id,grand.children.indexOf(p.id)+1),'提升层级');}else{const i=p.children.indexOf(id);if(i>0)commit(m=>C.moveNode(m,id,p.children[i-1]),'降低层级');}}
function closeDetail(){workspaceUI?.captureNote();state.detail=null;$('detail-panel').hidden=true;workspaceUI?.panelChanged();}
function showDetail(id,mode){if(inspectorUI&&!inspectorUI.isRouting()){inspectorUI.showNotes(mode||'edit',mode==='edit');return;}relationUI?.closePanel();workspaceUI?.captureNote();if(appearanceUI?.isOpen())appearanceUI.close();const n=map().nodes[id];if(!n)return;const changed=state.detail?.id!==id||state.detail?.type!=='node';state.detail={type:'node',id};if(mode)state.noteMode=mode;else if(changed)state.noteMode=n.note?'preview':'edit';$('detail-panel').hidden=false;$('detail-kicker').textContent='节点详情';
 const color=n.color||state.layout?.byId[id]?.color||'#6489b9';const top=C.isRoot(map(),C.parentOf(map(),id)?.id);const colors=['#6489b9','#648f81','#7098a4','#a59065','#9885a3','#7e8a77'];
 $('detail-content').innerHTML=`<h2 class="detail-title">${C.esc(C.label(n))}</h2><div class="note-tabs"><button class="note-tab ${state.noteMode==='preview'?'active':''}" data-action="note-preview">阅读</button><button class="note-tab ${state.noteMode==='edit'?'active':''}" data-action="note-edit">编辑备注</button><span class="note-length">Markdown</span></div>${state.noteMode==='edit'?`<textarea id="note-editor" class="note-editor" maxlength="100000" placeholder="把详细说明放在这里，主图只保留结构。" aria-label="编辑节点备注" spellcheck="false">${C.esc(n.note)}</textarea>`:`<div class="markdown" id="note-preview">${C.renderMarkdown(n.note)}</div>`}<div class="property-section"><div class="property-row"><span>节点标记</span><select id="node-mark" aria-label="节点标记">${[['','无'],['todo','待办'],['done','完成'],['star','重点']].map(([v,t])=>`<option value="${v}" ${n.mark===v?'selected':''}>${t}</option>`).join('')}</select></div><div class="property-row"><span>分支颜色</span><div class="swatches">${colors.map(c=>`<button class="swatch ${color===c?'selected':''}" data-color="${c}" style="background:${c}" aria-label="设置颜色 ${c}"></button>`).join('')}<button class="text-button" data-action="reset-color">继承</button></div></div><div class="property-row"><span>字号</span><select id="node-font" aria-label="节点字号"><option value="">自动</option>${Array.from({length:39},(_,i)=>i+10).map(s=>`<option value="${s}" ${n.fontSize===s?'selected':''}>${s} px</option>`).join('')}</select></div>${top?`<div class="property-row"><span>分支方向</span><select id="node-side" aria-label="分支方向"><option value="">自动</option><option value="left" ${n.side==='left'?'selected':''}>左侧</option><option value="right" ${n.side==='right'?'selected':''}>右侧</option></select></div>`:''}<div class="property-row"><span>${n.children.length} 个直接子节点</span><button class="text-button" data-action="link-node">建立关系线</button></div></div>`;
 workspaceUI?.decorateNote(id);workspaceUI?.panelChanged(changed);
 if(state.noteMode==='edit')$('note-editor').addEventListener('input',e=>{const note=e.target.value,had=!!map().nodes[id].note;const ok=commit(m=>{if(m.nodes[id])m.nodes[id].note=note;},'编辑备注',{group:'note-'+id,render:false});if(!ok&&map().nodes[id].note!==note)e.target.value=map().nodes[id].note;workspaceUI?.noteEdited(id,map().nodes[id].note);if(had!==!!map().nodes[id].note){renderSidebar();renderMap();}});
 $('node-mark').addEventListener('change',e=>action(e.target.value?'mark-'+e.target.value:'mark-clear'));
 $('node-font').addEventListener('change',e=>{const v=Number(e.target.value);commit(m=>{if(v)m.nodes[id].fontSize=v;else delete m.nodes[id].fontSize;},'修改字号');});
 $('node-side')?.addEventListener('change',e=>{const v=e.target.value;commit(m=>{if(v)m.nodes[id].side=v;else delete m.nodes[id].side;},'更改方向');});
}
function showReference(id){if(inspectorUI&&!inspectorUI.isRouting()){inspectorUI.readReference(id);return;}relationUI?.closePanel();workspaceUI?.captureNote();if(appearanceUI?.isOpen())appearanceUI.close();const d=lib.docs.find(x=>x.id===id);if(!d)return;state.detail={type:'doc',id};$('detail-panel').hidden=false;$('detail-kicker').textContent='参考资料 · 原始整理，非本次更新核验';$('detail-content').innerHTML=`<h2 class="detail-title">${C.esc(d.title)}</h2><div class="markdown">${C.renderMarkdown(d.note)}</div>`;workspaceUI?.decorateNote(id,true);workspaceUI?.panelChanged(true);}
function dialog(title,body,buttons=[],kicker='枝间 / 工作台'){if(!$('modal').open)workspaceUI?.modalOpened();$('modal-title').textContent=title;$('modal-kicker').textContent=kicker;$('modal-body').innerHTML=body;$('modal-actions').replaceChildren();for(const spec of buttons){const b=document.createElement('button');b.className='button '+(spec.class||'');b.textContent=spec.label;b.addEventListener('click',()=>spec.run());$('modal-actions').append(b);}if(!$('modal').open)$('modal').showModal();}
function closeModal(){$('modal').close();}
function confirmDialog(title,body,fn,label='确定',danger=false){dialog(title,'<p>'+body+'</p>',[{label:'取消',run:closeModal},{label,class:danger?'danger':'primary',run:()=>{closeModal();fn();}}]);}
function promptDialog(title,value,fn,label='保存',note=''){dialog(title,`<input class="modal-input" id="prompt-input" maxlength="320" value="${C.esc(value)}" aria-label="${C.esc(title)}">${note?`<p class="modal-small">${note}</p>`:''}`,[{label:'取消',run:closeModal},{label,class:'primary',run:submit}]);const input=$('prompt-input');input.focus();input.select();function submit(){const v=input.value.trim();if(!v){input.focus();return;}closeModal();fn(v);}input.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();submit();}});}
function help(){const keys=[['调整节点宽度','拖动选中节点左右边缘'],['恢复自动宽度','双击宽度拖柄'],['样式试显','悬停预览，点击应用'],['选中即快速编辑 / 收起右栏','右侧属性 / F4'],['新建独立主题','双击空白 / Ctrl Enter'],['将分支独立成主题','Ctrl Alt Enter'],['图片 / 表格 / 备注 / 属性','I / T / N / A'],['移动独立主题 / 挂接','拖动 / Alt 拖到目标节点'],['图片 / 表格直接粘贴','选中节点后 Ctrl V'],['已有表格再粘贴','自动创建表格子节点，不覆盖原表'],['节点图片与 Markdown 表格','右键 / Ctrl K'],['图片快捷添加','粘贴截图 / 拖入图片'],['关系说明字号加减','选中关系线后 Ctrl = / Ctrl −'],['建立关系线 / 备注 / 外观 / 侧栏','R / N / A / B'],['节点右键菜单','Shift F10'],['关系线无需命名','选中起点，Ctrl L，再点击终点'],['调整关系线','圆点调头尾、方点调角度'],['自由放置端点','Alt 拖动端点到空白'],['关系线样式 / 删除','选中线条后 Enter / Delete'],['大纲导航 / 改标题','方向键 / F2'],['面板调宽 / 恢复宽度','拖动边缘 / 双击边缘'],['备注加粗 / 斜体','编辑中 Ctrl B / Ctrl I'],['选中节点字号加 / 减（画布焦点）','Ctrl = / Ctrl −'],['取消移动，不改变结构','Esc'],['画布、连线与节点样式','右键 / 菜单 / A'],['全库查找 / 命令','Ctrl K'],['结构模板 / 批量录入','总菜单 / 节点右键'],['拖动画布','右键拖动 / 空格＋左拖'],['缩放画布','滚轮 / 双指缩放'],['编辑标题','双击 / F2'],['新建子节点','Tab'],['新建同级节点','Enter'],['删除分支','Delete / Backspace'],['撤销 / 重做','Ctrl Z / Ctrl Shift Z'],['复制 / 粘贴分支','Ctrl C / Ctrl V'],['重复分支','Ctrl D'],['上移 / 下移','Alt ↑ / Alt ↓'],['降低 / 提升层级','Alt → / Alt ←'],['搜索标题与备注','Ctrl F'],['适合窗口 / 居中节点','1 / 2'],['保存资料库文件','Ctrl S'],['展开 / 收起','Space（不拖动时）'],['取消操作 / 返回全图','Esc']];dialog('使用与数据安全',`<div class="help-grid">${keys.map(([a,b])=>`<div class="help-row"><span>${a}</span><kbd>${b}</kbd></div>`).join('')}</div><h3 class="help-section-title">图片与表格</h3><p>节点右键“图片与表格”可上传本地图片或编辑 Markdown 表格，保存后直接显示在节点。PNG/JPEG/WebP 原图只读，内嵌副本会缩小并压缩，不上传服务器。截图可以粘贴，图片可拖到节点附加，拖到空白可新建图片子节点。每节点最多四图一表。表格支持表头与对齐，不含公式和合并单元格。资料库备份去重图像字节；较大的资料可能超过浏览器缓存容量，应保存独立 JSON 或便携 HTML。图片和表格需使用 0.7 编辑器，不用旧版回写新文件。</p><h3 class="help-section-title">阅读与整理</h3><p>切换导图保留各自缩放与位置。左侧大纲、备注和外观面板的边缘可拖动调宽，双击恢复；聚焦边缘后可用左右键调宽。导图库支持按标题、节点与备注筛选，排序只改变列表显示。备注支持层级定位、格式工具、独立阅读字号和展开阅读。点击顶部保存状态可查看浏览器暂存、绑定文件与备份的区别。</p><h3 class="help-section-title">调整结构</h3><p>左键拖动节点：放到另一个节点中央可成为它的子节点，放到顶部或底部可调整同级顺序。一级分支可拖到中心另一侧换边。画布会自动排版，不固定节点的自由坐标。</p><h3 class="help-section-title">保存不只靠浏览器缓存</h3><div class="info-box">普通编辑自动保存到当前浏览器的本地存储。清理浏览器数据、无痕窗口、移动 HTML 或更换浏览器，都可能使这份缓存不可用。请定期点击“保存文件”，或导出包含数据的便携 HTML。</div><p>浏览器允许文件选择时，选择的 JSON 文件会在本页打开期间自动同步；重新打开后需重新选择文件。否则“保存文件”会下载完整 JSON 备份。自动保存失败会显示警告，不会冒充已保存。</p><p>JSON 保留全部导图、备注、样式、关系线与最多 8 个快照。Markdown / OPML 用于交换树结构与备注，不包含样式和关系线。自动快照和本次会话的撤销历史是两回事。</p><h3 class="help-section-title">拖动与外观</h3><p>左键拖动节点时，原分支变淡，橙色插入条和连线示意将要插入的位置；松手才修改结构，Esc 或拖到画布外可以取消。靠近画布边缘会自动平移。插入条表示相对关系，节点的最终坐标由松手后的自动排版确定。</p><p>外观面板可以调背景、底纹、路径、线型、线宽与透明度，以及节点字色、字体、字号、填充和形状。节点样式可以应用到当前节点、整条分支或全图。Ctrl = / Ctrl − 在画布焦点调整当前节点，输入框中不拦截页面快捷键。字体是系统字体族，具体字形取决于本机字体。</p><p>外观随 JSON、模板和便携 HTML 保存，SVG/PNG 使用同一套样式。Markdown/OPML 主要交换结构，不保证保留外观。新版关系线几何与样式需要 0.6 编辑器，旧版会拒绝加载标记为 0.6 的资料。</p><h3 class="help-section-title">持续复用</h3><p>模板库提供五种结构，也可保存自己的导图为模板。Ctrl K 搜索全部导图和备注。节点菜单可批量录入缩进大纲；备注面板可以设置待办、完成、重点。自定义模板默认不带备注，勾选后分享前请检查隐私。</p><p>新增标记与模板需要 0.3 或更新编辑器保留；不要用旧版程序回写新版备份。文件在外部被修改后自动同步暂停，可以下载备份、另存为或解除绑定。没有跨设备同步，也不能保证规避所有外部程序同时写入的竞态。</p><h3 class="help-section-title">本地与兼容范围</h3><p>无需账号、安装或联网；页面不主动发送数据。备注里的外部链接只在你点击时打开。支持 JSON、Markdown、OPML 导入，不直接读取 XMind 专有文件。当前为单人工作台，不提供云同步或多人实时协作。</p><p class="modal-small">Mac 可用 Command 替代 Ctrl。建议使用桌面浏览器；快捷键在输入中文、编辑文字或打开对话框时不会抢走输入。</p>`,[{label:'知道了',class:'primary',run:closeModal}],'键盘、交互与存储边界');}
function references(){dialog('参考资料',`<p class="modal-small">保留上一版的完整资料。它们在备注中阅读，不额外展开为导图节点。</p><div class="reference-list">${lib.docs.map((d,i)=>`<button data-reference="${d.id}"><span>${String(i+1).padStart(2,'0')}</span>${C.esc(d.title)}</button>`).join('')}</div>`,[{label:'关闭',run:closeModal}],'资料 / '+lib.docs.length+' 份说明');}
function historyDialog(){const rows=[...lib.snapshots].reverse();dialog('版本与恢复',`<p class="modal-small">本地保留最近 8 个快照。首次修改、关键操作和手动保存快照会保留可恢复副本。</p><div>${rows.map(s=>`<div class="snapshot-row"><div class="snap-info"><strong>${C.esc(s.map.title)}</strong><small>${dateText(s.time)} · ${C.esc(s.reason)} · ${Object.keys(s.map.nodes).length} 个节点</small></div><button class="button" data-restore="${s.id}">恢复副本</button></div>`).join('')||'<p class="empty-text">尚无快照</p>'}</div>`,[{label:'现在创建快照',class:'restore-button',run:()=>{snapshot('手动快照',true);scheduleSave();historyDialog();toast('已创建快照。');}},{label:'关闭',run:closeModal}],'恢复不会覆盖当前导图');}
function restoreSnapshot(id){if(state.conflict){toast('请先处理另一窗口的更新。',true);return;}const s=lib.snapshots.find(x=>x.id===id);if(!s)return;if(lib.maps.length>=C.LIMITS.maps){toast('导图库已满，请先导出并整理。',true);return;}const m=C.clone(s.map);m.id=C.uid('map');I.suffix(m.nodes[m.rootId],' · 恢复');m.title=C.label(m.nodes[m.rootId],'未命名导图');m.updatedAt=new Date().toISOString();if(!appendMap(m))return;closeModal();switchMap(m.id);toast('快照已恢复为独立副本，原导图没有被覆盖。');}
function appendMap(m){try{
 const next=C.clone(lib);next.maps.push(m);
 const valid=C.validateLibrary(next);
 if(m.levelStyles&&!valid.maps.at(-1).levelStyles)throw Error('当前版本无法保留层级样式，请更新后再试。');
 lib=valid;return true;
}catch(e){toast(e.message,true);return false;}}
function newMap(){promptDialog('新建导图','未命名导图',async title=>{
 let style;
 try{style=await window.QisiStyleDefaults?.forNewMap?.();}
 catch{toast('暂时无法读取默认样式，请稍后再试。',true);return;}
 if(state.conflict){toast('请先处理另一窗口的更新。',true);return;}
 if(lib.maps.length>=C.LIMITS.maps){toast('最多保存 40 张导图。',true);return;}
 const m=C.newMap(title);
 if(style){
  m.layout=style.layout;
  m.appearance=C.clone(style.appearance);
  if(style.levelStyles)m.levelStyles=C.clone(style.levelStyles);
 }
 if(handoffBlocked()||state.editing){toast('请完成当前输入后再新建导图。');return;}
 if(!appendMap(m))return;
 workspaceUI?.resetSection();switchMap(m.id);state.tab='outline';renderAll();
},'创建');}
function renameMap(){const id=map().rootId;promptDialog('重命名导图',map().title,v=>{commit(m=>C.assignTitle(m.nodes[id],v),'重命名导图');});}
function duplicateMap(id){if(state.conflict)return;if(lib.maps.length>=C.LIMITS.maps){toast('导图库数量已达上限。',true);return;}const m=C.clone(lib.maps.find(m=>m.id===id));m.id=C.uid('map');I.suffix(m.nodes[m.rootId],' · 副本');m.title=C.label(m.nodes[m.rootId],'未命名导图');if(!appendMap(m))return;switchMap(m.id);toast('已复制导图。');}
function deleteMap(id){const m=lib.maps.find(m=>m.id===id);if(!m||state.conflict)return;confirmDialog('删除整张导图？',`“${C.esc(m.title)}”将从导图库移除，删除前会保留一个恢复快照。`,()=>{snapshot('删除导图前',true,m);const wasActive=lib.activeId===id;if(lib.maps.length===1)lib.maps.push(C.newMap());const next=wasActive?lib.maps.find(x=>x.id!==id).id:lib.activeId;if(wasActive)switchMap(next);lib.maps=lib.maps.filter(x=>x.id!==id);state.documentSync?.deleting(id);state.histories.delete(id);navigation.delete(id);scheduleSave();renderAll();},'删除导图',true);}
function linkNode(){relationUI.start();}
function createRelation(to,e){relationUI.createTo(to,e);}
function editRelation(id){selectionUI?.clearMultiOnly();relationUI.select(id);}
function openMenu(items,x,y){finishEdit();const menu=$('popup-menu');menu.replaceChildren();for(const item of items){if(!item){const sep=document.createElement('div');sep.className='menu-separator';menu.append(sep);continue;}if(item.heading){const h=document.createElement('div');h.className='menu-heading';h.textContent=item.heading;menu.append(h);continue;}const b=document.createElement('button');b.className='menu-item'+(item.danger?' danger':'');b.setAttribute('role','menuitem');b.disabled=!!item.disabled;b.innerHTML=`<span>${C.esc(item.label)}</span>${item.key?`<kbd>${C.esc(item.key)}</kbd>`:''}`;b.onclick=e=>{if(item.section)e.stopPropagation();hideMenu();item.run();};menu.append(b);}menu.hidden=false;const r=menu.getBoundingClientRect();menu.style.left=Math.max(8,Math.min(innerWidth-r.width-8,x))+'px';menu.style.top=Math.max(8,Math.min(innerHeight-r.height-8,y))+'px';workspaceUI?.menuOpened();}
function hideMenu(restore=false){const wasOpen=!$('popup-menu').hidden;$('popup-menu').hidden=true;if(wasOpen)workspaceUI?.menuClosed(restore);}
function anchoredMenu(items,anchor){if(!anchor||!anchor.getBoundingClientRect().width)anchor=$('app-menu-button');const r=anchor.getBoundingClientRect();openMenu(items,r.left,r.bottom+6);}
function nodeMenuMore(anchor,x,y){const m=map(),root=C.isRoot(m,state.sel),n=m.nodes[state.sel];const items=[{label:'新建子节点',key:'Tab',run:()=>addChild()},{label:'新建同级',key:'Enter',run:()=>addChild(true)},null,{label:'编辑标题',key:'F2',run:()=>startEdit()},{label:'编辑备注',run:()=>showDetail(state.sel,'edit')},{label:'外观与文字…',run:()=>action('node-appearance')},{label:'批量添加子节点…',run:()=>action('bulk-entry')},{label:'待办 / 完成切换',run:()=>action(n.mark==='todo'?'mark-done':'mark-todo')},{label:'标为重点',run:()=>action('mark-star')},{label:'清除标记',disabled:!n.mark,run:()=>action('mark-clear')},{label:n.collapsed?'展开分支':'收起分支',disabled:root||!n.children.length,run:()=>toggleNode(state.sel)},{label:'聚焦这条分支',run:()=>{state.focus=state.sel===m.rootId?null:state.sel;renderAll();fit();}},null,{label:'复制分支',key:'Ctrl C',run:()=>clipboardUI.copySelection()},{label:'粘贴为子节点',key:'Ctrl V',disabled:!state.clipboard,run:()=>paste()},{label:'重复分支',key:'Ctrl D',run:duplicateNode},null,{label:'向上移动',key:'Alt ↑',disabled:root,run:()=>reorder(-1)},{label:'向下移动',key:'Alt ↓',disabled:root,run:()=>reorder(1)},{label:'提升一级',key:'Alt ←',disabled:root,run:()=>indent(true)},{label:'放入前一节点',key:'Alt →',disabled:root,run:()=>indent(false)},{label:'建立关系线',run:linkNode},null,{label:'删除分支',key:'Delete',disabled:root&&C.rootIds(m).length===1,danger:true,run:deleteNode}];if(anchor||!Number.isFinite(x)||!Number.isFinite(y))anchoredMenu(items,anchor);else openMenu(items,x,y);}
function nodeMenu(anchor,x,y){const n=map().nodes[state.sel];if(!n)return;const items=[{label:'新建子节点',key:'Tab',run:()=>addChild()},{label:'新建同级',key:'Enter',run:()=>addChild(true)},{label:'编辑标题',key:'F2',run:()=>startEdit()},{label:'备注',key:'N',run:()=>showDetail(state.sel)},{label:'建立关系线',key:'Ctrl L',run:linkNode},{label:'图片与表格…',run:()=>action('node-content')},{label:'外观与文字',key:'B / F4',run:()=>action('node-appearance')},null,{label:'分离为独立主题',key:'Ctrl Alt Enter',disabled:C.isRoot(map(),state.sel),run:detachSelection},{label:'组织、标记与复制…',run:()=>nodeMenuMore($('app-menu-button'))},{label:'聚焦这条分支',run:()=>{state.focus=state.sel===map().rootId?null:state.sel;renderAll();fit();}},{label:'删除分支',key:'Delete',danger:true,disabled:C.isRoot(map(),state.sel)&&C.rootIds(map()).length===1,run:deleteNode}];if(anchor||!Number.isFinite(x)||!Number.isFinite(y))anchoredMenu(items,anchor);else openMenu(items,x,y);}
function screenMenu(x,y,rel,node){if(rel){relationUI.select(rel);relationUI.menu(x,y);}else if(node){softSelect(node);nodeMenu(null,x,y);}else canvasMenu(x,y);}
function canvasMenu(x,y){openMenu([{label:'新建独立主题',key:'双击 / Ctrl Enter',run:()=>{const r=canvas.getBoundingClientRect(),v=map().view;newIndependent({x:(x-r.x-v.x)/v.k,y:(y-r.y-v.y)/v.k});}},{label:'右侧快速编辑',key:'F4',run:()=>inspectorUI.toggle()},{label:'撤销',key:'Ctrl Z',disabled:!history().undo.length,run:()=>undo()},{label:'重做',key:'Ctrl Shift Z',disabled:!history().redo.length,run:()=>undo(true)},null,{label:'适合窗口',key:'1',run:fit},{label:'居中选中节点',key:'2',run:centerSelection},{label:'当前节点操作…',key:'Shift F10',run:()=>nodeMenu($('app-menu-button'))},{label:'展开层级…',run:()=>levelMenu($('app-menu-button'))},{label:'视图与布局…',run:()=>viewMenu($('app-menu-button'))},{label:'画布外观',key:'B / F4',run:()=>action('appearance')},null,{label:'全部操作…',key:'Ctrl K',run:()=>action('command-palette')}],x,y);}
function appMenu(anchor){anchoredMenu([{label:'格式刷',run:()=>window.QisiFormatPainter.activate('once')},{label:'连续格式刷',run:()=>window.QisiFormatPainter.activate('locked')},null,{label:'当前节点操作…',key:'Shift F10',run:()=>nodeMenu($('app-menu-button'))},{label:'查找与命令',key:'Ctrl K',run:()=>action('command-palette')},null,{label:'新建导图',run:newMap},{label:'模板库',run:()=>action('templates')},{label:'导入',run:()=>action('import')},{label:'保存文件（整库）',key:'Ctrl S',run:()=>saveDocument()},{label:'导出与备份…',run:()=>exportMenu($('app-menu-button'))},null,{label:'外观设置',key:'B / F4',run:()=>action('appearance')},{label:'展开层级…',run:()=>levelMenu($('app-menu-button'))},{label:'视图与布局…',run:()=>viewMenu($('app-menu-button'))},{label:'显示 / 收起侧栏',key:'A',run:()=>action('toggle-sidebar')},null,{label:'参考资料',run:references},{label:'版本与恢复',run:historyDialog},{label:'快捷键与帮助',key:'?',run:help}],anchor);}
function paste(){if(!state.clipboard)return;commit(m=>{state.sel=C.pasteSubtree(m,state.clipboard,state.sel);},'粘贴分支');}
function exportMenu(anchor){anchoredMenu([{label:'只导出当前导图…',key:'JSON / HTML',run:shareMap},null,{heading:'整库 · 全部 '+lib.maps.length+' 张图'},{label:'另存为本地文件…',run:()=>saveDocument(true)},{label:'解除文件绑定',disabled:!state.fileHandle,run:()=>action('detach-file')},{label:'下载资料库备份',key:'JSON',run:exportJSON},{label:'下载便携工作台',key:'HTML',run:exportPortable},...(state.documentSync?[{label:'下载整库迁移包',key:'含样式和分区',run:exportMigration}]:[]),null,{heading:'当前导图'},{label:'导出大纲与备注',key:'Markdown',run:()=>{finishEdit();download(C.exportMarkdown(map()),filename()+'.md','text/markdown;charset=utf-8');}},{label:'导出交换格式',key:'OPML',run:()=>{finishEdit();download(C.exportOPML(map()),filename()+'.opml','text/xml;charset=utf-8');}},{label:'导出图片 / 矢量图',key:'PNG / SVG',run:imageExportDialog}],anchor);}
function levelMenu(anchor){anchoredMenu([{label:'只看一级分支',key:'1 层',run:()=>setDepth(1)},{label:'显示到项目层',key:'2 层',run:()=>setDepth(2)},{label:'显示到要点层',key:'3 层',run:()=>setDepth(3)},{label:'全部展开',run:()=>setDepth(Infinity)},null,{label:'聚焦选中分支',run:()=>{state.focus=state.sel===map().rootId?null:state.sel;renderAll();fit();}},{label:'返回整张导图',disabled:!state.focus,run:()=>{state.focus=null;renderAll();fit();}}],anchor);}
function viewMenu(anchor){anchoredMenu([{label:'画布、连线与文字外观…',run:()=>action('appearance')},null,{label:'整理独立主题位置',run:arrangeRoots},{heading:'自动布局'},{label:(map().layout==='both'?'✓ ':'')+'双侧导图',run:()=>{commit(m=>{m.layout='both';if(m.appearance?.layoutMode){const a={...V.normalizeAppearance(m.appearance)};delete a.layoutMode;m.appearance=a;}},'双侧布局');fit();}},{label:(map().layout==='right'?'✓ ':'')+'向右展开',run:()=>{commit(m=>{m.layout='right';if(m.appearance?.layoutMode){const a={...V.normalizeAppearance(m.appearance)};delete a.layoutMode;m.appearance=a;}},'右侧布局');fit();}},{label:(map().layout==='left'?'✓ ':'')+'向左展开',run:()=>{commit(m=>{m.layout='left';if(m.appearance?.layoutMode){const a={...V.normalizeAppearance(m.appearance)};delete a.layoutMode;m.appearance=a;}},'左侧布局');fit();}},null,{label:(state.showRelations?'隐藏':'显示')+'关系线',run:()=>{state.showRelations=!state.showRelations;renderRelations();}},{label:(state.mini?'隐藏':'显示')+'导航图',run:()=>action('toggle-minimap')},{label:'适合窗口',key:'1',run:fit},{label:'切换全屏',run:()=>{if(document.fullscreenElement)document.exitFullscreen?.();else document.documentElement.requestFullscreen?.().catch(()=>toast('此浏览器未允许全屏。'));}}],anchor);}
function portablePage(data,title){
 const json=C.serializeLibrary(data).replace(/</g,'\\u003c');const html=PORTABLE_TEMPLATE.replace(/(<script id="seed" type="application\/json">)[\s\S]*?(<\/script>)/,(_,a,b)=>a+json+b).replace(/(<script id="qisi-ecosystem-payload"[^>]*>)[\s\S]*?(<\/script>)/,(_,a,b)=>a+'{}'+b).replace(/<title>[\s\S]*?<\/title>/i,()=>'<title>'+C.esc(title+' · 思维导图工作台')+'</title>');
 return html;
}
function exportPortable(){
 finishEdit();
 const data=C.clone(lib);data.libraryId=C.uid('lib');data.revision='';data.writer='';
 download(portablePage(data,map().title),'栖思-整库-'+data.maps.length+'张.html','text/html;charset=utf-8');
 toast('便携 HTML 已包含全部导图、备注与参考资料。');
}
function oneMapPage(m){
 const data={format:'zhijian',version:1,libraryId:C.uid('lib'),activeId:m.id,
  maps:[m],docs:[],templates:[],snapshots:[],writer:'',updatedAt:'',revision:''};
 download(portablePage(data,m.title),'栖思-单图-'+filename(m.title)+'.html','text/html;charset=utf-8');
}
function shareMap(){
 if(handoffBlocked()){toast('请先完成当前输入或粘贴。',true);return;}
 inspectorUI?.flush();finishEdit();
 if(state.editing){toast('请先完成当前输入。',true);return;}
 const id=map().id,title=map().title;
 function save(html){
  if(map().id!==id||map().title!==title||handoffBlocked()||state.editing){
   toast('当前导图或输入有变化，请重新打开导出。',true);return;
  }
  try{
   const text=ZPortableMap.fromLibrary(lib,id);
   if(html)oneMapPage(ZPortableMap.parse(text));
   else download(text,'栖思-单图-'+filename(title)+'.qisi.json','application/json;charset=utf-8');
   closeModal();
  }catch(e){toast(e.message,true);}
 }
 dialog('只导出当前导图','<p><strong>'+C.esc(title)+'</strong></p><p>单图文件可在栖思中导入。独立网页可直接用浏览器打开并编辑。</p><p class="modal-small">'+C.esc(ZPortableMap.shareNotice)+'</p>',[
  {label:'取消',run:closeModal},{label:'独立网页 HTML',run:()=>save(true)},{label:'单图文件 JSON',class:'primary',run:()=>save(false)}
 ],'只包含这一张图');
}
async function exportMigration(){
 const host=window.__qisiHostV2,sync=state.documentSync;
 if(!host?.styles||!host.sections||!sync){toast('请在连接本机图库的栖思中导出迁移包。',true);return;}
 const ready=version=>!handoffBlocked()&&!state.editing&&!state.conflict&&sync.canTransfer(version) &&
   window.QisiStyleDefaults?.canTransfer() && workspaceUI.canTransfer();
 if(!ready()){
  toast('请等待改动保存并处理未确认的样式、分区或导图冲突后，再下载整库迁移包。',true);return;
 }
 try{
  // Two ordered collections with matching generations give a coherent cut
  // across documents, styles and section membership, without a new write API.
  const collect=()=>Promise.all([host.documents.read(),host.styles.read(),host.sections.read()]);
  const [d,s,c]=await collect(),[next,style,section]=await collect();
  if(d.diskVersion!==next.diskVersion||s.version!==style.version||c.version!==section.version||
     ![d,s,c,next,style,section].every(x=>x.libraryId===lib.libraryId))throw Error();
  const body={format:'qisi-transfer',version:1,library:JSON.parse(d.libraryText),styles:s.state,sections:c.state};
  const bytes=new TextEncoder().encode(JSON.stringify(body));
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  const sha256=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
  if(!ready(d.diskVersion))throw Error();
  download(JSON.stringify({...body,sha256}),'栖思-整库迁移-'+body.library.maps.length+'张.qisi-library.json','application/json;charset=utf-8');
  toast('迁移包包含已保存的全部导图、模板、分区与快照。请妥善保管。');
 }catch{toast('图库或设置正在变化，暂未生成迁移包。请确认连接和保存状态后重试。',true);}
}
function svgExport(all){finishEdit();const l=C.layout(map(),{focusId:all?null:state.focus,measure,expandAll:all}),b=G.exportBounds(map(),l,state.showRelations);return {svg:G.svgDocument(map(),l,state.showRelations),width:Math.ceil(b.w),height:Math.ceil(b.h)};}
function imageExportDialog(){dialog('导出导图',`<div class="property-row"><span>导出范围</span><select id="image-scope"><option value="visible">当前展开的节点</option><option value="all">全图，包括收起的节点</option></select></div><p class="modal-small">导出只包含导图，不包含工具栏。PNG 为 2 倍像素，SVG 可无损放大；备注仍保存在 JSON / HTML 中。</p>`,[{label:'取消',run:closeModal},{label:'SVG 矢量图',run:()=>{const {svg}=svgExport($('image-scope').value==='all');download(svg,filename()+'.svg','image/svg+xml;charset=utf-8');closeModal();}},{label:'PNG 图片',class:'primary',run:async()=>{try{const {svg,width,height}=svgExport($('image-scope').value==='all');if(width*height*4>40000000||Math.max(width,height)*2>16000)throw Error('图片过大，请选择 SVG 或先收起部分节点。');const canvas=document.createElement('canvas');canvas.width=width*2;canvas.height=height*2;const ctx=canvas.getContext('2d'),image=new Image();const url=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml;charset=utf-8'}));try{await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(Error('图片渲染失败。'));image.src=url;});ctx.drawImage(image,0,0,canvas.width,canvas.height);const blob=await new Promise(r=>canvas.toBlob(r,'image/png'));if(!blob)throw Error('图片生成失败。');download(blob,filename()+'.png','image/png');closeModal();}finally{URL.revokeObjectURL(url);}}catch(err){toast(err.message,true);}}}]);}
function importOPML(text,name){if(/<!DOCTYPE|<!ENTITY/i.test(text))throw Error('不接受包含实体声明的 OPML。');const xml=new DOMParser().parseFromString(text,'application/xml');if(xml.querySelector('parsererror')||xml.documentElement.tagName.toLowerCase()!=='opml')throw Error('OPML 格式不正确。');const body=xml.querySelector('body');if(!body)throw Error('OPML 缺少正文。');const roots=[...body.children].filter(x=>x.tagName==='outline');if(!roots.length)throw Error('OPML 没有节点。');const m=C.newMap(name.replace(/\.[^.]+$/,''));function walk(el,parent,useRoot=false){const title=el.getAttribute('text')||el.getAttribute('title')||'未命名节点';const id=useRoot?m.rootId:C.addNode(m,parent,title);m.nodes[id].title=title;m.nodes[id].note=el.getAttribute('_note')||el.getAttribute('note')||'';for(const child of [...el.children].filter(x=>x.tagName==='outline'))walk(child,id);return id;}if(roots.length===1)walk(roots[0],null,true);else{walk(roots[0],null,true);for(const [index,el]of roots.slice(1).entries()){const id=C.addRoot(m,el.getAttribute('text')||'主题',{x:0,y:(index+1)*600});m.nodes[id].note=el.getAttribute('_note')||el.getAttribute('note')||'';for(const child of [...el.children].filter(c=>c.tagName==='outline'))walk(child,id);}}for(const n of Object.values(m.nodes))n.collapsed=C.depthOf(m,n.id)>=2&&!!n.children.length;return C.validateMap(m);}
function importDialog(){
 $('modal').setAttribute('aria-labelledby','modal-title');
 dialog('导入',`<p><button type="button" class="button" id="import-file-button">选择文件</button></p><p class="modal-small">支持单图、整库 JSON、Markdown、TXT 和 OPML 文件，也可以在下方粘贴文本。</p><label for="import-text">粘贴文本</label><textarea id="import-text" class="modal-input" rows="9" placeholder="粘贴 Markdown 大纲、纯文本、JSON 或 OPML" autofocus></textarea><p id="import-text-error" role="alert" class="danger-note" hidden></p>`,[
  {label:'取消',run:closeModal},
  {label:'预览导入',class:'primary',run:()=>{
   const text=$('import-text').value;
   if(!text.trim()){
    $('import-text-error').textContent='请先粘贴要导入的文本。';
    $('import-text-error').hidden=false;
    $('import-text').focus();
    return;
   }
   const extension=/^\s*(?:\{|\[)/.test(text)?'json':/^\s*<(?:\?xml\b|opml\b)/i.test(text)?'opml':'md';
   readImport(new File([text],'粘贴文本.'+extension,{type:'text/plain'}));
  }}
 ]);
 $('import-file-button').addEventListener('click',()=>$('import-input').click());
 $('import-text').addEventListener('input',()=>{$('import-text-error').hidden=true;});
}
async function readImport(file){
 try{if(!file)return;if(file.size>C.LIMITS.file)throw Error('文件超过 24 MB，请先拆分。');if(handoffBlocked())throw Error('请先完成当前输入。');finishEdit();
  const bytes=new Uint8Array(await file.arrayBuffer());
  const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes).replace(/^\uFEFF/,'');
  let incoming,isLibrary=false,single=null;
  if(/\.json$/i.test(file.name)||/^\s*\{/.test(text)){const raw=JSON.parse(text);if(raw.format==='qisi-transfer'){toast('这是整库迁移包。请使用随包附带的迁移工具恢复到新目录，原图库会保留。',true);return;}if(raw.format==='zhijian-template'){toast('这是模板文件，请通过模板库的“导入模板”读取。');return;}if(raw.format==='zhijian'){incoming=C.validateLibrary(raw);isLibrary=true;}else {
    // Generic JSON previously accepted an expanded editor map with level
    // overrides. Validate all original fields before adding a v2 envelope.
    // Native files and declared formats must already carry the right marker.
    single=raw?.format===undefined&&!/\.qisi\.json$/i.test(file.name)&&C.needsLevelFormat(raw)
     ? ZPortableMap.serialize(raw) : bytes;
    incoming={maps:[ZPortableMap.parse(single)],docs:[],snapshots:[]};
   }}
  else if(/\.opml$/i.test(file.name)||/^\s*<(?:\?xml\b|opml\b)/i.test(text))incoming={maps:[importOPML(text,file.name)],docs:[],snapshots:[]};
  else if(/\.(md|markdown|txt)$/i.test(file.name))incoming={maps:[C.importMarkdown(text,file.name)],docs:[],snapshots:[]};else throw Error('请选择 JSON、Markdown 或 OPML 文件。');
  const count=incoming.maps.reduce((s,m)=>s+Object.keys(m.nodes).length,0);const merge=()=>{
   try{if(state.conflict)throw Error('请先处理另一窗口的更新。');if(handoffBlocked()||state.editing)throw Error('请先完成当前输入。');
    const result=C.clone(lib);let last;for(const source of incoming.maps){const m=single?ZPortableMap.importCopy(lib,single):C.clone(source);if(!single)m.id=C.uid('map');m.view={x:0,y:0,k:1};result.maps.push(m);last=m.id;}for(const d of incoming.docs||[])if(!result.docs.some(x=>x.title===d.title))result.docs.push({...d,id:C.uid('doc')});for(const t of incoming.templates||[])result.templates.push({...C.clone(t),id:C.uid('tpl')});const validated=C.validateLibrary(result);C.serializeLibrary(validated);lib=validated;closeModal();scheduleSave();switchMap(last);toast('已导入 '+incoming.maps.length+' 张导图，原有内容保留。');}catch(err){toast(err.message,true);}
  };
  const buttons=[{label:'取消',run:closeModal}];if(isLibrary)buttons.push({label:'恢复整个资料库',class:'restore-button',run:()=>confirmDialog('替换当前资料库？','恢复前将下载当前资料库备份。恢复后，导图库与参考资料将以所选备份为准。',()=>{if(state.conflict){toast('请先处理另一窗口的更新。',true);return;}
   if(state.documentSync&&!state.documentSync.canReplace())return;
   try{
    const prior=lib.snapshots.concat({id:C.uid('snap'),time:new Date().toISOString(),reason:'恢复资料库前',map:C.clone(map())});
    const next=C.validateLibrary({...incoming,libraryId:seed.libraryId,snapshots:incoming.snapshots.concat(prior).slice(-8)});
    C.serializeLibrary(next);
    exportJSON();
    state.documentSync?.beginReplace(next);
    lib=next;
   }catch(err){toast('整库恢复未执行：'+err.message,true);return;}
   state.histories.clear();fileSession.detach();state.fileHandle=null;state.filePending=false;state.fileError=false;state.sel=map().rootId;state.focus=null;closeDetail();scheduleSave();renderAll();fit();},'备份并恢复',true)});
  if(single)buttons.push({label:'另存为独立网页',run:()=>{try{oneMapPage(incoming.maps[0]);closeModal();}catch(e){toast(e.message,true);}}});
  buttons.push({label:'合并导入',class:'primary',run:merge});dialog('导入预览',`<p>${C.esc(file.name)}</p><div class="import-summary">${incoming.maps.map(m=>`<p>${C.esc(m.title)} <span class="modal-small">· ${Object.keys(m.nodes).length} 个节点</span></p>`).join('')}</div><p class="modal-small">共 ${count} 个节点。合并导入会创建新副本，不覆盖已有导图。长文正文保存在备注中，默认只展开到项目层。</p>`,buttons,'文件已解析 / 尚未修改资料库');
 }catch(err){toast('导入失败：'+err.message,true);}
 finally{$('import-input').value='';}
}
function loadRemote(asCopy=false){try{const raw=localStorage.getItem(STORAGE_KEY);if(!raw)throw Error('另一个窗口的记录已不存在。');const next=C.validateLibrary(JSON.parse(raw)),current=C.clone(map());if(asCopy){if(next.maps.length>=C.LIMITS.maps)throw Error('导图库已满，请先下载当前窗口备份。');current.id=C.uid('map');I.suffix(current.nodes[current.rootId],' · 窗口副本');current.title=C.label(current.nodes[current.rootId],'未命名导图');next.maps.push(current);next.activeId=current.id;}else next.snapshots.push({id:C.uid('snap'),time:new Date().toISOString(),reason:'加载另一窗口前',map:current});next.snapshots=next.snapshots.slice(-8);lastRevision=next.revision;lib=next;state.conflict=false;state.sel=map().rootId;state.focus=null;fileSession.detach();state.fileHandle=null;state.filePending=false;state.fileError=false;state.histories.clear();$('conflict-banner').hidden=true;closeDetail();scheduleSave();renderAll();fit();toast(asCopy?'已保留当前编辑为独立副本。':'已加载另一窗口的版本；原内容保存在快照中。');}catch(err){toast(err.message,true);}}
function action(name,anchor){
 if(name!=='edit')finishEdit();if(inspectorUI?.handle(name))return;if(['appearance','node-appearance'].includes(name))relationUI?.closePanel();if(contentUI?.handle(name))return;if(relationUI?.action(name))return;if(workspaceUI?.handle(name))return;if(appearanceUI?.handle(name))return;if(features.handle(name))return;switch(name){
 case 'new-root':newIndependent();break;case 'detach-root':detachSelection();break;case 'arrange-roots':arrangeRoots();break;case 'app-menu':appMenu(anchor);break;case 'canvas-menu':{const r=canvas.getBoundingClientRect();canvasMenu(r.x+40,r.y+40);break;}
  case 'save-as':saveDocument(true);break;case 'detach-file':if(state.fileWriting){toast('请等待当前文件写入完成。');break;}fileSession.detach();state.fileHandle=null;state.filePending=false;state.fileError=false;status(state.dirty?'尚未保存':'浏览器记录已保留 · 文件已解绑');toast('已停止向本地文件同步；原文件未删除。');break;
 case 'undo':undo();break;case 'redo':undo(true);break;case 'new-map':newMap();break;case 'rename-map':renameMap();break;
 case 'add-child':addChild();break;case 'add-sibling':addChild(true);break;case 'edit':startEdit();break;case 'note':showDetail(state.sel);break;
 case 'close-detail':closeDetail();canvas.focus({preventScroll:true});break;case 'note-preview':showDetail(state.detail.id,'preview');break;case 'note-edit':showDetail(state.detail.id,'edit');break;
 case 'reset-color':commit(m=>delete m.nodes[state.sel].color,'继承颜色');showDetail(state.sel);break;case 'link-node':linkNode();break;
 case 'node-menu':nodeMenu(anchor);break;case 'export-menu':exportMenu(anchor);break;case 'level-menu':levelMenu(anchor);break;case 'view-menu':viewMenu(anchor);break;
 case 'import':importDialog();break;case 'save':saveDocument();break;case 'share-map':shareMap();break;case 'export-json':exportJSON();break;
 case 'tab-outline':workspaceUI.changeTab('outline');break;case 'tab-library':workspaceUI.changeTab('library');break;
 case 'toggle-sidebar':state.sidebar=!state.sidebar;renderAll();break;
 case 'toggle-minimap':state.mini=!state.mini;renderAll();break;case 'references':references();break;case 'history':historyDialog();break;case 'help':help();break;
 case 'zoom-in':zoom(1.15);break;case 'zoom-out':zoom(1/1.15);break;case 'zoom-reset':zoom(1/map().view.k);break;case 'fit':fit();break;case 'center-selection':centerSelection();break;
 case 'exit-focus':state.focus=null;renderAll();fit();break;case 'load-remote':loadRemote();break;case 'keep-copy':loadRemote(true);break;
 }
}
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-action]');if(b){action(b.dataset.action,b);return;}
 const ref=e.target.closest('[data-reference]');if(ref){closeModal();showReference(ref.dataset.reference);return;}
 const restore=e.target.closest('[data-restore]');if(restore){restoreSnapshot(restore.dataset.restore);return;}
 const color=e.target.closest('[data-color]');if(color){commit(m=>m.nodes[state.sel].color=color.dataset.color,'修改颜色');showDetail(state.sel);return;}
 const mm=e.target.closest('[data-map-menu]');if(mm){const id=mm.dataset.mapMenu;anchoredMenu([{label:'打开导图',run:()=>switchMap(id)},{label:'重命名',run:()=>{switchMap(id);renameMap();}},...(workspaceUI?.mapMenu(id)||[]),{label:'创建副本',run:()=>duplicateMap(id)},{label:'保存为模板',run:()=>{switchMap(id);action('save-template');}},{label:'删除导图',danger:true,run:()=>deleteMap(id)}],mm);return;}
 const mc=e.target.closest('[data-map]');if(mc){switchMap(mc.dataset.map);return;}
 const tf=e.target.closest('[data-tree-fold]');if(tf){toggleNode(tf.dataset.treeFold);return;}
 const o=e.target.closest('[data-outline]');if(o){select(o.dataset.outline,{center:true});return;}
 const sr=e.target.closest('[data-search-id]');if(sr){select(sr.dataset.searchId,{center:true,show:true});return;}
});
document.addEventListener('pointerdown',e=>{if(!e.target.closest('#popup-menu')&&!e.target.closest('[data-action$="menu"]'))hideMenu();if(state.editing&&!e.target.closest('#inline-editor,#inline-image-resizer'))finishEdit();});
$('search').addEventListener('input',e=>{state.query=e.target.value;renderSidebar();renderMap();});$('import-input').addEventListener('change',e=>readImport(e.target.files[0]));
$('modal-close').onclick=closeModal;$('modal').addEventListener('click',e=>{if(e.target===$('modal')){const r=e.target.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeModal();}});
function softSelect(id){inspectorUI?.flush();selectionUI?.single();if(!state.linkFrom)relationUI?.deselect();if(!map().nodes[id])return;state.sel=id;state.selectionVisible=true;document.querySelectorAll('.map-node').forEach(g=>g.classList.toggle('selected',g.dataset.id===id));renderSidebar();refreshStatus();if(state.detail?.type==='node')showDetail(id);drawMini();appearanceUI?.refresh();inspectorUI?.selectionChanged();stageUI?.sync();visualUI?.sync();}
function clearNodeSelection(){if(!state.selectionVisible&&!state.relationId&&!state.multiSelection?.size)return;finishEdit();selectionUI?.clearMultiOnly();relationUI?.deselect();state.selectionVisible=false;if(state.detail?.type==='node')closeDetail();appearanceUI?.close();document.querySelectorAll('.map-node.selected').forEach(g=>g.classList.remove('selected'));if(!workspaceUI?.syncTreeSelection())renderSidebar();refreshStatus();drawMini();inspectorUI?.selectionChanged();visualUI?.cancel();stageUI?.sync();visualUI?.sync();}
const canvas=$('canvas');
canvas.addEventListener('pointerdown',e=>{
 if(relationUI?.pointerDown(e))return;if((e.button===0||e.button===2)&&state.linkFrom){e.preventDefault();canvas.focus({preventScroll:true});if(e.button===2){relationUI.deselect();renderMap();state.lastContextDrag=Date.now();}return;}if(e.target.closest('[data-fold]')||e.target.closest('[data-task-toggle]'))return;hideMenu();finishEdit();canvas.focus({preventScroll:true});const g=e.target.closest('.map-node'),id=g?.dataset.id;if(selectionUI?.pointerDown(e,id))return;
 if(e.pointerType==='touch'){state.touches.set(e.pointerId,{x:e.clientX,y:e.clientY});if(state.touches.size===2){const [a,b]=[...state.touches.values()],r=canvas.getBoundingClientRect(),mid={x:(a.x+b.x)/2-r.left,y:(a.y+b.y)/2-r.top},v=map().view;state.pinch={distance:Math.hypot(a.x-b.x,a.y-b.y),view:{...v},world:{x:(mid.x-v.x)/v.k,y:(mid.y-v.y)/v.k}};state.pointer=null;e.preventDefault();return;}}
 if(e.button===2)state.lastContextDrag=0;if(id)softSelect(id);const pan=e.button===2||e.button===1||state.space||!id||e.pointerType==='touch';if(state.space)state.spaceUsed=true;
 state.pointer={pointerId:e.pointerId,mode:pan?'pan':'node',id,button:e.button,x:e.clientX,y:e.clientY,view:{...map().view},moved:false,drop:null,contextRelation:e.target.closest('[data-relation]')?.dataset.relation||e.target.closest('[data-rel-id]')?.dataset.relId};if(pan){e.preventDefault();try{canvas.setPointerCapture(e.pointerId);}catch{}};
});
canvas.addEventListener('dblclick',e=>{if(state.linkFrom||state.relationDragging||Date.now()<(state.ignoreClickUntil||0))return;if(e.target.closest('[data-relation],[data-rel-label],[data-rel-handle],[data-fold],[data-task-toggle]'))return;const id=e.target.closest('.map-node')?.dataset.id;if(id){e.preventDefault();startEdit(id);}else{e.preventDefault();const r=canvas.getBoundingClientRect(),v=map().view;newIndependent({x:(e.clientX-r.x-v.x)/v.k,y:(e.clientY-r.y-v.y)/v.k});}});
canvas.addEventListener('click',e=>{if(Date.now()<(state.ignoreClickUntil||0))return;const task=e.target.closest('[data-task-toggle]');if(task){select(task.dataset.taskToggle);const mark=map().nodes[state.sel].mark;if(mark!=='star')action(mark==='todo'?'mark-done':'mark-todo');return;}const f=e.target.closest('[data-fold]');if(f){toggleNode(f.dataset.fold);return;}if(e.target.closest('[data-rel-label]'))return;const r=e.target.closest('[data-relation]');if(r){editRelation(r.dataset.relation);return;}const id=e.target.closest('.map-node')?.dataset.id;if(state.linkFrom){if(id)createRelation(id,e);else{relationUI.deselect();renderMap();}return;}if(!id)clearNodeSelection();});
canvas.addEventListener('contextmenu',e=>{e.preventDefault();if(state.linkFrom){relationUI.deselect();renderMap();return;}if(state.pointer?.button===2){state.pointer.contextRequest={x:e.clientX,y:e.clientY};return;}if(Date.now()-state.lastContextDrag<800)return;screenMenu(e.clientX,e.clientY,e.target.closest('[data-relation]')?.dataset.relation||e.target.closest('[data-rel-id]')?.dataset.relId,e.target.closest('.map-node')?.dataset.id);});
canvas.addEventListener('wheel',e=>{e.preventDefault();if(state.pointer||state.pinch||state.relationDragging||state.nodeWidthDragging)return;const r=canvas.getBoundingClientRect();zoom(Math.exp(-Math.max(-100,Math.min(100,e.deltaY))*.003),e.clientX-r.left,e.clientY-r.top);},{passive:false});
function clearDrop(){dragUI?.clear();document.querySelectorAll('.drop-target,.drop-before,.drop-after').forEach(x=>x.classList.remove('drop-target','drop-before','drop-after'));}
window.addEventListener('pointermove',e=>{
 if(state.miniDragging){miniNavigate(e);return;}
 if(e.pointerType==='touch'&&state.touches.has(e.pointerId))state.touches.set(e.pointerId,{x:e.clientX,y:e.clientY});
 if(state.pinch&&state.touches.size>=2){const [a,b]=[...state.touches.values()],p=state.pinch,r=canvas.getBoundingClientRect(),k=Math.max(.08,Math.min(3,p.view.k*Math.hypot(a.x-b.x,a.y-b.y)/Math.max(1,p.distance)));setView({x:(a.x+b.x)/2-r.left-p.world.x*k,y:(a.y+b.y)/2-r.top-p.world.y*k,k});return;}
 const p=state.pointer;if(!p||p.pointerId!==e.pointerId)return;const dx=e.clientX-p.x,dy=e.clientY-p.y;if(Math.hypot(dx,dy)>5)p.moved=true;if(!p.moved)return;
 if(p.mode==='pan'){canvas.classList.add('panning');setView({...p.view,x:p.view.x+dx,y:p.view.y+dy});return;}
 dragUI.update(e);
});
function pointerEnd(e,cancel=false){
 if(state.miniDragging){state.miniDragging=false;return;}
 if(e.pointerType==='touch'){state.touches.delete(e.pointerId);if(state.pinch){state.pinch=null;state.pointer=null;if(state.touches.size===1){const [id,pos]=[...state.touches.entries()][0];state.pointer={pointerId:id,mode:'pan',x:pos.x,y:pos.y,view:{...map().view},moved:true};}return;}}
 const p=state.pointer;if(!p||p.pointerId!==e.pointerId)return;state.pointer=null;canvas.classList.remove('panning');$('drag-ghost').hidden=true;clearDrop();
 if(p.moved){state.ignoreClickUntil=Date.now()+100;if(p.button===2){state.lastContextDrag=Date.now();hideMenu();}}
 if(!cancel&&p.button===2&&!p.moved&&p.contextRequest)screenMenu(e.clientX,e.clientY,p.contextRelation,p.id);
 if(cancel||!p.moved||p.mode!=='node')return;
 if(p.drop&&!p.drop.invalid){if(commit(m=>C.applyMoveIntent(m,p.id,p.drop,{measure}),'拖动调整结构'))ensureSelectionVisible();}
}
canvas.addEventListener('lostpointercapture',e=>{if(state.pointer?.pointerId===e.pointerId)pointerEnd(e,true);});
window.addEventListener('pointerup',e=>pointerEnd(e));window.addEventListener('pointercancel',e=>pointerEnd(e,true));
$('minimap').addEventListener('pointerdown',e=>{e.preventDefault();state.miniDragging=true;e.currentTarget.setPointerCapture(e.pointerId);miniNavigate(e);});
function isTyping(e){return e.target?.isContentEditable||/INPUT|TEXTAREA|SELECT/.test(e.target?.tagName||'');}
document.addEventListener('keydown',e=>{
 if(e.isComposing||e.keyCode===229)return;
 if(state.nodeWidthDragging)return;
 if(selectionUI?.key(e))return;if(inspectorUI?.shortcut(e))return;if(relationUI?.key(e))return;
 if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&!isTyping(e)&&!$('modal').open&&(e.target===canvas||canvas.contains(e.target)||e.target.closest?.('[data-outline]'))){e.preventDefault();e.altKey?detachSelection():newIndependent();return;}
 if(e.key==='Escape'&&state.pointer){e.preventDefault();const p=state.pointer;state.pointer=null;try{if(canvas.hasPointerCapture(p.pointerId))canvas.releasePointerCapture(p.pointerId);}catch{}canvas.classList.remove('panning');clearDrop();hideMenu();state.ignoreClickUntil=Date.now()+350;state.lastContextDrag=Date.now();return;}
 if(state.pointer?.moved&&(e.ctrlKey||e.metaKey)){e.preventDefault();return;}const mod=e.ctrlKey||e.metaKey,key=e.key.toLowerCase();
 if(mod&&key==='k'){e.preventDefault();if(!$('modal').open)features.palette();return;}
 if($('modal').open)return;
 if(e.key==='Escape'&&!inspectorUI&&appearanceUI?.isOpen()){e.preventDefault();appearanceUI.close();return;}
 if(mod&&!isTyping(e)&&(e.target===canvas||canvas.contains(e.target))&&(['=','+','-','_'].includes(e.key)||['NumpadAdd','NumpadSubtract'].includes(e.code))){e.preventDefault();if(state.selectionVisible)appearanceUI.step(e.key==='-'||e.key==='_'||e.code==='NumpadSubtract'?-1:1,true);return;}
 if(mod&&key==='s'){e.preventDefault();saveDocument();return;}
 if(mod&&key==='f'){e.preventDefault();state.sidebar=true;renderAll();$('search').focus();$('search').select();return;}
 if(e.key==='Escape'){if(state.editing){finishEdit(true);return;}hideMenu();if(state.linkFrom){state.linkFrom=null;renderMap();return;}if(state.detail){closeDetail();return;}if(state.query){state.query='';$('search').value='';renderAll();return;}if(state.focus){state.focus=null;renderAll();fit();}return;}
 if(isTyping(e))return;
 if(mod){if(key==='l'&&!e.shiftKey&&!e.altKey){if(state.linkFrom){e.preventDefault();relationUI?.deselect();renderMap();return;}if(state.selectionVisible&&!state.relationId){e.preventDefault();linkNode();return;}}const f={z:()=>undo(e.shiftKey),y:()=>undo(true),...(state.selectionVisible&&!state.relationId?{d:duplicateNode,c:()=>{state.clipboard=C.copySubtree(map(),state.sel);toast('分支已复制。');}}:{})};if(f[key]){if(key!=='c')e.preventDefault();f[key]();}return;}
 if(e.altKey){if(!state.selectionVisible||state.relationId)return;const f={ArrowUp:()=>reorder(-1),ArrowDown:()=>reorder(1),ArrowRight:()=>indent(false),ArrowLeft:()=>indent(true)};if(f[e.key]){e.preventDefault();f[e.key]();}return;}
 const active=document.activeElement;const inCanvas=active===canvas||active===document.body;
 if(e.code==='Space'&&inCanvas){e.preventDefault();if(!e.repeat){state.space=true;state.spaceUsed=false;canvas.classList.add('space-ready');}return;}
 if(!inCanvas&&e.key!=='F2')return;
 if(e.shiftKey&&e.key==='Tab')return;
 if((e.shiftKey&&e.key==='F10')||e.key==='ContextMenu'){e.preventDefault();if(state.selectionVisible)nodeMenu($('app-menu-button'));else{const r=canvas.getBoundingClientRect();canvasMenu(r.x+40,r.y+40);}return;}
  const short={...(state.selectionVisible&&!state.relationId?{...(document.body.hasAttribute('data-qisi-workspace')?{}:{r:linkNode}),n:()=>showDetail(state.sel)}:{}),a:()=>action('appearance'),b:()=>action('toggle-sidebar'),'?':help};if(short[key]){e.preventDefault();short[key]();return;}
  const f={'1':fit,...(state.selectionVisible&&!state.relationId?{Tab:()=>addChild(),Enter:()=>addChild(true),F2:()=>startEdit(),Delete:deleteNode,Backspace:deleteNode,'2':centerSelection}:{})};if(f[e.key]){e.preventDefault();f[e.key]();return;}
 if(state.selectionVisible&&!state.relationId&&e.key.startsWith('Arrow')){e.preventDefault();const id=state.sel,n=map().nodes[id],p=C.parentOf(map(),id);let target;if(e.key==='ArrowUp'||e.key==='ArrowDown'){if(p){const at=p.children.indexOf(id)+(e.key==='ArrowDown'?1:-1);target=p.children[at];}}else{const side=state.layout.byId[id]?.side||'right';const towards=e.key===(side==='right'?'ArrowRight':'ArrowLeft');target=towards?n.children[0]:p?.id;}if(target)select(target,{center:true});}
});
document.addEventListener('keyup',e=>{if(e.code==='Space'&&state.space){state.space=false;canvas.classList.remove('space-ready');if(!state.spaceUsed&&!isTyping(e)&&!$('modal').open&&state.selectionVisible)toggleNode(state.sel);}});
window.addEventListener('blur',()=>{state.space=false;state.pointer=null;state.pinch=null;state.touches.clear();state.miniDragging=false;canvas.classList.remove('space-ready','panning');$('drag-ghost').hidden=true;clearDrop();});
window.addEventListener('storage',e=>{if(e.key===STORAGE_KEY){if(!e.newValue){setConflict();return;}try{const data=JSON.parse(e.newValue);if(data.writer!==INSTANCE&&String(data.revision||'')!==lastRevision)setConflict();}catch{setConflict();}}});
window.addEventListener('beforeunload',e=>{if(state.documentSync?.composing){e.preventDefault();e.returnValue='';return;}inspectorUI?.flush();finishEdit();if(state.viewTimer){clearTimeout(state.viewTimer);state.viewTimer=null;state.dirty=true;}saveLocal();if(state.dirty||state.fileWriting||state.filePending||state.fileError||state.contentBusy||state.pastePending){e.preventDefault();e.returnValue='';}});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden'&&!state.documentSync?.composing){if(state.viewTimer){clearTimeout(state.viewTimer);state.viewTimer=null;state.dirty=true;}inspectorUI?.flush();finishEdit();saveLocal();}});
// Responsive camera preservation is handled by workspace-ui, without refitting on every resize.
window.addEventListener('error',e=>{status('发生错误 · 请备份当前内容',true);console.error('Workbench error:',e.error);});
const features=window.ZFeatures.create({state,map,commit,dialog,closeModal,toast,finishEdit,scheduleSave,select,switchMap,locate,renderAll,download,promptDialog,confirmDialog,showDetail,action,getLibrary:()=>lib,replaceLibrary:value=>{lib=value;},
 syncLibrary(next,histories){
  if(state.documentSync)next.revision=lastRevision;
  const prev=lib,oldHist=state.histories;
  try{
   if(state.detail)closeDetail();
   lib=next;state.histories=histories;
   const m=map();
   if(prev.activeId!==m.id||!m.nodes[state.sel])state.sel=m.rootId;
   if(state.focus&&!m.nodes[state.focus])state.focus=null;
   if(state.relationId&&!m.relations.some(r=>r.id===state.relationId))relationUI?.deselect();
   for(const id of [...state.multiSelection])if(!m.nodes[id])state.multiSelection.delete(id);
   selectionUI?.syncValidity();renderAll();applyView();
  }catch(e){lib=prev;state.histories=oldHist;throw e;}
 }});
 appearanceUI=window.ZAppearance.create({state,map,commit,finishEdit,closeDetail,toast,canvas,renderMap,ensureSelectionVisible,onVisibility:opened=>workspaceUI?.panelChanged(opened)});
 dragUI=window.ZDragPreview.create({state,map,measure,setView,viewChanged});
 workspaceUI=window.ZWorkspace.create({state,map,displayMap,locate,anchoredMenu,promptDialog,confirmDialog,commit,select,renderAll,renderSidebar,renderMap,action,toast,canvas,storageKey:STORAGE_KEY,getLibrary:()=>lib,finishEdit,setView,applyView,viewChanged,ensureSelectionVisible,dateText,icon,startEdit,toggleNode,nodeMenu,hideMenu,dialog,closeModal,exportJSON,exportPortable,saveDiagnostics:()=>({conflict:state.conflict,blocked:storageBlocked,dirty:state.dirty,hasRevision:!!lastRevision,file:!!state.fileHandle,name:state.fileHandle?.name||'',fileError:state.fileError,fileWriting:state.fileWriting,filePending:state.filePending})});
 relationUI=window.ZRelationUI.create({state,map,canvas,commit,toast,finishEdit,renderMap,openMenu,closeDetail,closeAppearance:()=>appearanceUI.close(),panelChanged:opened=>workspaceUI?.panelChanged(opened)});
  contentUI=window.ZContentUI.create({state,map,canvas,commit,dialog,closeModal,toast,finishEdit,select,pasteBranch:paste,deselectRelation:()=>relationUI.deselect()});
 stageUI=window.ZCanvasInteractions.create({state,map,canvas,commit,finishEdit,paint:paintTransient,fitPreview,restorePreviewView,restoreControls:renderRelations});
 inlineUI=window.ZInlineEditor.create({state,canvas,toast,finish:finishEdit,prepare:f=>contentUI.prepare(f),preview:model=>{if(!state.editing)return null;const l=stageUI.show({kind:'inline',id:state.editing.id,model},'inline');return l?{box:l.byId[state.editing.id],view:map().view}:null;},clearPreview:()=>stageUI.clear('inline')});
 const clipboardUI=window.ZClipboardUI.create({state,map,canvas,commit,toast,select,pasteBranch:paste,contentUI});
 selectionUI=window.ZSelectionUI.create({state,map,canvas,commit,toast,finishEdit,renderMap,hideMenu,deselectRelation:()=>relationUI.deselect(),applySelectionUI,deleteSelection,inspectorSync:()=>inspectorUI?.selectionChanged()});
 inspectorUI=window.ZInspector.create({state,map,canvas,commit,toast,appearanceUI,relationUI,contentUI,storageKey:STORAGE_KEY,showDetail,showReference,closeDetail,finishEdit,ensureSelectionVisible,deleteSelection,panelChanged:reveal=>workspaceUI.panelChanged(reveal)});
 visualUI=window.ZVisualChoices.create({state,map,stage:stageUI,toast,finishEdit});
 const initialOpen=!lastRevision;state.sel=map().rootId;renderAll();state.loading=false;if(map().view.x===0&&map().view.y===0)fit();else applyView();if(bootWarning)status(bootWarning,true);else if(lastRevision)status('已保存在此浏览器');else{state.dirty=true;saveLocal();}
if(bootWarning){setTimeout(()=>{if(rawBroken){dialog('本地记录需要恢复','<p>现有浏览器记录无法解析。为避免覆盖，自动保存已暂停。当前显示上一次可读记录或内置示例。</p><p>请先导出损坏记录留存，再启用当前恢复版本。也可以直接导入自己的 JSON 备份。</p>',[{label:'导出损坏记录',run:()=>download(rawBroken,'枝间_待恢复原始记录.json','application/json')},{label:'启用当前恢复版本',class:'primary',run:()=>{try{localStorage.removeItem(STORAGE_KEY);lastRevision='';storageBlocked=false;state.dirty=true;saveLocal();closeModal();}catch(err){toast(err.message,true);}}}]);}else toast(bootWarning,true);},100);}
document.fonts?.ready.then(()=>{renderMap();if(initialOpen)fit();});
/* Read-only inspection surface for repeatable browser tests and local diagnostics. */
window.Zhijian={version:'0.15.2',getDocument:()=>C.clone(lib),getState:()=>({selectedId:state.sel,selectedIds:selectionUI?.ids()||[],rootIds:C.rootIds(map()),inspectorMode:state.inspectorMode,inspectorCollapsed:state.inspectorCollapsed,selectionActive:state.selectionVisible,focusId:state.focus,visible:state.layout?.nodes.length,dirty:state.dirty,conflict:state.conflict,storageKey:STORAGE_KEY,view:{...map().view},fileWriting:state.fileWriting,fileBlocked:fileSession.blocked,templates:lib.templates.length,dragPreview:state.pointer?.previewPlan||null,dragIntent:state.pointer?.drop||null,relationId:state.relationId||null,relationFocus:state.relationFocus||null,relationPreview:state.relationPreview||null,pastePending:state.pastePending||0,contentBusy:!!state.contentBusy,inlineBusy:!!state.inlineBusy,relationDragging:!!state.relationDragging,canvasTrial:state.canvasTrial||null,nodeWidthDragging:!!state.nodeWidthDragging,appearanceOpen:appearanceUI.isOpen(),ui:workspaceUI.prefs(),workArea:workArea()}),validate:C.validateLibrary};
})();
