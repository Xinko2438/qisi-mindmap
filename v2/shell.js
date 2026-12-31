/* 栖思正式版外壳。复用既有编辑引擎，不替换导图逻辑。 */
(()=>{
'use strict';
const $=id=>document.getElementById(id),seed=JSON.parse($('seed').textContent),prefix='zhijian:v1:'+seed.libraryId;
// The formal shell no longer exposes the legacy save-details modal. Keep storage/export behavior intact.
if(window.ZWorkspace?.create){
 const createWorkspace=window.ZWorkspace.create;
 window.ZWorkspace={...window.ZWorkspace,create(api){const ui=createWorkspace(api),handle=ui.handle.bind(ui);return{...ui,handle(name){if(name==='save-details')return true;return handle(name);}};}};
}
function scrubRemovedCommands(){const list=$('command-results');if(!list)return;for(const row of list.querySelectorAll('[data-command-index]')){const title=row.querySelector('strong')?.textContent,detail=row.querySelector('small');if(title==='保存与备份状态'){row.remove();continue;}if(title==='显示收起侧栏'&&detail)detail.textContent='A';if(title==='收起或展开右侧编辑器'&&detail)detail.textContent='B / F4';}}
// UI state is separate from maps. A fresh page opens on the canvas, not a settings panel.
try{
 const pref=JSON.parse(localStorage.getItem(prefix+':inspector')||'{}');
 localStorage.setItem(prefix+':inspector',JSON.stringify({...pref,collapsed:true,width:Number.isFinite(pref.width)?pref.width:320,folds:pref.folds||{}}));
 if(localStorage.getItem(prefix+':ui')===null)localStorage.setItem(prefix+':ui',JSON.stringify({sidebarWidth:248,noteFont:15,librarySort:'updated'}));
}catch{}
let ready=false,queued=false,navMode='outline';
function action(name){const b=document.createElement('button');b.dataset.action=name;b.hidden=true;document.body.append(b);b.click();b.remove();}
function viewOpen(open){const pop=$('qisi-view-popover'),trigger=document.querySelector('.qisi-view-trigger');pop.hidden=!open;trigger.setAttribute('aria-expanded',String(open));}
function ensureNavigation(){if($('sidebar').hidden)action('toggle-sidebar');}
function sync(){
 queued=false;if(!window.Zhijian)return;
 const state=Zhijian.getState(),name=$('document-title').textContent||'未命名导图',title='栖思 · '+name;
 if(document.title!==title)document.title=title;
 if($('legacy-zoom-label').textContent!==$('zoom-label').textContent)$('legacy-zoom-label').textContent=$('zoom-label').textContent;
 const library=$('tab-library').getAttribute('aria-selected')==='true';if(!library)navMode='outline';else if(navMode==='outline')navMode='library';
 for(const b of document.querySelectorAll('[data-v2-nav]')){const active=b.dataset.v2Nav===navMode;b.classList.toggle('active',active);b.setAttribute('aria-current',active?'page':'false');}
 document.querySelector('.brand-toggle').setAttribute('aria-expanded',String(!$('sidebar').hidden));
 const dock=$('inspector-dock'),offset=state.inspectorCollapsed?0:dock.getBoundingClientRect().width;$('canvas-area').style.setProperty('--qisi-inspector-offset',offset+'px');
 const inspectorToggle=$('inspector-toggle');if(inspectorToggle)inspectorToggle.title=(state.inspectorCollapsed?'展开':'收起')+'编辑面板 · B / F4';
 if($('modal').open&&$('modal-title').textContent==='使用与数据安全'){for(const row of document.querySelectorAll('#modal-body .help-row')){const label=row.querySelector('span')?.textContent,key=row.querySelector('kbd');if(!key)continue;if(label==='选中即快速编辑 / 收起右栏')key.textContent='右侧属性 / B / F4';else if(label==='图片 / 表格 / 备注 / 属性')key.textContent='I / T / N / B';else if(label==='建立关系线 / 备注 / 外观 / 侧栏')key.textContent='Ctrl L / N / B / A';else if(label==='画布、连线与节点样式')key.textContent='右键 / 菜单 / B';else if(label==='展开 / 收起')key.textContent='Space 进入编辑（或点击折点）';}}
 if(!state.inspectorCollapsed)viewOpen(false);
}
function schedule(){if(queued)return;queued=true;requestAnimationFrame(sync);}
function toggleInspector(){const s=Zhijian.getState(),dock=$('inspector-dock');if(!s.inspectorCollapsed){if(dock.classList.contains('qisi-closing'))return;const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;if(reduce){action('toggle-inspector');schedule();return;}dock.classList.add('qisi-closing');setTimeout(()=>{dock.classList.remove('qisi-closing');if(!Zhijian.getState().inspectorCollapsed)action('toggle-inspector');schedule();},145);return;}action('appearance');schedule();}
function install(){
 if(ready||!window.Zhijian)return;ready=true;
 document.addEventListener('click',e=>{
  const nav=e.target.closest('[data-v2-nav]');
  if(nav){e.preventDefault();ensureNavigation();const mode=nav.dataset.v2Nav;navMode=mode;action(mode==='outline'?'tab-outline':'tab-library');if(mode!=='outline'){const sort=$('library-sort');sort.value=mode==='recent'?'updated':'manual';sort.dispatchEvent(new Event('change',{bubbles:true}));}schedule();return;}
  const command=e.target.closest('[data-v2-command]');
  if(command?.dataset.v2Command==='view-controls'){e.preventDefault();viewOpen($('qisi-view-popover').hidden);return;}
  if(e.isTrusted&&!e.target.closest('.qisi-view-control'))viewOpen(false);
  if(e.isTrusted&&!e.target.closest('.qisi-rail,.brand-toggle,dialog')&&!$('sidebar').hidden)action('toggle-sidebar');
  schedule();
 });
 document.addEventListener('keydown',e=>{
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k')queueMicrotask(scrubRemovedCommands);
  if(e.isComposing||e.target.closest('input,textarea,select,[contenteditable=true],dialog'))return;
  const k=e.key.toLowerCase();
  if(!e.ctrlKey&&!e.metaKey&&!e.altKey&&(k==='a'||k==='b')){
   e.preventDefault();e.stopImmediatePropagation();if(k==='a')action('toggle-sidebar');else toggleInspector();return;
  }
  if(e.key!=='Escape')return;
  if(!$('qisi-view-popover').hidden){e.preventDefault();e.stopImmediatePropagation();viewOpen(false);document.querySelector('.qisi-view-trigger').focus();}
  else if(!$('sidebar').hidden&&$('popup-menu').hidden&&!document.querySelector('#visual-picker-popover:not([hidden]),#qisi-template-popover:not([hidden])')){e.preventDefault();e.stopImmediatePropagation();action('toggle-sidebar');$('canvas').focus();}
 },true);
 document.addEventListener('keydown',schedule);document.addEventListener('pointerup',schedule);
 document.addEventListener('input',e=>{if(e.target?.id==='command-input')queueMicrotask(scrubRemovedCommands);});
 window.addEventListener('blur',()=>viewOpen(false));
 const observer=new MutationObserver(schedule);
 for(const id of ['document-title','save-status','node-stats','selection-status','zoom-label'])observer.observe($(id),{childList:true,characterData:true,subtree:true});
 observer.observe(document.querySelector('head>title'),{childList:true});observer.observe($('sidebar'),{attributes:true,attributeFilter:['hidden']});observer.observe($('inspector-dock'),{attributes:true,attributeFilter:['class','data-mode']});
 window.QisiApp=Object.freeze({version:'__QISI_VERSION__',engineVersion:Zhijian.version,storageKey:prefix,brand:'栖思',theme:'neutral-white',getState:()=>({leftExpanded:!$('sidebar').hidden,navMode,ready,presetUpdate:window.QisiPresetTheme?.result||null})});window.QisiV2=window.QisiApp;
 sync();
}
window.addEventListener('load',install,{once:true});
})();
