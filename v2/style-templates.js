/* Stable template picker. Own DOM, shared appearance commits and preview stage. */
(()=>{
'use strict';
const $=id=>document.getElementById(id),C=window.ZCore,V=window.ZVisual;
const seed=JSON.parse($('seed').textContent),legacyKey='zhijian:v1:'+seed.libraryId+':style-templates-v1',key='zhijian:v1:'+seed.libraryId+':style-templates-v2';
let appearance,appearanceUI,stage,visualUI,queued=false,selected='',host,trigger,select,pop,list,open=false,openMapId='',hoverId='',listSignature='';
function notice(text,error=false){appearance?.toast(text,error);}
function store(){
 try{
  const current=localStorage.getItem(key),raw=JSON.parse(current===null?(localStorage.getItem(legacyKey)||'{}'):current),items=[],ids=new Set();
  for(const t of (Array.isArray(raw.items)?raw.items:[]).slice(0,30)){
   if(!t||typeof t.id!=='string'||t.id.length>120||ids.has(t.id)||typeof t.name!=='string'||!['both','left','right'].includes(t.layout))continue;
   try{items.push({id:t.id,name:t.name.slice(0,40),layout:t.layout,appearance:V.normalizeAppearance(t.appearance)});ids.add(t.id);}catch{}
  }
  return {items,defaultId:ids.has(raw.defaultId)?raw.defaultId:''};
 }catch{return {items:[],defaultId:''};}
}
function persist(s){try{localStorage.setItem(key,JSON.stringify(s));return true;}catch{notice('模板保存失败，请检查浏览器存储空间。',true);return false;}}
const originalNew=C.newMap;
C.newMap=function(...args){const m=originalNew(...args),s=store(),t=s.items.find(t=>t.id===s.defaultId);if(t){m.layout=t.layout;m.appearance={...t.appearance};}return m;};
const createAppearance=ZAppearance.create;
ZAppearance.create=function(api){appearance=api;appearanceUI=createAppearance(api);return appearanceUI;};
const createStage=ZCanvasInteractions.create;
ZCanvasInteractions.create=function(api){stage=createStage(api);return stage;};
const createChoices=ZVisualChoices.create;
ZVisualChoices.create=function(api){visualUI=createChoices(api);return visualUI;};
const trial=ZPreviewCore.trial;
ZPreviewCore.trial=function(m,spec){
 if(spec.kind!=='qisi-template')return trial(m,spec);
 const copy=C.clone(m);copy.layout=spec.template.layout;copy.appearance=V.normalizeAppearance(spec.template.appearance);return C.validateMap(copy);
};
function current(){const m=appearance?.map();return m?{layout:m.layout,appearance:V.normalizeAppearance(m.appearance)}:null;}
function fingerprint(t){return JSON.stringify({layout:t.layout,appearance:V.normalizeAppearance(t.appearance)});}
function miniature(t){
 const a=t.appearance,shape=a.nodeShape,rx=shape==='square'?0:shape==='pill'?6:3;
 const branch=a.lineColor||'#909090',dash=a.lineDash==='dashed'?'5 3':a.lineDash==='dotted'?'1 3':a.lineDash==='longdash'?'8 3':a.lineDash==='dashdot'?'6 3 1 3':'none';
 const path=a.lineStyle==='elbow'?'M27 18H36V7H45 M36 18V29H45':a.lineStyle==='straight'?'M27 18L45 7 M27 18L45 29':'M27 18C37 18 35 7 45 7 M27 18C37 18 35 29 45 29';
 const node=(x,y,w,h)=>{if(shape==='none')return '';if(shape==='underline')return '<path d="M'+x+' '+(y+h)+'h'+w+'" stroke="#a3aaa6"/>';if(shape==='ellipse')return '<ellipse cx="'+(x+w/2)+'" cy="'+(y+h/2)+'" rx="'+(w/2)+'" ry="'+(h/2)+'" fill="#ffffff" stroke="#bdc4bf"/>';if(shape==='diamond'||shape==='hexagon'){const points=shape==='diamond'?[[x+w/2,y],[x+w,y+h/2],[x+w/2,y+h],[x,y+h/2]]:[[x+w/4,y],[x+3*w/4,y],[x+w,y+h/2],[x+3*w/4,y+h],[x+w/4,y+h],[x,y+h/2]];return '<polygon points="'+points.map(p=>p.join(',')).join(' ')+'" fill="#ffffff" stroke="#bdc4bf"/>';}return '<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="'+rx+'" fill="#ffffff" stroke="#bdc4bf"/>';};
 const body='<path d="'+path+'" fill="none" stroke="'+C.esc(branch)+'" stroke-width="'+Math.min(2.5,a.lineWidth)+'" opacity="'+a.lineOpacity+'" stroke-dasharray="'+dash+'"/>'+node(6,12,21,12)+node(45,2,17,10)+node(45,24,17,10);
 return '<svg viewBox="0 0 68 36" aria-hidden="true"><g'+(t.layout==='left'?' transform="translate(68 0) scale(-1 1)"':'')+'>'+body+'</g></svg>';
}
function description(t){const layout=t.appearance.layoutMode||t.layout,name=window.QisiEditorTools?.LAYOUTS.find(x=>x[0]===layout)?.[1]||({both:'双侧',left:'向左',right:'向右'}[layout]);return name+' · '+(t.appearance.pathMode==='orthogonal'?'直角折线':{curve:'曲线',elbow:'圆角折线',straight:'直线'}[t.appearance.lineStyle])+' · '+({auto:'默认形状',rounded:'圆角',square:'直角',pill:'胶囊',ellipse:'椭圆',diamond:'菱形',hexagon:'六边形',underline:'下划线',none:'仅文字'}[t.appearance.nodeShape]);}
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
 const signature=JSON.stringify([s,selected]);if(signature===listSignature)return;
 listSignature=signature;list.replaceChildren();
 if(!s.items.length){const empty=document.createElement('p');empty.className='qisi-template-empty';empty.textContent='点击 ＋ 保存当前样式';list.append(empty);return;}
 for(const t of s.items){
  const b=document.createElement('button');b.type='button';b.className='qisi-template-option';b.dataset.templateId=t.id;b.setAttribute('role','option');b.setAttribute('aria-selected',String(t.id===selected));b.tabIndex=-1;
  b.innerHTML='<span class="qisi-template-sample">'+miniature(t)+'</span><span class="qisi-template-option-text"><span class="qisi-template-name"></span><small></small></span><span class="qisi-template-badge"></span><span class="qisi-template-check" aria-hidden="true">✓</span>';
  b.querySelector('.qisi-template-name').textContent=t.name;b.querySelector('small').textContent=description(t);
  const badge=b.querySelector('.qisi-template-badge');badge.textContent='默认';badge.hidden=t.id!==s.defaultId;
  b.setAttribute('aria-label',t.name+(t.id===s.defaultId?'，默认':'')+'，'+description(t));
  b.addEventListener('pointerenter',()=>preview(t));b.addEventListener('pointerleave',clearPreview);b.addEventListener('focus',()=>preview(t));b.addEventListener('blur',clearPreview);
  b.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();apply(t);});list.append(b);
 }
}
function preview(t){
 if(!open||hoverId===t.id||appearance?.state.conflict)return;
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
 appearance.finishEdit();
 const ok=appearance.commit(m=>{m.layout=t.layout;m.appearance=V.normalizeAppearance(t.appearance);},'应用样式模板');
 if(ok!==false||fingerprint(current())===fingerprint(t))selected=t.id;
 appearanceUI.refresh(true);schedule();
}
function save(){
 appearance?.finishEdit();const snap=current();if(!snap)return;
 const s=store();if(s.items.length>=30){notice('最多保存30个样式模板，请先删除不用的模板。');return;}
 const used=new Set(s.items.map(t=>t.name));let n=1;while(used.has('模板 '+n))n++;
 const t={id:C.uid('style'),name:'模板 '+n,...snap};s.items.push(t);
 if(persist(s)){selected=t.id;sync();notice('已保存为'+t.name+'。');}
}
function setDefault(){
 const s=store();if(!s.items.some(t=>t.id===selected))return;
 s.defaultId=s.defaultId===selected?'':selected;if(persist(s))sync();
}
function remove(){
 const s=store(),t=s.items.find(t=>t.id===selected);if(!t||!confirm('删除“'+t.name+'”？'))return;
 s.items=s.items.filter(x=>x.id!==t.id);if(s.defaultId===t.id)s.defaultId='';
 if(persist(s)){selected='';sync();}
}
function createHost(body){
 host=document.createElement('div');host.id='qisi-style-templates';host.className='qisi-style-templates';
 host.innerHTML='<label for="qisi-style-template-trigger">样式模板</label><select id="qisi-style-template-select" hidden tabindex="-1" aria-hidden="true"></select><button type="button" id="qisi-style-template-trigger" class="visual-picker-trigger qisi-template-trigger" aria-haspopup="listbox" aria-expanded="false" aria-controls="qisi-template-list"><span class="qisi-template-current">选择模板</span><span class="visual-picker-chevron" aria-hidden="true">⌄</span></button><div class="qisi-style-template-actions"><button type="button" data-qisi-style="save" title="保存当前样式为新模板" aria-label="保存当前样式为新模板">＋</button><button type="button" data-qisi-style="default" title="设为默认模板" aria-label="设为默认模板">☆</button><button type="button" data-qisi-style="delete" title="删除所选模板" aria-label="删除所选模板">×</button></div>';
 body.prepend(host);trigger=$('qisi-style-template-trigger');select=$('qisi-style-template-select');
 trigger.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();open?close():show();});
 trigger.addEventListener('keydown',e=>{if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();show(true);}});
 select.addEventListener('change',()=>{const t=store().items.find(t=>t.id===select.value);if(t)apply(t);});
 host.addEventListener('click',e=>{const b=e.target.closest('[data-qisi-style]');if(!b)return;e.preventDefault();close();({save,default:setDefault,delete:remove}[b.dataset.qisiStyle])?.();});
}
function sync(){
 queued=false;if(!appearance||!window.Zhijian)return;
 const body=$('appearance-content'),diagram=appearance.state.inspectorMode==='diagram'&&!$('appearance-panel').hidden;
 body.querySelectorAll('[data-reset-diagram],[data-reset-nodes]').forEach(el=>el.remove());
 const batchNote=$('inspector-content-pane')?.querySelector('.batch-note');
 if(batchNote&&batchNote.textContent!=='分支颜色应用到整条后续分支；其余样式只修改所选节点。')batchNote.textContent='分支颜色应用到整条后续分支；其余样式只修改所选节点。';
 if(!diagram){close();return;}
 if(open&&(!host?.isConnected||openMapId!==appearance.map().id||$('inspector-dock').classList.contains('collapsed')))close();
 if(!host?.isConnected)createHost(body);
 const s=store(),f=fingerprint(current()),matches=s.items.filter(t=>fingerprint(t)===f);
 if(!matches.some(t=>t.id===selected))selected=(matches.find(t=>t.id===s.defaultId)||matches[0])?.id||'';
 const optionsKey=JSON.stringify(s);
 if(select.dataset.signature!==optionsKey){select.dataset.signature=optionsKey;select.replaceChildren(new Option('当前样式',''));for(const t of s.items)select.add(new Option(t.name+(t.id===s.defaultId?' · 默认':''),t.id));}
 select.value=selected;const chosen=s.items.find(t=>t.id===selected),label=chosen?.name||'当前样式',text=trigger.querySelector('.qisi-template-current');
 if(text.textContent!==label)text.textContent=label;
 trigger.title=chosen?chosen.name+(chosen.id===s.defaultId?' · 默认':''):'选择已保存的样式模板';
 trigger.setAttribute('aria-label','样式模板，'+trigger.title);
 const star=host.querySelector('[data-qisi-style=default]'),del=host.querySelector('[data-qisi-style=delete]'),isDefault=!!selected&&selected===s.defaultId;
 star.disabled=del.disabled=!chosen;const glyph=isDefault?'★':'☆';if(star.textContent!==glyph)star.textContent=glyph;
 star.setAttribute('aria-pressed',String(isDefault));star.title=isDefault?'取消默认模板':'设为默认模板';
 if(open){renderList(s);position();}
}
function schedule(){if(!queued){queued=true;requestAnimationFrame(sync);}}
window.addEventListener('load',()=>{
 const dock=$('inspector-dock');pop=document.createElement('div');pop.id='qisi-template-popover';pop.className='visual-picker-popover qisi-template-popover';pop.hidden=true;
 list=document.createElement('div');list.id='qisi-template-list';list.className='qisi-template-list';list.setAttribute('role','listbox');list.setAttribute('aria-label','样式模板');pop.append(list);dock.append(pop);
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
 window.addEventListener('blur',()=>close());window.addEventListener('resize',position);window.addEventListener('storage',e=>{if(e.key===key){close();schedule();}});
 const observer=new MutationObserver(schedule);observer.observe($('appearance-content'),{childList:true,subtree:true});observer.observe(dock,{attributes:true,attributeFilter:['class','data-mode']});
 observer.observe($('save-status'),{childList:true,subtree:true});document.addEventListener('change',schedule);
 sync();
},{once:true});
})();
