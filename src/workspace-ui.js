/* Daily-work UX: interface preferences stay separate from document data. */
(function(global){
'use strict';
const Content=typeof module!=='undefined'&&module.exports?require('./content-core.js'):global.ZContent;
const DEFAULTS={sidebarWidth:228,detailWidth:386,appearanceWidth:328,noteFont:14,librarySort:'manual'};
const RANGES={sidebarWidth:[196,360],detailWidth:[300,620],appearanceWidth:[300,460],noteFont:[12,20]};
function prefs(raw={}){const out={...DEFAULTS};if(!raw||typeof raw!=='object')return out;for(const [k,[lo,hi]]of Object.entries(RANGES)){if(typeof raw[k]==='number'&&Number.isFinite(raw[k]))out[k]=Math.max(lo,Math.min(hi,Math.round(raw[k])));}if(['manual','updated','title'].includes(raw.librarySort))out.librarySort=raw.librarySort;return out;}
// One hit per node. The library list and Ctrl K use the same lookup, even
// when a section is selected or an ancestor of the match is collapsed.
function findHits(lib,query){
 const q=query.trim().toLocaleLowerCase(),hits=[];
 if(!q)return hits;
 for(const map of lib.maps){
  const byMap=map.title.toLocaleLowerCase().includes(q);
  for(const node of Object.values(map.nodes)){
   const text=Content.searchText(node),at=text.toLocaleLowerCase().indexOf(q);
   const title=node.title.toLocaleLowerCase().includes(q),root=byMap&&node.id===map.rootId;
   if(!title&&!root&&at<0)continue;
   const start=Math.max(0,at-12);
   hits.push({mapId:map.id,nodeId:node.id,mapTitle:map.title,title:root?map.title:node.title||'无标题节点',
    score:root||title?0:1,excerpt:root?'导图名称':title?'标题匹配':(start?'…':'')+text.slice(start,at+q.length+38).replace(/\s+/g,' ')});
  }
 }
 return hits.sort((a,b)=>a.score-b.score);
}
function mapsFor(library,query='',sort='manual'){
 const matches=new Map();
 for(const hit of findHits(library,query)){
  if(!matches.has(hit.mapId))matches.set(hit.mapId,[]);
  matches.get(hit.mapId).push(hit);
 }
 const rows=library.maps.map((map,index)=>({map,index,hits:matches.get(map.id)?.length||0,matches:matches.get(map.id)||[]}))
  .filter(row=>!query.trim()||row.hits);
 if(sort==='updated')rows.sort((a,b)=>(Date.parse(b.map.updatedAt)||0)-(Date.parse(a.map.updatedAt)||0)||a.index-b.index);
 if(sort==='title')rows.sort((a,b)=>a.map.title.localeCompare(b.map.title,'zh-CN')||a.index-b.index);return rows;
}
// Section metadata is independent of editor snapshots and never participates
// in a document save. All reads, retries and decisions are serialized here.
const safeId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(id)&&!['constructor','prototype','__proto__'].includes(id);
const nameKey=name=>name.trim().normalize('NFC').toLowerCase();
const sectionOf=(s,id)=>s.sections.find(row=>row.id===id);
const ownerOf=(s,id)=>Object.hasOwn(s.membership,id)?s.membership[id]:null;
const members=(s,id)=>Object.keys(s.membership).filter(k=>s.membership[k]===id).sort();
function checkedSections(value){
 if(value?.schemaVersion!==1||!Array.isArray(value.sections)||!value.membership||
    typeof value.membership!=='object'||Array.isArray(value.membership))throw Error('invalid sections');
 const ids=new Set(),names=new Set();
 const sections=value.sections.map(({id,name})=>{
  if(!safeId(id)||ids.has(id)||typeof name!=='string'||!nameKey(name)||names.has(nameKey(name)))throw Error('invalid section');
  ids.add(id);names.add(nameKey(name));return {id,name:name.trim()};
 });
 const membership={};
 for(const [id,key] of Object.entries(value.membership)){
  if(!safeId(id)||!ids.has(key))throw Error('invalid membership');
  membership[id]=key;
 }
 return {schemaVersion:1,sections,membership};
}
function validateAction(s,a,mapExists){
 const found=sectionOf(s,a.id);
 if(a.type==='assign'){
  if(!safeId(a.mapId)||!mapExists(a.mapId))return '这张图已不在图库中。';
  if(a.sectionId!==null&&!sectionOf(s,a.sectionId))return '目标分区已移除，请重新选择。';
  return '';
 }
 if(!safeId(a.id)||!['create','rename','remove'].includes(a.type))return '无效的分区操作。';
 if(a.type==='create'?found:!found)return '分区已变化，请重新选择。';
 if(a.type!=='remove'){
  if(typeof a.name!=='string'||!nameKey(a.name))return '请输入分区名称。';
  if(s.sections.some(t=>t.id!==a.id&&nameKey(t.name)===nameKey(a.name)))return '已有同名分区，请换个名称。';
 }
 return '';
}
function intentScope(s,a){
 if(a.type==='assign'){
  const from=ownerOf(s,a.mapId);
  return JSON.stringify([from,sectionOf(s,from)?.name,sectionOf(s,a.sectionId)?.name]);
 }
 return JSON.stringify([sectionOf(s,a.id)?.name,a.type==='remove'?members(s,a.id):null]);
}
function satisfied(s,a){
 const section=sectionOf(s,a.id);
 if(a.type==='assign')return ownerOf(s,a.mapId)===a.sectionId;
 return a.type==='remove'?!section:section?.name===a.name;
}
function createSections({service,libraryId,uid,mapExists,stored,changed,notify,accepted=()=>{},timeout=6500}){
 let state={schemaVersion:1,sections:[],membership:{}},version,online=false,busy=false,pending=null;
 let queue=Promise.resolve(),nextRead=null;
 function serial(fn){
  const task=queue.then(fn,fn);
  queue=task.catch(()=>{});
  return task;
 }
 function bounded(task){
  let timer;
  return Promise.race([task,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('section timeout')),timeout);})])
   .finally(()=>clearTimeout(timer));
 }
 async function read(){
  try{
   // A read that overlaps document publication can be refused while the
   // library is locked. Give a short transaction time to finish.
   let result;
   try{result=await bounded(service.read());}
   catch{await new Promise(resolve=>setTimeout(resolve,180));result=await bounded(service.read());}
   if(result?.libraryId!==libraryId||typeof result.version!=='string'||!result.version)throw Error('wrong section source');
   state=checkedSections(result.state);version=result.version;online=true;
  }catch{online=false;}
  changed();return online;
 }
 function refresh(){
  // Coalesce only reads which haven't started: a later event can invalidate
  // a snapshot already on the wire.
  if(!nextRead)nextRead=serial(()=>{nextRead=null;return read();});
  return nextRead;
 }
 const fail=message=>{pending=null;notify(message);return false;};
 async function run(entry){
  const {action,before}=entry;
  for(let rebases=0;rebases<3;rebases++){
   if(!entry.request){
    if(!online&&!await read())return fail('分区暂不可用，导图仍可编辑。');
    const invalid=validateAction(state,action,mapExists);
    if(invalid)return fail(invalid);
    if(intentScope(state,action)!==intentScope(before,action))return fail('分区或归属已被修改，已保留最新结果。请重新选择。');
    if(satisfied(state,action)){pending=null;return true;}
    if(action.type==='assign'){
     // A map may already be visible while its first save is pending.
     let present=false;
     try{present=await bounded(stored(action.mapId));}catch{}
     if(!present||!mapExists(action.mapId))return fail('还未确认这张图已保存，请在保存后重新归类。');
    }
    entry.request=Object.freeze({libraryId,opId:uid(),baseVersion:version,action});
   }
   if(!entry.confirmed){
    const req=entry.request;
    let result;
    for(let attempt=0;attempt<2;attempt++){
     try{
      const r=await bounded(service.commit(req));
      if(r?.status==='rejected'||r?.status==='conflict'){result=r;break;}
      if(r?.opId===req.opId&&r.libraryId===libraryId&&typeof r.version==='string'&&r.version&&
        ['applied','duplicate','unchanged'].includes(r.status)){result=r;break;}
     }catch{ /* Only the frozen request may be retried on an ambiguous failure. */ }
    }
    if(!result)return false;
    if(result.status==='rejected'){
     await read();return fail('分区操作未通过检查，请核对名称和归属后重试。');
    }
    if(result.status==='conflict'){
     entry.request=null;
     if(!await read())return false;
     continue;
    }
    entry.confirmed=result.status;
   }
   // Even an applied receipt can be older than the latest membership.
   if(!await read())return false;
   if(!satisfied(state,action))return fail('另一窗口已更新分区，已显示最新结果。');
   pending=null;
   if(entry.confirmed!=='unchanged'&&!entry.undo)accepted(action,before,state);
   return true;
  }
  return fail('分区正在其他窗口中修改，请核对后再试。');
 }
 function start(entry){
  if(busy||!entry)return Promise.resolve(false);
  pending=entry;busy=true;changed();
  return serial(()=>run(entry)).finally(()=>{busy=false;changed();});
 }
 return {
  get state(){return state;},get online(){return online;},get busy(){return busy;},
  get pending(){return pending?.action;},refresh,
  submit(action,before=state,undo=false){
   if(pending||busy){notify('请先核对上一笔分区操作。');return Promise.resolve(false);}
   const copy={...action};
   if(typeof copy.name==='string')copy.name=copy.name.trim().normalize('NFC');
   return start({action:Object.freeze(copy),before,undo});
  },
  retry:()=>pending?start(pending):refresh()
 };
}
function area(width,height,obstacles=[]){const top=Math.min(26,height*.23),bottom=Math.max(top+30,height-58);let right=width-18;for(const r of obstacles){if(r.visible&&r.x>0&&r.x<right&&r.y<bottom&&r.y+r.h>top)right=r.x-18;}return {left:18,top,right:Math.max(80,right),bottom,width:Math.max(62,right-18),height:Math.max(30,bottom-top)};}
function formatNote(text,start,end,kind){start=Math.max(0,Math.min(text.length,start));end=Math.max(start,Math.min(text.length,end));let body=text.slice(start,end),replacement,a=start,b=end;
 const wraps={bold:['**','**','重点'],italic:['*','*','内容'],link:['[','](https://example.com)','链接文字']};
 if(wraps[kind]){const [left,right,empty]=wraps[kind];body=body||empty;replacement=left+body+right;return {text:text.slice(0,start)+replacement+text.slice(end),start:start+left.length,end:start+left.length+body.length};}
 if(!['heading','list','quote'].includes(kind))throw Error('Unknown note command');
 a=start===0?0:text.lastIndexOf('\n',start-1)+1;b=text.indexOf('\n',end);if(b<0)b=text.length;const prefix={heading:'## ',list:'- ',quote:'> '}[kind];body=text.slice(a,b);replacement=body.split('\n').map(s=>prefix+s).join('\n');return {text:text.slice(0,a)+replacement+text.slice(b),start:a+prefix.length,end:a+replacement.length};
}
// Keep this entirely inside the existing left drawer. No section name,
// filter, query or membership is ever copied into an editor document.
function sectionControls(api,redraw){
 const host=global.__qisiHostV2,service=host?.sections;
 if(!service)return null;
 const C=global.ZCore,$=id=>document.getElementById(id);
 const {libraryId,maps}=api.getLibrary(),initial=new Set(maps.map(m=>m.id));
 const mapExists=id=>api.getLibrary().maps.some(m=>m.id===id);
 const notify=text=>api.toast(text,true);
 const controls=$('library-controls'),filter=document.createElement('select'),menu=document.createElement('button');
 const message=document.createElement('div'),label=document.createElement('span'),again=document.createElement('button');
 filter.id='section-filter';filter.setAttribute('aria-label','按分区查看');
 menu.id='section-menu';menu.type='button';menu.className='icon-button small';
 menu.setAttribute('aria-label','分区操作');menu.setAttribute('aria-haspopup','menu');
 menu.title='新建或管理分区';menu.innerHTML=api.icon('more');
 controls.prepend(filter);controls.append(menu);controls.classList.add('with-sections');
 message.id='section-status';message.hidden=true;message.setAttribute('role','status');
 again.type='button';again.className='text-button';again.textContent='重试';
 message.append(label,again);controls.after(message);
 let current='',unsubscribe,paused=false,signature='',started=false,recheck;
 async function stored(id){
  // The initial seed came from the host. For a new map, never let a
  // successful in-memory append stand in for a confirmed document save.
  if(!host.documents?.read)return initial.has(id);
  for(let attempt=0;attempt<8&&mapExists(id);attempt++){
   const row=await host.documents.read();
   if(row.libraryId!==libraryId||!row.diskVersion)return false;
   const lib=JSON.parse(row.libraryText);
   if(lib.libraryId!==libraryId)return false;
   if(lib.maps.some(m=>m.id===id))return true;
   if(initial.has(id))return false;
   await new Promise(resolve=>setTimeout(resolve,300));
  }
  return false;
 }
 function changed(){
  clearTimeout(recheck);
  if(!paused&&!client.online&&!document.hidden)recheck=setTimeout(connect,4000);
  if(current&&current!=='@none'&&client.online&&!sectionOf(client.state,current)){
   current='';api.toast('此分区已移除，已显示所有导图。');
  }
  if(!api.state.loading&&api.state.tab==='library')redraw();
 }
 function accepted(action,before,after){
  const prior=sectionOf(before,action.id);
  const inverse=action.type==='create'?{type:'remove',id:action.id}:
   action.type==='rename'?{...action,name:prior.name}:
   action.type==='assign'?{...action,sectionId:ownerOf(before,action.mapId)}:
   {type:'create',id:action.id,name:prior.name};
  const titles={create:'已新建分区',rename:'已重命名分区',remove:'已移除分区，导图仍保留',assign:action.sectionId?'已移动导图':'已移出分区'};
  api.toast(titles[action.type],false,{label:'撤销',fn:async()=>{
   if(!await client.submit(inverse,after,true)||action.type!=='remove')return;
   // Restore only maps still unassigned. A concurrent move always wins.
   let skipped=0;
   for(const id of members(before,action.id)){
    if(!mapExists(id)||ownerOf(client.state,id)||client.pending){skipped++;continue;}
    if(!await client.submit({type:'assign',mapId:id,sectionId:action.id},client.state,true))skipped++;
   }
   if(skipped)notify('分区已恢复，'+skipped+' 张图未移回，请核对当前归属。');
  }});
 }
 const client=createSections({service,libraryId,uid:()=>global.crypto?.randomUUID?.()||C.uid('op'),mapExists,stored,notify,changed,accepted});
 function update(){
  const active=client.online?current:'',s=client.state;
  const next=JSON.stringify([s.sections,client.online]);
  if(signature!==next){
   signature=next;
   filter.replaceChildren(new Option('所有导图',''));
   if(client.online){
    filter.add(new Option('未分区','@none'));
    for(const section of s.sections)filter.add(new Option(section.name,section.id));
    filter.add(new Option('＋ 新建分区…','@create'));
   }
  }
  filter.value=active;filter.title=filter.selectedOptions[0]?.textContent||'所有导图';
  filter.disabled=!client.online;
  menu.disabled=!client.online||!!client.pending;
  const error=client.pending?'分区操作待核对':'分区暂不可用，显示全部';
  message.hidden=api.state.tab!=='library'||client.busy||(!started&&!client.pending)||client.online&&!client.pending;
  label.textContent=error;
 }
 function editName(id){
  const before=client.state,old=sectionOf(before,id);
  if(!client.online||client.pending)return notify('请先核对分区状态。');
  if(id&&!old)return notify('此分区已移除。');
  api.promptDialog(id?'重命名分区':'新建分区',old?.name||'',name=>{
   const action={type:id?'rename':'create',id:id||C.uid('section'),name};
   client.submit(action,before);
  },id?'保存':'创建');
 }
 function remove(id){
  const before=client.state,item=sectionOf(before,id);
  if(!item)return notify('此分区已移除。');
  api.confirmDialog('移除分区？','移除“'+C.esc(item.name)+'”后，其中的 '+members(before,id).length+' 张导图将回到未分区，仍可在全部导图中查找。',
   ()=>client.submit({type:'remove',id},before),'移除分区',true);
 }
 function assign(mapId){
  const before=client.state,from=ownerOf(before,mapId);
  if(!client.online||client.pending)return notify('请先核对分区状态。');
  const map=api.getLibrary().maps.find(m=>m.id===mapId);
  if(!map)return notify('这张图已不在图库中。');
  const items=before.sections.map(s=>'<option value="'+C.esc(s.id)+'">'+C.esc(s.name)+'</option>').join('');
  api.dialog('移动到分区','<label class="form-label">'+C.esc(map.title)+'<select class="modal-input" id="section-target" aria-label="目标分区"><option value="">未分区</option>'+items+'</select></label>',[
   {label:'取消',run:api.closeModal},
   {label:'移动',class:'primary',run:()=>{
    const sectionId=$('section-target').value||null;
    api.closeModal();client.submit({type:'assign',mapId,sectionId},before);
   }}
  ],'我的导图');
  const target=$('section-target');target.value=from||'';target.focus();
 }
 function mapMenu(id){
  const disabled=!client.online||!!client.pending;
  const items=[{label:'移动到分区…',disabled,section:true,run:()=>assign(id)}];
  if(ownerOf(client.state,id)){
   const before=client.state;
   items.push({label:'移出分区',disabled,section:true,run:()=>client.submit({type:'assign',mapId:id,sectionId:null},before)});
  }
  return items;
 }
 function choose(id){
  current=id;api.state.query='';$('search').value='';$('sidebar-scroll').scrollTop=0;redraw();
 }
 menu.onclick=()=>{
  const items=[{label:'新建分区…',section:true,run:()=>editName()}],id=current;
  if(sectionOf(client.state,id))items.push({label:'重命名分区…',section:true,run:()=>editName(id)},
   {label:'移除分区…',section:true,run:()=>remove(id)});
  api.anchoredMenu(items,menu);
 };
 filter.onchange=()=>{
  if(filter.value==='@create'){filter.value=current;editName();return;}
  choose(filter.value);
 };
 again.onclick=()=>client.retry();
 function connect(){
  if(paused)return;
  if(!unsubscribe)try{unsubscribe=service.subscribe(()=>{if(!paused)client.refresh();});}catch{}
  client.refresh().then(()=>{started=true;update();});
 }
 global.addEventListener('pagehide',()=>{paused=true;clearTimeout(recheck);unsubscribe?.();unsubscribe=null;});
 global.addEventListener('pageshow',()=>{paused=false;connect();});
 global.addEventListener('focus',connect);global.addEventListener('online',connect);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)connect();});
 connect();
 return {update,mapMenu,canTransfer:()=>!client.busy&&!client.pending,reset(){current='';},all(){choose('');},
  show(id){return !client.online||!current||ownerOf(client.state,id)===(current==='@none'?null:current);},
  name(id){return client.online?sectionOf(client.state,ownerOf(client.state,id))?.name:'';}
 };
}
function create(api){
 const C=global.ZCore,$=id=>document.getElementById(id),{state,map,commit,select,renderAll,renderSidebar,renderMap,action,toast,canvas}=api;
 const key=api.storageKey+':ui';let options;try{options=prefs(JSON.parse(localStorage.getItem(key)||'{}'));}catch{options=prefs();}
 let resize=null,menuOrigin=null,modalOrigin=null,previousSize=null,wide=false,noteBinding=null;const queries={outline:'',library:''},notePositions=new Map();
 function captureNote(){if(noteBinding&&!$('detail-panel').hidden){notePositions.set(noteBinding,$('detail-content').scrollTop);if(notePositions.size>120)notePositions.delete(notePositions.keys().next().value);}}
 function persist(){try{localStorage.setItem(key,JSON.stringify(options));}catch{if(!state.uiStorageWarning){state.uiStorageWarning=true;toast('界面偏好暂时无法保存，不影响导图导出。',true);}}}
 function applyPrefs(){for(const [k,css]of [['sidebarWidth','--sidebar-width'],['detailWidth','--detail-width'],['appearanceWidth','--appearance-width'],['noteFont','--note-font']])document.documentElement.style.setProperty(css,options[k]+'px');$('library-sort').value=options.librarySort;for(const el of document.querySelectorAll('[data-resize-pref]'))el.setAttribute('aria-valuenow',options[el.dataset.resizePref]);$('reader-font').textContent=options.noteFont+' px';}
 function visibleArea(){const r=canvas.getBoundingClientRect();return area(r.width,r.height,['inspector-dock'].map(id=>{const e=$(id),b=e.getBoundingClientRect();return {visible:!e.hidden,x:b.x-r.x,y:b.y-r.y,h:b.height};}));}
 function panelChanged(reveal=false){$('canvas-area').classList.toggle('detail-open',!$('detail-panel').hidden);if(reveal&&(state.selectionVisible||state.relationId)){const id=map().id,node=state.sel;requestAnimationFrame(()=>{if(map().id===id&&state.sel===node&&!state.switching&&(state.selectionVisible||state.relationId))api.ensureSelectionVisible();});}}
 function widthHandle(parent,field,sign,label){const el=document.createElement('div');el.className='panel-resizer '+(sign===1?'resize-right':'resize-left');el.dataset.resizePref=field;el.setAttribute('role','separator');el.setAttribute('aria-label',label);el.setAttribute('aria-orientation','vertical');el.setAttribute('aria-valuemin',RANGES[field][0]);el.setAttribute('aria-valuemax',RANGES[field][1]);el.tabIndex=0;el.title='拖动调宽 · 方向键每次 10 px · 双击恢复';parent.append(el);
  el.addEventListener('pointerdown',e=>{if(e.button!==0||innerWidth<=820||state.pointer)return;e.preventDefault();api.finishEdit();resize={pointer:e.pointerId,el,field,sign,x:e.clientX,start:options[field]};el.setPointerCapture(e.pointerId);document.body.classList.add('resizing-panels');el.focus({preventScroll:true});});
  el.addEventListener('keydown',e=>{if(e.key==='Escape'&&resize){e.preventDefault();e.stopPropagation();options[field]=resize.start;endResize(true);return;}if(['ArrowLeft','ArrowRight','Home','Enter'].includes(e.key)){e.preventDefault();e.stopPropagation();options=prefs({...options,[field]:e.key==='Home'||e.key==='Enter'?DEFAULTS[field]:options[field]+(e.key==='ArrowRight'?1:-1)*sign*10});applyPrefs();persist();panelChanged(true);}});
  el.addEventListener('dblclick',()=>{options[field]=DEFAULTS[field];applyPrefs();persist();panelChanged(true);});
 }
 function endResize(cancel=false){if(!resize)return;const r=resize;if(cancel)options[r.field]=r.start;resize=null;try{if(r.el.hasPointerCapture(r.pointer))r.el.releasePointerCapture(r.pointer);}catch{}document.body.classList.remove('resizing-panels');applyPrefs();if(!cancel)persist();panelChanged(true);}
 widthHandle($('sidebar'),'sidebarWidth',1,'调整大纲侧栏宽度');widthHandle($('detail-panel'),'detailWidth',-1,'调整备注面板宽度');widthHandle($('appearance-panel'),'appearanceWidth',-1,'调整外观面板宽度');
 window.addEventListener('pointermove',e=>{if(!resize||resize.pointer!==e.pointerId)return;options=prefs({...options,[resize.field]:resize.start+(e.clientX-resize.x)*resize.sign});applyPrefs();});
 window.addEventListener('pointerup',e=>{if(resize?.pointer===e.pointerId)endResize();});window.addEventListener('pointercancel',()=>endResize(true));window.addEventListener('blur',()=>endResize(true));
 document.addEventListener('keydown',e=>{if(resize&&e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();endResize(true);}},true);
 function resized(){const r=canvas.getBoundingClientRect();if(previousSize&&(previousSize.w!==r.width||previousSize.h!==r.height)&&!state.loading&&!state.switching){const v=map().view;api.setView({...v,x:v.x+(r.width-previousSize.w)/2,y:v.y+(r.height-previousSize.h)/2},false);api.viewChanged();}previousSize={w:r.width,h:r.height};api.applyView();}
 new ResizeObserver(resized).observe($('canvas-area'));
 function changeTab(tab){queries[state.tab]=state.query;state.tab=tab;state.query=queries[tab]||'';$('search').value=state.query;renderSidebar();renderMap();}
 let expanded=new Set(),lastQuery='';
 const sections=sectionControls(api,renderSidebar);
 function searchMeta(){
  const isLibrary=state.tab==='library';
  $('search').placeholder=isLibrary?'查找全部导图、节点和备注':'搜索节点与备注';
  $('search').setAttribute('aria-label',isLibrary?'查找全部导图、节点和备注':'搜索节点与备注');
  $('library-controls').hidden=!isLibrary;$('search-clear').hidden=!state.query;$('search-key').hidden=!!state.query;
  $('sidebar').classList.toggle('show-library',isLibrary);
  sections?.update();
 }
 function matchRows(matches,id){
  const shown=expanded.has(id)?matches:matches.slice(0,6);
  const entries=shown.map(hit=>'<button type="button" class="library-hit" data-map-id="'+C.esc(hit.mapId)+'" data-node-id="'+C.esc(hit.nodeId)+'">'+
   '<strong>'+C.esc(hit.title)+'</strong>'+(hit.score?'<small>'+C.esc(hit.excerpt)+'</small>':'')+'</button>').join('');
  return entries+(shown.length===matches.length?'':'<button class="text-button library-more" data-more-hits="'+C.esc(id)+'">查看其余 '+(matches.length-shown.length)+' 处</button>');
 }
 function library(){
  if(state.tab!=='library')return false;
  const q=state.query.trim(),lib=api.getLibrary();
  if(q!==lastQuery){lastQuery=q;expanded.clear();$('sidebar-scroll').scrollTop=0;}
  const rows=mapsFor(lib,q,options.librarySort).filter(row=>q||!sections||sections.show(row.map.id));
  state.matches=new Set();$('outline').hidden=true;$('search-results').hidden=true;$('library-list').hidden=false;
  $('sidebar-label').textContent=q?'全库查找 · '+rows.length+' 张导图':'我的导图 · '+rows.length;
  $('library-list').innerHTML=rows.map(({map:m,hits,matches})=>{
   const list=Object.values(m.nodes),total=list.filter(n=>n.mark==='todo'||n.mark==='done').length,done=list.filter(n=>n.mark==='done').length;
   const count=list.length+' 个节点'+(total?' · '+done+'/'+total+' 项完成':'');
   const meta=[sections?.name(m.id),q?hits+' 处匹配':count,api.dateText(m.updatedAt)].filter(Boolean).join(' · ');
   const id=C.esc(m.id),name=C.esc(m.title);
   return '<div class="library-card '+(m.id===lib.activeId?'active':'')+'">'+
    '<button class="lib-info lib-open" data-map="'+id+'" title="打开 '+name+'"><strong>'+name+'</strong><small title="'+C.esc(meta)+'">'+C.esc(meta)+'</small></button>'+
    '<button class="icon-button" data-map-menu="'+id+'" aria-label="'+name+'的操作">'+api.icon('more')+'</button></div>'+
    (q?matchRows(matches,m.id):'');
  }).join('')||(q?'<div class="library-empty"><strong>没有匹配的导图</strong><p>试试其他图名、节点或备注。</p><button class="text-button" data-action="clear-search">清空筛选</button></div>':
   '<div class="library-empty"><strong>这里还没有导图</strong><p>可从导图菜单移入。</p><button class="text-button" data-show-all>查看所有导图</button></div>');
  $('tab-outline').classList.toggle('active',false);$('tab-library').classList.toggle('active',true);
  $('tab-outline').setAttribute('aria-selected','false');$('tab-library').setAttribute('aria-selected','true');
  $('docs-count').textContent=lib.docs.length;return true;
 }
 $('library-list').addEventListener('click',e=>{
  const hit=e.target.closest('[data-map-id][data-node-id]'),more=e.target.closest('[data-more-hits]');
  // These buttons replace their own rows. Keep the shell from interpreting
  // the detached click target as a click outside the drawer.
  if(e.target.closest('[data-action="clear-search"]')){e.stopPropagation();action('clear-search');return;}
  if(more||e.target.closest('[data-show-all]'))e.stopPropagation();
  if(hit)api.locate(hit.dataset.mapId,hit.dataset.nodeId);
  else if(more){expanded.add(more.dataset.moreHits);renderSidebar();}
  else if(e.target.closest('[data-show-all]'))sections?.all();
 });
 $('search').addEventListener('keydown',e=>{
  if(e.isComposing||e.keyCode===229||e.key!=='Enter'||!state.query.trim())return;
  e.preventDefault();
  if(state.tab==='library')$('library-list').querySelector('.library-hit')?.click();
  else $('search-results').querySelector('[data-search-id]')?.click();
 });
 document.addEventListener('click',e=>{
  const nav=e.target.closest('[data-v2-nav]');
  if(!nav||nav.dataset.v2Nav==='outline')return;
  sections?.reset();queries.library='';
  if(state.tab==='library'){state.query='';$('search').value='';}
  $('sidebar-scroll').scrollTop=0;
 },true);
 $('library-sort').addEventListener('change',e=>{options.librarySort=e.target.value;persist();renderSidebar();});
 function syncTreeSelection(){if(state.tab!=='outline'||state.query)return false;const rows=[...$('outline').querySelectorAll('[data-outline]')],ids=[];const shown=api.displayMap();function visit(id){ids.push(id);const n=shown.nodes[id];if(!n.collapsed||C.isRoot(shown,id))n.children.forEach(visit);}C.rootIds(shown).forEach(visit);if(rows.length!==ids.length||rows.some((r,i)=>r.dataset.outline!==ids[i]))return false;for(const row of rows){const cursor=row.dataset.outline===state.sel,selected=state.multiSelection?.size>1?state.multiSelection.has(row.dataset.outline):state.selectionVisible&&cursor;row.classList.toggle('selected',selected);row.setAttribute('aria-selected',String(selected));row.tabIndex=cursor?0:-1;}return true;}
 function focusTree(id){$('outline').querySelector('[data-outline="'+CSS.escape(id)+'"]')?.focus({preventScroll:true});}
 $('outline').addEventListener('contextmenu',e=>{const row=e.target.closest('[data-outline]');if(row){e.preventDefault();select(row.dataset.outline);api.nodeMenu(row);}});
 $('outline').addEventListener('dblclick',e=>{if(e.target.closest('[data-tree-fold]'))return;const row=e.target.closest('[data-outline]');if(row){select(row.dataset.outline,{center:true});api.startEdit(row.dataset.outline);}});
 document.addEventListener('click',e=>{const row=e.target.closest('[data-outline]');if(row&&!e.target.closest('[data-tree-fold]'))queueMicrotask(()=>focusTree(state.sel));});
 document.addEventListener('keydown',e=>{const row=e.target.closest('[data-outline]');if(!row||e.isComposing||e.ctrlKey||e.metaKey||e.altKey||e.target.matches('input,textarea,select'))return;const n=api.displayMap().nodes[row.dataset.outline];if(!n)return;let target;const visible=[...$('outline').querySelectorAll('[data-outline]')].map(el=>el.dataset.outline),at=visible.indexOf(n.id);
  if(e.key==='ArrowDown')target=visible[Math.min(visible.length-1,at+1)];else if(e.key==='ArrowUp')target=visible[Math.max(0,at-1)];else if(e.key==='Home')target=visible[0];else if(e.key==='End')target=visible[visible.length-1];else if(e.key==='ArrowLeft'){if(!n.collapsed&&n.children.length&&!C.isRoot(map(),n.id))api.toggleNode(n.id);else target=C.parentOf(map(),n.id)?.id;}else if(e.key==='ArrowRight'){if(n.collapsed)api.toggleNode(n.id);else target=n.children[0];}else if(e.key==='F2'||e.key==='Enter'){e.preventDefault();e.stopImmediatePropagation();api.startEdit(n.id);return;}else if(e.shiftKey&&e.key==='F10'){e.preventDefault();e.stopImmediatePropagation();api.nodeMenu(row);return;}else return;
  if(e.ctrlKey||e.metaKey||e.altKey)return;e.preventDefault();e.stopImmediatePropagation();if(target)select(target,{center:true});focusTree(target||n.id);
 },true);
 const menu=$('popup-menu');function menuOpened(){menuOrigin=document.activeElement;menu.querySelector('button:not(:disabled)')?.focus({preventScroll:true});}
 function menuClosed(restore=false){if(restore){if(menuOrigin?.isConnected&&menuOrigin!==document.body)menuOrigin.focus({preventScroll:true});else canvas.focus({preventScroll:true});}}
 menu.addEventListener('keydown',e=>{const buttons=[...menu.querySelectorAll('button:not(:disabled)')],at=buttons.indexOf(document.activeElement);if(['ArrowUp','ArrowDown','Home','End','Escape','Tab'].includes(e.key)){e.preventDefault();e.stopPropagation();if(e.key==='Escape'||e.key==='Tab'){api.hideMenu(true);return;}const i=e.key==='Home'?0:e.key==='End'?buttons.length-1:(at+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length;buttons[i]?.focus();}else if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();document.activeElement.click();}});
 function modalOpened(){modalOrigin=document.activeElement;}
 $('modal').addEventListener('close',()=>{if(modalOrigin?.isConnected&&modalOrigin!==document.body&&!modalOrigin.closest('#modal')&&modalOrigin.getBoundingClientRect().width)modalOrigin.focus({preventScroll:true});else canvas.focus({preventScroll:true});});
 function decorateNote(id,isReference=false){const n=isReference?api.getLibrary().docs.find(x=>x.id===id):map().nodes[id];if(!n)return;const host=$('detail-content');noteBinding=(isReference?'reference':map().id)+':'+id+':'+(isReference?'read':state.noteMode);const saved=notePositions.get(noteBinding)||0,bind=noteBinding;host.scrollTop=saved;requestAnimationFrame(()=>{if(noteBinding===bind)host.scrollTop=saved;});
  if(!isReference){let ancestors=[],p=C.parentOf(map(),id);while(p){ancestors.unshift(p);p=C.parentOf(map(),p.id);}const nav=document.createElement('nav');nav.className='note-breadcrumb';nav.setAttribute('aria-label','节点层级');nav.innerHTML=ancestors.map(a=>`<button data-note-ancestor="${C.esc(a.id)}" title="定位 ${C.esc(a.title)}">${C.esc(a.title)}</button>`).join('<span>›</span>');host.prepend(nav);}
  const title=host.querySelector('.detail-title'),count=document.createElement('p');count.className='note-counter';count.id='note-counter';count.textContent=Array.from(n.note).length+' 字'+(isReference?' · 参考资料':' · 备注内容');title?.after(count);
  const editor=$('note-editor');if(editor){const tools=document.createElement('div');tools.className='note-format-tools';tools.setAttribute('role','toolbar');tools.setAttribute('aria-label','备注格式');tools.innerHTML=[['bold','加粗','Ctrl B'],['italic','斜体','Ctrl I'],['heading','标题',''],['list','列表',''],['quote','引用',''],['link','链接','']].map(([k,label,shortcut])=>`<button data-note-format="${k}" title="${label}${shortcut?' · '+shortcut:''}">${label}</button>`).join('');editor.before(tools);tools.addEventListener('pointerdown',e=>{if(e.target.closest('button'))e.preventDefault();});}
  if(!isReference&&!editor&&!n.note){$('note-preview').innerHTML='<div class="note-empty"><p>这里留给细节。</p><span>写解释、资料来源或下一步，主图只保留短标题。</span><button class="button" data-action="note-edit">开始写备注</button></div>';}
 }
 function noteEdited(id,text){const counter=$('note-counter');if(counter)counter.textContent=Array.from(text).length+' 字 · 备注内容';}
 function format(kind){const e=$('note-editor');if(!e)return;const result=formatNote(e.value,e.selectionStart,e.selectionEnd,kind);if(result.text.length>100000){toast('备注已达到长度上限。',true);return;}e.value=result.text;e.focus({preventScroll:true});e.setSelectionRange(result.start,result.end);e.dispatchEvent(new Event('input',{bubbles:true}));}
 $('detail-panel').addEventListener('click',e=>{const fmt=e.target.closest('[data-note-format]');if(fmt){format(fmt.dataset.noteFormat);return;}const ancestor=e.target.closest('[data-note-ancestor]');if(ancestor)select(ancestor.dataset.noteAncestor,{center:true,show:true});});
 $('detail-panel').addEventListener('keydown',e=>{if(e.target.id!=='note-editor'||e.isComposing)return;if((e.ctrlKey||e.metaKey)&&['b','i'].includes(e.key.toLowerCase())){e.preventDefault();e.stopPropagation();format(e.key.toLowerCase()==='b'?'bold':'italic');}});
 function readerWide(){wide=!wide;$('detail-panel').classList.toggle('reading-wide',wide);$('reader-wide').setAttribute('aria-pressed',String(wide));$('reader-wide').title=wide?'收回阅读面板':'展开阅读面板';$('reader-wide').setAttribute('aria-label',$('reader-wide').title);panelChanged(true);}
 function readFont(delta){options=prefs({...options,noteFont:options.noteFont+delta});applyPrefs();persist();}
 function storageDialog(){const s=api.saveDiagnostics(),browser=s.conflict?'其他窗口有更新，已暂停写入':s.blocked?'损坏记录恢复中，写入暂停':s.dirty?'当前修改尚未写入浏览器':s.hasRevision?'当前修改已写入此浏览器':'尚未建立浏览器副本';const disk=!s.file?'未绑定文件':s.fileError?'文件未同步，请保留备份':s.fileWriting||s.filePending||s.dirty?'文件同步尚未完成':'本页修改已同步到所选文件';api.dialog('保存与备份',`<div class="save-detail"><h3>浏览器暂存</h3><p>${C.esc(browser)}</p><small>只属于当前浏览器和文件地址。清理缓存、无痕模式或更换浏览器可能无法恢复。</small><h3>本地 JSON 文件</h3><p>${C.esc(disk)}</p>${s.name?'<code>'+C.esc(s.name)+'</code>':''}<small>不会改写原 HTML。重新打开后需要重新选择文件。</small><h3>可携带备份</h3><p>下载完整 JSON，或导出带编辑器的便携 HTML。</p><small>下载请求不代表你已经将备份放到安全位置，请保留实际文件。</small></div>`,[{label:'下载 JSON 备份',class:'primary',run:()=>api.exportJSON()},{label:'便携 HTML',run:()=>api.exportPortable()},{label:'关闭',run:api.closeModal}],'当前副本状态 / 不只是一个绿点');}
 applyPrefs();
 return {canTransfer:()=>sections?.canTransfer()??true,mapMenu:id=>sections?.mapMenu(id)||[],resetSection:()=>sections?.reset(),prefs:()=>({...options}),visibleArea,panelChanged,searchMeta,library,changeTab,syncTreeSelection,captureNote,decorateNote,noteEdited,menuOpened,menuClosed,modalOpened,
  handle(name){if(name==='clear-search'){state.query='';queries[state.tab]='';$('search').value='';renderAll();$('search').focus();return true;}if(name==='reader-wide'){readerWide();return true;}if(name==='reader-minus'||name==='reader-plus'){readFont(name==='reader-plus'?1:-1);return true;}if(name==='save-details'){storageDialog();return true;}return false;}};
}
const api={DEFAULTS,RANGES,prefs,mapsFor,findHits,createSections,area,formatNote,create};if(typeof module!=='undefined'&&module.exports)module.exports=api;global.ZWorkspace=api;
})(typeof globalThis!=='undefined'?globalThis:this);
