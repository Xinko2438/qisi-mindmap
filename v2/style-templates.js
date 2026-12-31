/* Stable template picker. Own DOM, shared appearance commits and preview stage. */
(()=>{
'use strict';
const $=id=>document.getElementById(id),C=window.ZCore,V=window.ZVisual;
const {libraryId}=JSON.parse($('seed').textContent),prefix='zhijian:v1:'+libraryId+':style-templates-';
const legacyKey=prefix+'v1',key=prefix+'v2',priorLocal=prefix+'v3',localKey=prefix+'v4',cacheKey=prefix+'confirmed-v2',sourceKey='zhijian:v1:style-source-v1';
const Core=window.QisiStyleDefaultsCore,styles=Core.create(raw=>V.normalizeAppearance(raw));
let appearance,appearanceUI,stage,visualUI,queued=false,selected='',host,trigger,select,pop,list,levelPanel,open=false,openMapId='',hoverId='',listSignature='';
function notice(text,error=false){appearance?.toast(text,error);}
let confirmed=cached(),sharedMode=!!(confirmed||window.__qisiHostV2);
confirmed??=Core.empty();
let lastLegacy,service,unsubscribe,retry,warning=false,cacheWarning=false;
let queue=Promise.resolve(),pendingRead,styleEpoch=0;
const writes=new Set(),attempts=new WeakMap();
let selectionVersion=0;
const store=()=>confirmed;
function cached(){
 try{
  const data=JSON.parse(localStorage.getItem(cacheKey)??localStorage.getItem(prefix+'confirmed-v1'));
  if(data?.libraryId===libraryId)return styles.checked(data.state);
 }catch{}
 return null;
}
function accept(state,shared){
 confirmed=state;
 // Reconnection may confirm a lost reply. It must never replay a failed
 // user choice or a save automatically.
 for(const entry of writes)if(!entry.busy)reconcileWrite(entry);
 if(shared)try{
  const text=JSON.stringify({libraryId,state});
  if(localStorage.getItem(cacheKey)!==text)localStorage.setItem(cacheKey,text);
 }catch{
  if(!cacheWarning){cacheWarning=true;notice('本机无法缓存样式，离线重开时可能无法沿用最新默认。',true);}
 }
 if(appearance)schedule();
}
async function digest(text){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
 return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
}
async function legacySource(){
 let v1,v2,sourceId;
 try{
  v1=localStorage.getItem(legacyKey);v2=localStorage.getItem(key);
  if(v1===null&&v2===null)return null;
  sourceId=localStorage.getItem(sourceKey);
 }catch{return null;}
 if(lastLegacy&&lastLegacy.v1===v1&&lastLegacy.v2===v2&&lastLegacy.sourceId===sourceId)return lastLegacy.src;
 const old=styles.legacy(v1,v2);
 if(old.invalid&&!warning){warning=true;notice('部分旧样式模板无法读取，已保留原始记录。',true);}
 if(old.items.length&&!Core.validId(sourceId))try{
  localStorage.setItem(sourceKey,C.uid('source'));sourceId=localStorage.getItem(sourceKey);
 }catch{} // Quota exhausted: derive a repeatable source from the readable snapshot below.
 let src=null;
 if(old.items.length){
  const id=Core.validId(sourceId)?sourceId:'snapshot-'+await digest(JSON.stringify(old.items));
  src=await Core.source(id,old,digest);
 }
 lastLegacy={v1,v2,sourceId,src};return src;
}
function within(promise,ms){
 let timer;
 const limit=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Style request timed out')),ms);});
 return Promise.race([promise,limit]).finally(()=>clearTimeout(timer));
}
function connect(){
 const current=window.__qisiHostV2?.styles;
 if(window.__qisiHostV2)sharedMode=true;
 if(current&&service!==current){
  unsubscribe?.();service=current;unsubscribe=null;
 }
 if(sharedMode&&!service)throw Error('Waiting for style host');
 if(service&&!unsubscribe)unsubscribe=service.subscribe(()=>{styleEpoch++;refresh();});
 return service;
}
async function readShared(api){
 const data=await within(api.read(),2000);
 if(data?.libraryId!==libraryId||data.version==null)throw Error('Wrong style library');
 return {state:styles.checked(data.state),version:data.version};
}
async function updateShared(api,src,action){
 // Compare-and-swap the whole style set, replaying only this operation on conflict.
 for(let attempt=0;attempt<5;attempt++){
  const {state,version}=await readShared(api);
  accept(state,true);
  const merged=Core.migrate(state,src);
  const done=action&&Core.satisfied(state,action);
  const next=action&&!done?Core.change(merged,action):merged;
  if(next===state)return !action||done;
  // Keep the token only for an uncertain retry of the very same payload.
  const previous=attempts.get(action),payload=action&&JSON.stringify(next);
  const opId=previous&&previous.version===version&&previous.payload===payload?previous.opId:C.uid('styleop');
  if(action)attempts.set(action,{version,payload,opId});
  const result=await within(api.commit({libraryId,opId,baseVersion:version,state:next}),3000);
  if(result.libraryId!=null&&result.libraryId!==libraryId)throw Error('Wrong style library');
  const status=result.status??result.kind;
  if(action)attempts.delete(action);
  if(status==='conflict')continue;
  if(!['applied','duplicate','unchanged'].includes(status))throw Error('Style write rejected');
  accept((await readShared(api)).state,true);
  return !action||done||next!==merged;
 }
 throw Error('Style version conflict');
}
function updateLocal(src,action){
 // Portable HTML has no shared host. Keep prior v1/v2 snapshots intact.
 const text=localStorage.getItem(localKey)??localStorage.getItem(priorLocal);
 const state=text===null?Core.migrate(Core.empty(),src):styles.checked(JSON.parse(text));
 if(action&&Core.satisfied(state,action)){accept(state,false);return true;}
 const next=action?Core.change(state,action):state;
 if(next!==state){
  // Preserve first-save compatibility for standalone files with no v2 key.
  // Never use this path for a shared library, even if the host is offline.
  if(action.type==='save'&&!action.style.levelStyles&&text===null&&localStorage.getItem(key)===null){
   localStorage.setItem(key,JSON.stringify({items:next.items.map(({kind,...item})=>item),defaultId:next.defaultId||''}));
  }else localStorage.setItem(localKey,JSON.stringify(next));
 }
 accept(next,false);
 return !action||next!==state;
}
async function update(action){
 try{
  const api=connect(),src=await legacySource();
  const ok=api?await updateShared(api,src,action):updateLocal(src,action);
  clearTimeout(retry);retry=null;
  if(!ok&&action?.type==='remove')notice('模板已在其他窗口更改，请核对后再操作。',true);
  return ok;
 }catch{
  if(sharedMode&&!retry)retry=setTimeout(()=>{retry=null;refresh();},4000);
  if(action?.type==='remove')notice(sharedMode?'删除模板尚未确认，请在重新连接后核对。':'删除模板失败，请检查浏览器存储空间。',true);
  return false;
 }
}
function enqueue(action,entry){
 const operation=queue.then(async()=>{
  const ok=await update(action);
  // Keep the two clicks together in the queue. A subsequent blank-map read
  // must not jump ahead of the choice while the save is awaiting its reply.
  if(entry&&advanceWrite(entry))return update(entry.action);
  return ok;
 });
 queue=operation;return operation;
}
function refresh(){
 // Coalesce queued notifications only. Once read() starts, a newer version
 // may already be on its way and must be checked after that reply.
 if(!pendingRead){
  pendingRead=queue.then(()=>{pendingRead=null;return update();});
  queue=pendingRead;
 }
 return pendingRead;
}
// A missing default is a successful read with defaultId === null. A failed
// read must never turn into either that answer or a previous window snapshot.
async function readForCreation(active=()=>true){
 const deadline=Date.now()+2600;
 for(const delay of [0,120,260,500]){
  if(delay)await new Promise(resolve=>setTimeout(resolve,Math.min(delay,Math.max(0,deadline-Date.now()))));
  const remaining=deadline-Date.now();
  if(!active()||remaining<=0)break;
  const epoch=styleEpoch;
  try{
   const ok=await within(enqueue(),remaining);
   // A broadcast during this read can precede an older response. Let the
   // queued notification refresh run and ask again before creating anything.
   if(ok&&epoch===styleEpoch)return styles.forNewMap(confirmed);
  }catch{break;}
 }
 throw Object.assign(Error('无法确认最新默认样式。'),{code:'STYLE_DEFAULT_UNCONFIRMED'});
}
// promptDialog closes before the blank-map callback invokes forNewMap(). Hand
// off exactly one decision during that synchronous submit, never to imports,
// content templates, a different dialog or a later creation.
let handoff;
window.QisiStyleDefaults={canTransfer:()=>!writes.size && !warning,async forNewMap(){
 if(handoff&&handoff.input===$('prompt-input')&&!$('modal').open){
  const {style}=handoff;handoff=null;return style;
 }
 return readForCreation();
}};
const createAppearance=ZAppearance.create;
ZAppearance.create=function(api){
 appearance=api;
 appearanceUI=createAppearance({...api,
  finishEdit(...args){if(!api.state.inspectorChanging)return api.finishEdit(...args);},
  onVisibility(opened){api.onVisibility?.(opened&&!api.state.inspectorChanging);}
 });
 return appearanceUI;
};
const createStage=ZCanvasInteractions.create;
ZCanvasInteractions.create=function(api){stage=createStage(api);return stage;};
const createChoices=ZVisualChoices.create;
ZVisualChoices.create=function(api){visualUI=createChoices(api);return visualUI;};
const trial=ZPreviewCore.trial;
ZPreviewCore.trial=function(m,spec){
 if(spec.kind!=='qisi-template')return trial(m,spec);
 const copy=C.clone(m);Core.apply(copy,spec.template);return C.validateMap(copy);
};
function current(){const m=appearance?.map();return m?Core.snapshot(m):null;}
const fingerprint=Core.styleKey;
function miniature(t){
 if(t.kind==='levels')t={...current(),levelStyles:t.levelStyles};
 const a=t.appearance,shape=a.nodeShape,rx=shape==='square'?0:shape==='pill'?6:3;
 const branch=a.lineColor||'#909090',dash=a.lineDash==='dashed'?'5 3':a.lineDash==='dotted'?'1 3':a.lineDash==='longdash'?'8 3':a.lineDash==='dashdot'?'6 3 1 3':'none';
 const path=a.lineStyle==='elbow'?'M27 18H36V7H45 M36 18V29H45':a.lineStyle==='straight'?'M27 18L45 7 M27 18L45 29':'M27 18C37 18 35 7 45 7 M27 18C37 18 35 29 45 29';
 const node=(x,y,w,h)=>{if(shape==='none')return '';if(shape==='underline')return '<path d="M'+x+' '+(y+h)+'h'+w+'" stroke="#a3aaa6"/>';if(shape==='ellipse')return '<ellipse cx="'+(x+w/2)+'" cy="'+(y+h/2)+'" rx="'+(w/2)+'" ry="'+(h/2)+'" fill="#ffffff" stroke="#bdc4bf"/>';if(shape==='diamond'||shape==='hexagon'){const points=shape==='diamond'?[[x+w/2,y],[x+w,y+h/2],[x+w/2,y+h],[x,y+h/2]]:[[x+w/4,y],[x+3*w/4,y],[x+w,y+h/2],[x+3*w/4,y+h],[x+w/4,y+h],[x,y+h/2]];return '<polygon points="'+points.map(p=>p.join(',')).join(' ')+'" fill="#ffffff" stroke="#bdc4bf"/>';}return '<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="'+rx+'" fill="#ffffff" stroke="#bdc4bf"/>';};
 const body='<path d="'+path+'" fill="none" stroke="'+C.esc(branch)+'" stroke-width="'+Math.min(2.5,a.lineWidth)+'" opacity="'+a.lineOpacity+'" stroke-dasharray="'+dash+'"/>'+node(6,12,21,12)+node(45,2,17,10)+node(45,24,17,10);
 return '<svg viewBox="0 0 68 36" aria-hidden="true"><g'+(t.layout==='left'?' transform="translate(68 0) scale(-1 1)"':'')+'>'+body+'</g></svg>';
}
function description(t){
 const levels=['root','first','deeper'].map((key,i)=>t.levelStyles?.[key]?['中心','主分支','子分支'][i]:'').filter(Boolean);
 if(t.kind==='levels')return '仅层级 · '+(levels.join('、')||'继承');
 const layout=t.appearance.layoutMode||t.layout,name=window.QisiEditorTools?.LAYOUTS.find(x=>x[0]===layout)?.[1]||({both:'双侧',left:'向左',right:'向右'}[layout]);
 return name+' · '+(t.appearance.pathMode==='orthogonal'?'直角折线':{curve:'曲线',elbow:'圆角折线',straight:'直线'}[t.appearance.lineStyle])+' · '+({auto:'默认形状',rounded:'圆角',square:'直角',pill:'胶囊',ellipse:'椭圆',diamond:'菱形',hexagon:'六边形',underline:'下划线',none:'仅文字'}[t.appearance.nodeShape])+(levels.length?' · 含层级':'');
}
function clearPreview(){hoverId='';stage?.clear('template');}
function close(focus=false){
 const was=open;open=false;openMapId='';if(pop)pop.hidden=true;
 trigger?.setAttribute('aria-expanded','false');clearPreview();
 if(was&&focus&&trigger?.isConnected)trigger.focus({preventScroll:true});
}
function position(){
 if(!open||!trigger?.isConnected)return;
 const d=$('inspector-dock').getBoundingClientRect(),r=trigger.getBoundingClientRect(),width=Math.min(260,d.width-20);
 pop.style.width=width+'px';pop.style.left=Math.max(10,Math.min(d.width-width-10,r.right-d.left-width))+'px';
 const below=d.bottom-r.bottom-12,above=r.top-d.top-12,max=Math.min(238,Math.max(below,above)-12);
 list.style.maxHeight=Math.max(50,max)+'px';
 const height=pop.getBoundingClientRect().height;let y=r.bottom-d.top+5;
 if(y+height>d.height-8)y=r.top-d.top-height-5;
 pop.style.top=Math.max(8,Math.min(d.height-height-8,y))+'px';
}
function renderList(s){
 const mark=s.defaultCandidates.length?'暂用':'默认';
 const signature=JSON.stringify([s.items,s.defaultId,mark,selected]);if(signature===listSignature)return;
 if(hoverId)clearPreview();
 listSignature=signature;list.replaceChildren();
 if(!s.items.length){const empty=document.createElement('p');empty.className='qisi-template-empty';empty.textContent='点击 ＋ 保存当前样式';list.append(empty);return;}
 for(const t of s.items){
  const b=document.createElement('button');b.type='button';b.className='qisi-template-option';b.dataset.templateId=t.id;b.setAttribute('role','option');b.setAttribute('aria-selected',String(t.id===selected));b.tabIndex=-1;
  b.innerHTML='<span class="qisi-template-sample">'+miniature(t)+'</span><span class="qisi-template-option-text"><span class="qisi-template-name"></span><small></small></span><span class="qisi-template-badge"></span><span class="qisi-template-check" aria-hidden="true">✓</span>';
  b.querySelector('.qisi-template-name').textContent=t.name;b.querySelector('small').textContent=(t.kind==='levels'?'':'主题 · ')+description(t);
  const badge=b.querySelector('.qisi-template-badge');badge.textContent=mark;badge.hidden=t.id!==s.defaultId;
  b.setAttribute('aria-label',t.name+(t.id===s.defaultId?'，'+mark:'')+'，'+description(t));
  b.addEventListener('pointerenter',()=>preview(t));b.addEventListener('pointerleave',clearPreview);b.addEventListener('focus',()=>preview(t));b.addEventListener('blur',clearPreview);
  b.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();apply(t);});list.append(b);
 }
}
function preview(t,candidate=false){
 if((!open&&!candidate)||hoverId===t.id||appearance?.state.conflict)return;
 clearPreview();try{if(stage?.show({kind:'qisi-template',template:t},'template'))hoverId=t.id;}catch(e){notice(e.message,true);}
}
function show(keyboard=false){
 sync();if(!trigger?.isConnected)return;
 visualUI?.cancel();open=true;openMapId=appearance.map().id;renderList(store());pop.hidden=false;trigger.setAttribute('aria-expanded','true');position();
 const chosen=list.querySelector('[aria-selected=true]')||list.querySelector('[role=option]');
 if(chosen){list.scrollTop=Math.max(0,chosen.offsetTop-list.clientHeight/2+chosen.offsetHeight/2);if(keyboard)chosen.focus({preventScroll:true});}
}
function apply(t){
 close();if(!appearance||appearance.state.conflict){notice('请先处理其他窗口的更新。',true);return;}
 appearance.finishEdit();levelPanel?.reset();
 const ok=appearance.commit(m=>Core.apply(m,t),t.kind==='levels'?'应用层级样式':'应用样式模板');
 if(ok!==false||matches(t,current())){selected=t.id;selectionVersion++;}
 appearanceUI.refresh();schedule();
}
function sameContext(entry){
 return entry.mapId===appearance.map().id&&entry.selection===selectionVersion;
}
function pendingSave(style){
 if(!writes.size)return;
 const key=fingerprint(style);
 return [...writes].find(e=>e.action.style&&sameContext(e)&&fingerprint(e.action.style)===key);
}
function selectSaved(entry){
 if(sameContext(entry)&&matches(entry.action.style,current()))selected=entry.action.id;
}
// Only link complementary clicks on this unconfirmed snapshot. Never mutate
// an already submitted request or collapse distinct catalog entries by value.
function advanceWrite(entry){
 const {action,follow}=entry;
 if(!follow)return false;
 if(action.type==='save'){
  if(!Core.satisfied(confirmed,action))return false;
  selectSaved(entry);
  const name=confirmed.items.find(t=>t.id===action.id).name;
  notice('已保存为'+name+'。');
  entry.label='将「'+name+'」设为默认';
 }else{
  // Default-first normally includes the save. If a competing decision won,
  // still honor the user's separate save without overriding that decision.
  if(Core.sameDefault(confirmed,action)||Core.satisfied(confirmed,follow))return false;
  entry.label='保存样式（'+description(follow.style)+'）';
  notice('默认样式已有变化，保留最新选择。');
 }
 entry.action=follow;entry.follow=null;
 return true;
}
function completeWrite(entry){
 writes.delete(entry);
 const {type,id}=entry.action,t=confirmed.items.find(item=>item.id===id);
 if((type==='save'||type==='saveDefault')&&t){selectSaved(entry);notice('已保存为'+t.name+(type==='saveDefault'?'，并设为新图默认。':'。'));}
 if(type==='resolve'&&t&&newMapBody()){
  const p=document.createElement('p');p.className='qisi-default-result';
  p.textContent='已将「'+t.name+'」设为新图默认样式，其他模板仍保留。';
  newMapBody().append(p);
 }
}
function reconcileWrite(entry){
 // A reconnect can advance the retry button to the outstanding step, but
 // only an explicit click may send it.
 advanceWrite(entry);
 const {type,id}=entry.action;
 if(Core.satisfied(confirmed,entry.action))completeWrite(entry);
 else if(type!=='save'&&(!Core.sameDefault(confirmed,entry.action)||type!=='saveDefault'&&!Core.sameTarget(confirmed,entry.action)||
         type==='resolve'&&!confirmed.defaultCandidates.includes(id))){
  writes.delete(entry);
  notice('默认样式或候选已有变化，已保留最新选择。',true);
 }
}
function submit(action){
 // A second click on the same control is also a retry. Preserve the original
 // style even if the user changes maps while disconnected.
 const existing=!action.style&&[...writes].find(({action:a})=>
  a.type===action.type&&a.id===action.id&&a.expectedStyle===action.expectedStyle&&
  a.expectedDefault===action.expectedDefault&&a.expectedDecision===action.expectedDecision);
 if(existing)return attemptWrite(existing);
 const name=confirmed.items.find(t=>t.id===action.id)?.name;
 const label=action.style?(action.type==='saveDefault'?'保存并设为新图默认':'保存样式')+'（'+description(action.style)+'）':
  action.type==='clear'?'取消「'+name+'」的默认设置':'将「'+name+'」设为默认';
 const entry={action,label,busy:false,mapId:appearance.map().id,selection:selectionVersion};
 writes.add(entry);return attemptWrite(entry);
}
async function attemptWrite(entry){
 if(entry.busy||!writes.has(entry))return;
 entry.busy=true;schedule();
 await enqueue(entry.action,entry);
 entry.busy=false;
 reconcileWrite(entry);
 if(writes.has(entry)&&!newMapBody()&&!host?.getClientRects().length)notice(entry.label+'尚未确认，可在样式模板中重试。',true);
 schedule();
}
function renderWrites(parent,inPrompt){
 const existing=parent.querySelector('.qisi-style-writes');
 const entries=[...writes].filter(e=>!inPrompt||e.action.type!=='save'||e.follow);
 if(!entries.length){existing?.remove();return;}
 const signature=JSON.stringify(entries.map(e=>[e.action.id,e.label,e.busy]));
 if(existing?.dataset.signature===signature)return;
 const box=document.createElement('div');box.className='qisi-style-writes';box.dataset.signature=signature;
 box.setAttribute('role','status');
 for(const entry of entries){
  const row=document.createElement('div'),label=document.createElement('span');row.append(label);
  label.textContent=entry.label+(entry.busy?'，正在确认…':'尚未确认。本页保留此次操作，重试会先核对。');
  if(!entry.busy){
   const again=document.createElement('button');again.type='button';again.textContent='重试';
   again.dataset.styleRetry=entry.action.type;
   again.addEventListener('click',()=>attemptWrite(entry));row.append(again);
  }
  box.append(row);
 }
 if(existing)existing.replaceWith(box);else parent.append(box);
}
function save(levelsOnly=false){
 appearance?.finishEdit();const snap=current();if(!snap)return;
 const style=levelsOnly?{kind:'levels',levelStyles:snap.levelStyles||{}}:snap;
 const pending=pendingSave(style);
 if(pending){
  if(pending.action.type==='saveDefault')pending.follow={type:'save',id:pending.action.id,style};
  return attemptWrite(pending);
 }
 submit({type:'save',id:C.uid('style'),style});
}
function matches(t,snap){return t.kind==='levels'?Core.rulesKey(t)===Core.rulesKey(snap):fingerprint(t)===fingerprint(snap);}
function themeFor(s,snap){
 const candidates=s.items.filter(t=>t.kind!=='levels'&&matches(t,snap));
 return candidates.find(t=>t.id===selected)||candidates.find(t=>t.id===s.defaultId)||candidates[0];
}
function setDefault(){
 const s=store(),snap=current(),pending=pendingSave(snap);
 const prior={expectedDefault:s.defaultId,expectedDecision:Core.decisionKey(s)};
 if(pending){
  if(pending.action.type==='save'&&!pending.follow){
   pending.follow={type:'choose',id:pending.action.id,expectedStyle:fingerprint(snap),...prior};
   pending.label='保存并设为新图默认（'+description(snap)+'）';
   schedule();
  }
  return attemptWrite(pending);
 }
 const theme=themeFor(s,snap);
 if(!theme)return submit({type:'saveDefault',id:C.uid('style'),style:snap,...prior});
 const type=s.defaultCandidates.includes(theme.id)?'resolve':s.defaultId===theme.id?'clear':'choose';
 submit({type,id:theme.id,expectedStyle:fingerprint(theme),...prior});
}
async function remove(){
 const s=store(),t=s.items.find(t=>t.id===selected);if(!t||!confirm('删除“'+t.name+'”？'))return;
 if(await enqueue({type:'remove',id:t.id})&&selected===t.id){selected='';sync();}
}
function origin(s,id){
 const keys=Object.keys(s.sources);
 const matches=keys.filter(key=>s.sources[key]?.entries?.some(e=>e.id===id));
 let own=lastLegacy?.src?.sourceId;
 if(!own)try{own=localStorage.getItem(sourceKey);}catch{}
 if(!matches.length)return '来源未记录';
 if(matches.includes(own))return matches.length>1?'多个来源，含此端':'此端迁入';
 if(matches.length>1)return '多个来源迁入';
 if(own&&keys.length===2)return '其他来源迁入';
 return (own?'其他来源 ':'迁入来源 ')+(keys.indexOf(matches[0])+1);
}
function differences(t,candidates){
 const a=t.appearance;
 const more=[];
 for(const [key,label] of Object.entries({background:'底色',lineColor:'线色',lineWidth:'线宽',lineOpacity:'线条不透明度',
  pattern:'底纹',patternColor:'纹色',lineDash:'线型',fontFamily:'字体',horizontalGap:'水平间距',verticalGap:'垂直间距'})){
  if(!candidates.some(other=>other.appearance[key]!==a[key]))continue;
  const value=a[key],name=({dots:'点阵',grid:'网格',none:'无',solid:'实线',dashed:'虚线',dotted:'点线',longdash:'长虚线',dashdot:'点划线'})[value];
  const font=key==='fontFamily'&&window.QisiEditorTools?.FONT_OPTIONS?.find(x=>x[0]===value)?.[1];
  more.push(label+' '+(font||name||value||'自动'));
 }
 return more.join(' · ');
}
function renderCandidates(parent,s,inPrompt=false){
 const existing=parent.querySelector('.qisi-default-choice');
 if(!s.defaultCandidates.length){
  if(existing&&!inPrompt&&!open&&hoverId)clearPreview();
  existing?.remove();return;
 }
 const candidates=s.defaultCandidates.map(id=>s.items.find(t=>t.id===id));
 const signature=JSON.stringify([s.defaultId,candidates,candidates.map(t=>origin(s,t.id))]);
 if(existing?.dataset.signature===signature)return;
 const box=document.createElement('div');box.className='qisi-default-choice';box.dataset.signature=signature;
 const prompt=document.createElement('p');
 prompt.textContent='旧默认样式不同，尚未选定。点击一项设为默认，只影响新图，其他模板仍保留。'+
  (inPrompt?'也可直接创建，暂用标注的样式。':'');
 box.append(prompt);
 for(const t of candidates){
  const b=document.createElement('button');b.type='button';b.className='qisi-template-option';b.dataset.defaultCandidate=t.id;
  b.innerHTML='<span class="qisi-template-sample">'+miniature(t)+'</span><span class="qisi-template-option-text"><span class="qisi-template-name"></span><small></small></span>';
  b.querySelector('.qisi-template-sample').style.backgroundColor=t.appearance.background;
  b.querySelector('.qisi-template-name').textContent=(t.id===s.defaultId?'暂用 · ':'')+origin(s,t.id)+' · '+t.name;
  b.querySelector('small').textContent=[description(t),differences(t,candidates)].filter(Boolean).join(' · ');
  b.title='新图使用「'+t.name+'」 · '+description(t);
  if(!inPrompt){
   b.addEventListener('pointerenter',()=>preview(t,true));b.addEventListener('pointerleave',clearPreview);
   b.addEventListener('focus',()=>preview(t,true));b.addEventListener('blur',clearPreview);
  }
  b.addEventListener('click',()=>{if(!inPrompt)clearPreview();submit({type:'resolve',id:t.id,expectedDefault:s.defaultId,expectedDecision:Core.decisionKey(s),expectedStyle:fingerprint(t)});});
  box.append(b);
 }
 if(existing)existing.replaceWith(box);else parent.append(box);
}
function newMapBody(){
 const input=$('prompt-input'),body=$('modal-body');
 if(!$('modal')?.open||!input||!body.contains(input))return null;
 const title=input.getAttribute('aria-label')||$('modal-title').textContent.trim();
 return title==='新建导图'||title==='新建空白导图'?body:null;
}
function bindBlankMap(){
 const modal=$('modal');
 let pending;
 function currentForm(form){
  return newMapBody()===form.body&&$('prompt-input')===form.input&&form.button.isConnected;
 }
 function stop(){
  if(!pending)return;
  const {button,caption,timer}=pending;pending=null;
  clearTimeout(timer);button.disabled=false;button.removeAttribute('aria-busy');button.textContent=caption;
 }
 function proceed(form,style){
  if(!currentForm(form))return;
  stop();
  if(!form.input.value.trim()){form.input.focus();return;}
  handoff={input:form.input,style};
  try{form.button.click();}finally{handoff=null;}
 }
 function offer(form){
  const {body,button}=form;
  button.textContent='重试并创建';button.dataset.newMapStyle='retry';
  const box=document.createElement('section');box.className='qisi-new-map-fallback';
  const message=document.createElement('p');message.setAttribute('role','alert');
  message.textContent='暂时无法确认最新默认样式。可以重试，也可以只为这张图选择样式。不会更改默认设置。';
  box.append(message);
  function option(key,label,style){
   const b=document.createElement('button');
   b.type='button';b.className='button';b.dataset.newMapStyle=key;b.textContent=label;
   b.addEventListener('click',()=>{if(b.isConnected)proceed(form,style);});
   box.append(b);
  }
  // Freeze the displayed offer. A notification or late reply must not
  // silently change which style the user just agreed to use.
  const item=confirmed.items.find(t=>t.id===confirmed.defaultId&&t.kind==='theme');
  if(item){
   const info=document.createElement('p');
   info.textContent='此端暂存的「'+item.name+'」可能已过期。'+description(item)+' · 底色 '+item.appearance.background;
   box.append(info);
   option('cached','用暂存样式创建',Core.snapshot(item));
  }
  option('builtin','用内置样式创建',null);
  const previous=body.querySelector('.qisi-new-map-fallback');
  if(previous)previous.replaceWith(box);else body.append(box);
 }
 async function check(e){
  const body=newMapBody();if(!body||handoff)return;
  const input=$('prompt-input'),button=$('modal-actions').querySelector('button.primary');
  if(!button)return;
  if(e.type==='keydown'){
   if(e.target!==input||e.key!=='Enter')return;
   if(e.isComposing||e.keyCode===229){e.stopPropagation();return;}
  }else if(!button.contains(e.target)){
   if(e.target.closest('[data-default-candidate],[data-style-retry]'))stop();
   return;
  }
  // Keep the original prompt mounted. Only resume its native handler when
  // the host confirms a result or the user explicitly chooses a fallback.
  e.preventDefault();e.stopPropagation();
  if(!input.value.trim()){input.focus();return;}
  if(pending&&currentForm(pending))return;
  stop();
  const form=pending={body,input,button,caption:button.textContent};
  const active=()=>pending===form&&currentForm(form);
  button.disabled=true;button.setAttribute('aria-busy','true');
  form.timer=setTimeout(()=>{if(active())button.textContent='正在核对样式…';},350);
  let style;
  try{style=await readForCreation(active);}
  catch{if(active()){stop();offer(form);}return;}
  if(active())proceed(form,style);
 }
 modal.addEventListener('click',check,true);
 modal.addEventListener('keydown',check,true);
 for(const event of ['input','compositionstart'])modal.addEventListener(event,e=>{if(e.target===pending?.input)stop();});
 modal.addEventListener('close',()=>{if(pending&&!currentForm(pending))stop();});
}
function createHost(body){
 host=document.createElement('div');host.id='qisi-style-templates';host.className='qisi-style-templates';
 host.innerHTML='<div class="ql-header"><label for="qisi-style-template-trigger">导图样式</label><select id="qisi-style-template-select" hidden tabindex="-1" aria-hidden="true"></select><button type="button" id="qisi-style-template-trigger" class="visual-picker-trigger qisi-template-trigger" aria-haspopup="listbox" aria-expanded="false" aria-controls="qisi-template-list"><span class="qisi-template-current">我的样式</span><span class="visual-picker-chevron" aria-hidden="true">⌄</span></button><button type="button" data-qisi-style="delete" title="删除所选模板" aria-label="删除所选模板">×</button></div>'+
  '<div class="ql-editor"></div><div class="qisi-style-template-actions"><button type="button" data-qisi-style="save" title="保存当前样式为新模板" aria-label="保存当前样式为新模板">＋ 保存样式</button><button type="button" data-qisi-style="default" title="设为新图默认">☆ 设为新图默认</button></div>';
 levelPanel??=window.QisiLevelPanel?.create(appearance,schedule,()=>save(true));
 body.prepend(host);trigger=$('qisi-style-template-trigger');select=$('qisi-style-template-select');
 trigger.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();open?close():show();});
 trigger.addEventListener('keydown',e=>{if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();show(true);}});
 select.addEventListener('change',()=>{const t=store().items.find(t=>t.id===select.value);if(t)apply(t);});
 host.addEventListener('click',e=>{const b=e.target.closest('[data-qisi-style]');if(!b)return;e.preventDefault();close();({save,default:setDefault,delete:remove}[b.dataset.qisiStyle])?.();});
}
function sync(){
 queued=false;if(!appearance||!window.Zhijian)return;
 const prompt=newMapBody();
 if(prompt){renderCandidates(prompt,store(),true);renderWrites(prompt,true);}
 const body=$('appearance-content'),diagram=appearance.state.inspectorMode==='diagram'&&!$('appearance-panel').hidden;
 body.querySelectorAll('[data-reset-diagram],[data-reset-nodes]').forEach(el=>el.remove());
 const batchNote=$('inspector-content-pane')?.querySelector('.batch-note');
 if(batchNote&&batchNote.textContent!=='分支颜色应用到整条后续分支；其余样式只修改所选节点。')batchNote.textContent='分支颜色应用到整条后续分支；其余样式只修改所选节点。';
 if(!diagram){close();levelPanel?.reset();return;}
 if(open&&(!host?.isConnected||openMapId!==appearance.map().id||$('inspector-dock').classList.contains('collapsed')))close();
 if(!host?.isConnected)createHost(body);
 const s=store(),snap=current(),theme=themeFor(s,snap);
 if(!s.items.some(t=>t.id===selected&&matches(t,snap)))selected=theme?.id||'';
 const mark=s.defaultCandidates.length?' · 暂用':' · 默认',optionsKey=JSON.stringify([s.items,s.defaultId,mark]);
 if(select.dataset.signature!==optionsKey){select.dataset.signature=optionsKey;select.replaceChildren(new Option('当前样式',''));for(const t of s.items)select.add(new Option(t.name+(t.id===s.defaultId?mark:''),t.id));}
 select.value=selected;const chosen=s.items.find(t=>t.id===selected),label=chosen?.name||'我的样式',text=trigger.querySelector('.qisi-template-current');
 if(text.textContent!==label)text.textContent=label;
 trigger.title=chosen?chosen.name+(chosen.id===s.defaultId?mark:''):'选择已保存的样式模板';
 trigger.setAttribute('aria-label','样式模板，'+trigger.title);
 const star=host.querySelector('[data-qisi-style=default]'),del=host.querySelector('[data-qisi-style=delete]'),isDefault=!!theme&&theme.id===s.defaultId&&!s.defaultCandidates.length&&!pendingSave(snap);
 del.disabled=del.hidden=!chosen;const glyph=isDefault?'★ 已设为默认':'☆ 设为新图默认';if(star.textContent!==glyph)star.textContent=glyph;
 star.setAttribute('aria-pressed',String(isDefault));star.title=isDefault?'取消默认模板':theme?'设为默认模板':'保存当前样式并设为新图默认';
 star.setAttribute('aria-label',star.title);
 levelPanel?.render(host.querySelector('.ql-editor'),!!theme);
 const a=snap.appearance;
 const values=[window.QisiEditorTools.LAYOUTS.find(x=>x[0]===(a.layoutMode||snap.layout))?.[1],a.background,a.pathMode?'直角折线':{curve:'平滑曲线',straight:'直线',elbow:'圆角折线'}[a.lineStyle]];
 body.querySelectorAll(':scope > details > summary').forEach((el,i)=>{
  if(values[i]&&el.dataset.value!==values[i])el.dataset.value=values[i];
 });
 renderCandidates(host,s);renderWrites(host,false);
 if(open){renderList(s);position();}
}
function schedule(){if(!queued){queued=true;requestAnimationFrame(sync);}}
window.addEventListener('load',()=>{
 bindBlankMap();
 const dock=$('inspector-dock');pop=document.createElement('div');pop.id='qisi-template-popover';pop.className='visual-picker-popover qisi-template-popover';pop.hidden=true;
 list=document.createElement('div');list.id='qisi-template-list';list.className='qisi-template-list';list.setAttribute('role','listbox');list.setAttribute('aria-label','样式模板');pop.append(list);dock.append(pop);
 const content=document.createElement('button');content.type='button';content.className='ql-content';content.dataset.action='templates';
 content.textContent='内容模板 · 另建导图';content.addEventListener('click',()=>close());pop.append(content);
 document.addEventListener('pointerdown',e=>{if(open&&!pop.contains(e.target)&&!trigger?.contains(e.target))close();},true);
 document.addEventListener('keydown',e=>{
  if(!open||e.isComposing)return;
  if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();close(true);}
  else if(e.key==='F4'||e.key==='Tab')close();
  else if(pop.contains(e.target)&&['ArrowDown','ArrowUp','Home','End'].includes(e.key)){
   e.preventDefault();const options=[...list.querySelectorAll('[role=option]')];if(!options.length)return;
   const index=options.indexOf(document.activeElement),next=e.key==='Home'?0:e.key==='End'?options.length-1:Math.max(0,Math.min(options.length-1,index+(e.key==='ArrowDown'?1:-1)));
   options[next].focus({preventScroll:true});const o=options[next];if(o.offsetTop<list.scrollTop)list.scrollTop=o.offsetTop;else if(o.offsetTop+o.offsetHeight>list.scrollTop+list.clientHeight)list.scrollTop=o.offsetTop+o.offsetHeight-list.clientHeight;
  }
 },true);
 dock.addEventListener('scroll',e=>{if(open&&!pop.contains(e.target))close();},{capture:true,passive:true});
 window.addEventListener('blur',()=>close());window.addEventListener('resize',position);
 window.addEventListener('storage',e=>{if([key,legacyKey,localKey].includes(e.key))refresh();});
 window.addEventListener('online',refresh);window.addEventListener('focus',refresh);
 window.addEventListener('pageshow',e=>{if(e.persisted)refresh();});
 const observer=new MutationObserver(schedule);observer.observe($('appearance-content'),{childList:true,subtree:true});observer.observe(dock,{attributes:true,attributeFilter:['class','data-mode']});
 observer.observe($('modal-body'),{childList:true});observer.observe($('modal'),{attributes:true,attributeFilter:['open']});
 observer.observe($('save-status'),{childList:true,subtree:true});document.addEventListener('change',schedule);
 sync();refresh();
},{once:true});
})();
