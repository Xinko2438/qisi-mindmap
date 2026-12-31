/* Compact editing UI, standard shortcuts and editable summary creation. */
(()=>{
'use strict';
const C=ZCore,V=ZVisual,R=ZRelations,config=QisiEditorTools,$=id=>document.getElementById(id),E=C.esc;
const hiddenLayoutChoices = new Set(['timeline-h','directory-left','directory-right']);
const layoutPreference = 'zhijian:v1:' + JSON.parse($('seed').textContent).libraryId + ':full-layouts';
let fullLayouts = document.body.hasAttribute('data-qisi-workspace');
try {
 const value = localStorage.getItem(layoutPreference);
 if (value !== null) fullLayouts = value === 'true';
} catch {}
function toggleLayouts(){
 fullLayouts = !fullLayouts;
 try { localStorage.setItem(layoutPreference,String(fullLayouts)); } catch {}
 schedule();
 api.toast(fullLayouts ? '已显示全部布局' : '已恢复精简布局列表');
}
let api,appearance,inspector,workspace,queued=false,styleClipboard=null;
const COMMANDS=[['qisi-layout-list','切换完整 / 精简布局列表','目录树、横向时间轴'],['qisi-bold','加粗 / 取消加粗','Ctrl B'],['qisi-italic','斜体 / 取消斜体','Ctrl I'],['qisi-underline','下划线 / 取消下划线','Ctrl U'],['qisi-summary','创建概要','Ctrl G'],['qisi-unsummary','解除概要关联','Ctrl Shift G'],['qisi-shortcuts','快捷键速查','Ctrl /']];
const ids=()=>api?.state.relationId?[]:api?.state.multiSelection?.size>1?[...api.state.multiSelection]:api?.state.selectionVisible?[api.state.sel]:[];
function layoutValue(m){return m.appearance?.layoutMode||m.layout;}
function applyLayout(m,value){const a={...V.normalizeAppearance(m.appearance)};if(['both','left','right'].includes(value)){m.layout=value;delete a.layoutMode;}else{a.layoutMode=value;}m.appearance=a;}
function applyPath(m,value){const a={...V.normalizeAppearance(m.appearance)};if(value==='orthogonal'){a.lineStyle='elbow';a.pathMode=value;}else{a.lineStyle=value;delete a.pathMode;}m.appearance=a;}
const trial=ZPreviewCore.trial;
ZPreviewCore.trial=function(m,s){if(s.kind==='map'&&(s.field==='layout'||s.field==='lineStyle')){const copy=C.clone(m);s.field==='layout'?applyLayout(copy,s.value):applyPath(copy,s.value);return C.validateMap(copy);}return trial(m,s);};
const factory=ZFeatures.create;
ZFeatures.create=function(a){api=a;const x=factory(a),handle=x.handle,palette=x.palette;x.handle=function(name){if(name.startsWith('qisi-')){run(name);return true;}return handle(name);};x.palette=function(){palette();enhancePalette();};return x;};
const appFactory=ZAppearance.create;
ZAppearance.create=function(a){appearance=appFactory(a);const refresh=appearance.refresh;appearance.refresh=function(...args){const r=refresh(...args);enhanceNative();return r;};return appearance;};
const insFactory=ZInspector.create;
ZInspector.create=function(a){inspector=insFactory(a);return inspector;};
const wsFactory=ZWorkspace.create;
ZWorkspace.create=function(a){workspace=a;return wsFactory(a);};
const visualFactory=ZVisualChoices.create;
ZVisualChoices.create=function(a){const x=visualFactory(a),sync=x.sync;x.sync=function(){enhanceNative();const r=sync();decorateChoices();return r;};return x;};
// Selection can mix inherited defaults, explicit node values, and text runs.
// Ctrl toggles only its own property. A mixed selection becomes uniformly on.
function emphasisOn(m,n,key){
 const b=api.state.layout?.byId[n.id];
 const base=V.nodeStyleValues(m,n,b?.d??C.depthOf(m,n.id),b?.color)[key];
 const enabled=value=>key==='fontWeight'?value===600:value===true;
 let covered=0;
 for(const run of n.textRuns||[]){
  if(!enabled(run.style[key]??base))return false;
  covered+=run.end-run.start;
 }
 return enabled(base)||(covered>0&&covered===n.title.length);
}
function toggleNodes(m,list,key){
 const nodes=list.map(id=>m.nodes[id]).filter(Boolean);
 const states=nodes.map(n=>emphasisOn(m,n,key));
 const all=states.every(Boolean);
 const value=key==='fontWeight'?(all?400:600):!all;
 for(const [index,n] of nodes.entries()){
  if(!all&&states[index])continue;
  // A missing switch means inherit. Keep false on a rule-aware map even
  // after moving to a different depth. Plain maps keep their old encoding.
  if(value===false&&!m.levelStyles)delete n[key];
  else n[key]=value;
  if(!n.textRuns?.length)continue;
  const cleaned=[];
  for(const run of n.textRuns){
   const style={...run.style};delete style[key];
   if(Object.keys(style).length)cleaned.push({...run,style});
  }
  if(cleaned.length)n.textRuns=cleaned;else delete n.textRuns;
 }
}
function format(kind){
 if(!api)return;const state=api.state,relation=state.relationId&&state.relationFocus==='label',list=ids();if(!relation&&!list.length)return;
 const labelEl=$('relation-label-editor'),labelActive=relation&&labelEl&&!labelEl.hidden&&document.activeElement===labelEl;
 const labelCursor=labelActive?{start:labelEl.selectionStart,end:labelEl.selectionEnd}:null;
 const editing=state.editing?.id,editor=$('inline-editor');let cursor=null;
 if(editing&&editor){const sel=getSelection();if(sel?.rangeCount&&editor.contains(sel.anchorNode)){const r=sel.getRangeAt(0),a=r.cloneRange(),b=r.cloneRange();a.selectNodeContents(editor);a.setEnd(r.startContainer,r.startOffset);b.selectNodeContents(editor);b.setEnd(r.endContainer,r.endOffset);cursor={start:a.toString().length,end:b.toString().length};}}
 if(!labelActive)api.finishEdit();const key=kind==='bold'?'fontWeight':kind==='italic'?'fontItalic':'fontUnderline';
 api.commit(m=>{if(relation){const r=m.relations.find(r=>r.id===state.relationId);if(!r)return;const rk=kind==='bold'?'labelFontWeight':kind==='italic'?'labelItalic':'labelUnderline';const s=R.style(r.style);if(kind==='bold')s[rk]=s[rk]===600?400:600;else if(s[rk])delete s[rk];else s[rk]=true;r.style=R.style(s);}else toggleNodes(m,list,key);},'修改文字'+({bold:'字重',italic:'斜体',underline:'下划线'}[kind]));
 inspector?.sync(true);
 if(labelActive&&labelEl&&!labelEl.hidden){labelEl.focus({preventScroll:true});if(labelCursor)labelEl.setSelectionRange(labelCursor.start,labelCursor.end);}
 else{
  $('canvas').focus();
  if(editing&&api.map().nodes[editing]){api.action('edit');const el=$('inline-editor');if(cursor&&el){const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT),parts=[];let n;while(n=walker.nextNode())parts.push(n);function at(offset){for(const n of parts){if(offset<=n.length)return [n,offset];offset-=n.length;}return parts.length?[parts.at(-1),parts.at(-1).length]:[el,0];}const r=document.createRange();r.setStart(...at(cursor.start));r.setEnd(...at(cursor.end));const sel=getSelection();sel.removeAllRanges();sel.addRange(r);}}
 }
 schedule();
}
function summary(){
 api.finishEdit();const m=api.map();let selected=ids().filter(id=>m.nodes[id]);if(!selected.length){api.toast('先选择要归纳的节点。');return;}
 if(selected.length===1&&m.nodes[selected[0]].children.length)selected=[...m.nodes[selected[0]].children];
 const set=new Set(selected);selected=selected.filter(id=>{let p=C.parentOf(m,id);while(p){if(set.has(p.id))return false;p=C.parentOf(m,p.id);}return true;});
 if(selected.some(id=>m.nodes[id].summaryOf?.length)){api.toast('请选择普通节点或概要的子节点来归纳。');return;}
 let id;const ok=api.commit(d=>{const mapFont=d.appearance?.fontFamily&&d.appearance.fontFamily!=='auto'?d.appearance.fontFamily:'serif',mapShape=d.appearance?.nodeShape&&d.appearance.nodeShape!=='auto'?d.appearance.nodeShape:'rounded';id=C.addRoot(d,'概要',{x:0,y:0});Object.assign(d.nodes[id],{summaryOf:selected,summaryOffset:{x:0,y:0},fontSize:16,fontFamily:mapFont,textColor:'#444444',fillColor:'#ffffff',borderColor:'#cccccc',shape:mapShape});},'创建概要');
 if(ok){api.select(id,{center:true});api.action('edit');}
}
function unsummary(){const list=ids();if(!list.some(id=>api.map().nodes[id]?.summaryOf)){api.toast('请选择概要节点。');return;}api.commit(m=>{const l=C.layout(m);for(const id of list)if(m.nodes[id]?.summaryOf){const b=l.byId[id];delete m.nodes[id].summaryOf;delete m.nodes[id].summaryOffset;if(b)m.rootPositions[id]={x:b.x+b.w/2,y:b.y+b.h/2};}},'解除概要关联');}
function fold(open){const selected=ids();if(!selected.length)return;api.finishEdit();api.commit(m=>{for(const root of selected)for(const id of C.descendants(m,root))if(!C.isRoot(m,id))m.nodes[id].collapsed=!open;},open?'展开分支':'折叠分支');}
const STYLE_FIELDS=['fontSize','fontFamily','fontWeight','fontItalic','fontUnderline','textColor','fillColor','borderColor','shape','color','nodeWidth'];
const TEXT_RUN_FIELDS=['fontFamily','fontSize','fontWeight','fontItalic','fontUnderline','textColor'];
function copyStyle(){if(window.QisiFormatPainter)return QisiFormatPainter.copy();const n=api.map().nodes[ids()[0]];if(!n)return;styleClipboard=Object.fromEntries(STYLE_FIELDS.filter(k=>n[k]!==undefined).map(k=>[k,n[k]]));api.toast('已复制节点样式。');}
function pasteStyle(){if(window.QisiFormatPainter)return QisiFormatPainter.paste();if(!styleClipboard||!ids().length)return;api.finishEdit();let hadColor=false;api.commit(m=>{const targets=ids();for(const id of targets)if(m.nodes[id]){if(m.nodes[id].color)hadColor=true;for(const k of STYLE_FIELDS)delete m.nodes[id][k];Object.assign(m.nodes[id],styleClipboard);if(m.nodes[id].textRuns?.length){const cleaned=[];for(const run of m.nodes[id].textRuns){const rs={...run.style};for(const rk of TEXT_RUN_FIELDS)delete rs[rk];if(Object.keys(rs).length)cleaned.push({start:run.start,end:run.end,style:rs});}if(cleaned.length)m.nodes[id].textRuns=cleaned;else delete m.nodes[id].textRuns;}}if(styleClipboard.color||hadColor)QisiBranchColor.cascade(m,targets);},'粘贴节点样式');}
function shortcuts(){api.dialog('快捷键',`<div class="qisi-shortcut-grid">${[
 ['Ctrl B / I / U','加粗 / 斜体 / 下划线'],['Ctrl G','为所选节点创建概要'],['Ctrl Shift G','解除概要关联'],['Ctrl [ / ]','折叠 / 展开分支'],['Tab / Insert','添加子节点'],['Enter / Shift Enter','添加同级节点'],['Shift Tab','提升一个层级'],['Space / F2 / 双击','原位编辑文字'],['Ctrl Shift C / V','复制 / 粘贴节点样式'],['Ctrl + / −','调整节点字号'],['Ctrl 0 / Ctrl 1','适合窗口 / 实际大小'],['Ctrl S / Ctrl Shift S','保存 / 另存为'],['Ctrl Z / Ctrl Shift Z','撤销 / 重做'],['Ctrl K / Ctrl F','全部命令 / 搜索'],['Ctrl 拖动空白','框选节点'],['A / B / F4','左导航 / 右编辑栏'],[document.body.hasAttribute('data-qisi-workspace')?'Ctrl L':'R / Ctrl L','添加关系线'],['I / T / N','图片 / 表格 / 备注']
 ].map(([key,text])=>'<kbd>'+key+'</kbd><span>'+text+'</span>').join('')}</div>`,[{label:'关闭',run:api.closeModal}]);}
function run(name){try{const f={'qisi-layout-list':toggleLayouts,'qisi-bold':()=>format('bold'),'qisi-italic':()=>format('italic'),'qisi-underline':()=>format('underline'),'qisi-summary':summary,'qisi-unsummary':unsummary,'qisi-shortcuts':shortcuts};f[name]?.();}catch(e){api.toast(e.message,true);}}
function enhancePalette(){
 const input=$('command-input'),list=$('command-results');if(!input||!list)return;
 function draw(){list.querySelector('#qisi-extra-commands')?.remove();const q=input.value.toLowerCase().trim(),items=COMMANDS.filter(c=>!q||(c[1]+' '+c[2]).toLowerCase().includes(q));if(!items.length)return;const group=document.createElement('div');group.id='qisi-extra-commands';for(const [name,title,key]of items){const b=document.createElement('button');b.className='qisi-command';b.innerHTML='<strong>'+title+'</strong><small>'+key+'</small>';b.onclick=()=>{api.closeModal();run(name);};group.append(b);}list.prepend(group);}
 const oldInput=input.oninput;input.oninput=e=>{oldInput?.(e);draw();};input.addEventListener('keydown',e=>{if(e.key==='Enter'&&input.value.trim()&&list.querySelector('#qisi-extra-commands')&&!list.querySelector('[data-command-index]')){e.preventDefault();e.stopImmediatePropagation();list.querySelector('#qisi-extra-commands button')?.click();}},true);draw();
}
function layoutArt(value){
 let paths='';if(value==='orthogonal')paths='<path d="M7 26H34V6H65"/>';
 else if(value.startsWith('org-'))paths='<rect x="29" y="2" width="14" height="8" rx="2"/><path d="M36 10V18H12V24M36 18V24M36 18H60V24"/><path d="M6 28H18M30 28H42M54 28H66"/>';
 else if(value.startsWith('directory'))paths='<path d="M9 3V28M9 13H27M9 27H27M27 13V20H48M3 3H22M27 12H49M49 20H64"/>';
 else if(value.startsWith('timeline'))paths='<path d="M5 16H67M20 16V4M35 16V28M52 16V4"/><circle cx="20" cy="16" r="2"/><circle cx="35" cy="16" r="2"/><circle cx="52" cy="16" r="2"/>';
 else if(value.startsWith('fishbone'))paths='<path d="M5 16H66M26 16L17 4M46 16L37 4M36 16L27 28M57 16L48 28"/>';
 else if(value==='radial'||value==='bubble')paths='<circle cx="36" cy="16" r="5"/>'+[[15,6],[57,6],[15,27],[57,27]].map(([x,y])=>'<path d="M36 16L'+x+' '+y+'"/><circle cx="'+x+'" cy="'+y+'" r="'+(value==='bubble'?5:2)+'"/>').join('');
 if(!paths)return '';
 const flip=value==='org-up'?'translate(0 32) scale(1 -1)':value.endsWith('left')?'translate(72 0) scale(-1 1)':value==='timeline-v'?'translate(72 0) rotate(90) scale(.44 2.25)':'';
 return '<svg viewBox="0 0 72 32" aria-hidden="true"><g transform="'+flip+'">'+paths+'</g></svg>';
}
function appendOptions(el,options){if(!el)return;for(const [value,label]of options)if(![...el.options].some(o=>o.value===value))el.add(new Option(label,value));}
function enhanceNative(){
 if(!api)return;const dock=$('inspector-dock'),m=api.map();
 for(const el of dock.querySelectorAll('select[data-appearance$=fontFamily],select[data-appearance$=labelFontFamily],select[data-batch-field=fontFamily]'))appendOptions(el,config.FONT_OPTIONS);
 const layout=$('dock-layout');appendOptions(layout,config.LAYOUTS);if(layout){for(const option of layout.options)option.hidden=!fullLayouts&&hiddenLayoutChoices.has(option.value);layout.value=layoutValue(m);}
 const path=dock.querySelector('select[data-appearance="map:lineStyle"]');appendOptions(path,[['orthogonal','直角折线']]);if(path)path.value=m.appearance?.pathMode||V.normalizeAppearance(m.appearance).lineStyle;
 // Restore the current family before visual widgets read it (older lists have no option yet).
 for(const el of dock.querySelectorAll('select[data-appearance="node:fontFamily"]'))el.value=m.nodes[api.state.sel]?.fontFamily||'auto';
 for(const el of dock.querySelectorAll('select[data-appearance="relationLabel:labelFontFamily"]'))el.value=m.relations.find(r=>r.id===api.state.relationId)?.style?.labelFontFamily||'system';
 const batch=dock.querySelector('select[data-batch-field=fontFamily]');if(batch){const values=ids().map(id=>m.nodes[id]?.fontFamily||'auto');if(values.length&&values.every(x=>x===values[0]))batch.value=values[0];}
 dock.querySelector('[data-batch-reset]')?.remove();
 const header=dock.querySelector('.batch-summary');if(header&&!header.querySelector('.qisi-summary-button')){const b=document.createElement('button');b.className='qisi-summary-button';b.textContent='概要';b.title='创建概要 · Ctrl G';b.dataset.action='qisi-summary';header.append(b);}
 const inline=$('inline-editor');if(inline&&api.state.editing){const n=m.nodes[api.state.editing.id];inline.style.fontStyle=n.fontItalic?'italic':'normal';inline.style.textDecoration=n.fontUnderline?'underline':'none';}
}
function decorateChoices(){
 const dock=$('inspector-dock');for(const trigger of dock.querySelectorAll('.visual-picker-trigger')){
  const w=trigger._widget,el=w?.source;if(!el||el.tagName!=='SELECT')continue;
  const field=trigger.dataset.pickerField,group=w.group;
  for(const o of el.options){if(o.value==='__mixed')continue;let b=[...group.children].find(b=>b.dataset.choiceValue===o.value);if(field==='map:layout'&&o.hidden){b?.remove();continue;}if(!b){b=document.createElement('button');b.type='button';b.className='visual-choice';b.dataset.choiceField=field;b.dataset.choiceValue=o.value;b._source=el;b.title=o.textContent;b.setAttribute('aria-label',o.textContent);group.append(b);}
   const art=layoutArt(o.value)||(config.FONT_OPTIONS.some(x=>x[0]===o.value)?'<span class="font-sample" style="font-family:'+E(V.FONTS[o.value])+'">知 Aa</span>':'');
   if(art){const sig=o.value+':'+o.textContent;if(b.dataset.extraArt!==sig){b.dataset.extraArt=sig;b.innerHTML=art+'<span class="choice-label">'+E(o.textContent)+'</span>';}}
  }
  const art=layoutArt(el.value);if(art&&trigger.querySelector('.visual-picker-art')?.dataset.extraArt!==el.value){const host=trigger.querySelector('.visual-picker-art');if(host){host.dataset.extraArt=el.value;host.innerHTML=art;}}
 }
}
function schedule(){if(queued)return;queued=true;requestAnimationFrame(()=>{queued=false;enhanceNative();decorateChoices();});}
document.addEventListener('change',e=>{
 if(!api||!e.target.closest('#appearance-content'))return;const el=e.target;
 if(el.id!=='dock-layout'&&el.dataset.appearance!=='map:lineStyle')return;
 e.stopImmediatePropagation();api.finishEdit();const value=el.value;
 const ok=api.commit(m=>el.id==='dock-layout'?applyLayout(m,value):applyPath(m,value),el.id==='dock-layout'?'切换布局':'切换连线路径');appearance?.refresh(true);if(ok&&el.id==='dock-layout')api.action('fit');schedule();
},true);
document.addEventListener('keydown',e=>{
 if(!api||e.isComposing||e.keyCode===229||$('modal').open||api.state.pointer?.moved||api.state.nodeWidthDragging)return;
 const typing=e.target.closest('input,textarea,select,[contenteditable=true]'),inline=typing&&(typing.id==='inline-editor'||typing.id==='relation-label-editor');
 const mod=e.ctrlKey||e.metaKey,key=e.key.toLowerCase();let fn;
 if(mod&&!e.shiftKey&&!e.altKey&&['b','i','u'].includes(key)&&(!typing||inline))fn=()=>format({b:'bold',i:'italic',u:'underline'}[key]);
 else if(mod&&e.shiftKey&&key==='s')fn=()=>api.action('save-as');
 else if(!typing){
  const onStage=e.target===$('canvas')||e.target===document.body||!!e.target.closest('#canvas,#outline');
  if(mod&&key==='g')fn=e.shiftKey?unsummary:summary;
  else if(mod&&key==='/')fn=shortcuts;
  else if(mod&&(key==='['||key===']'))fn=()=>fold(key===']');
  else if(mod&&key==='0')fn=()=>api.action('fit');
  else if(mod&&key==='1')fn=()=>api.action('zoom-reset');
  else if(mod&&e.shiftKey&&key==='c')fn=copyStyle;
  else if(mod&&e.shiftKey&&key==='v')fn=pasteStyle;
  else if(onStage&&!mod&&e.shiftKey&&e.key==='Enter')fn=()=>api.action('add-sibling');
  else if(onStage&&!mod&&e.key==='Insert')fn=()=>api.action('add-child');
  else if(onStage&&!mod&&e.shiftKey&&e.key==='Tab'&&ids().length===1)fn=()=>{const id=ids()[0],p=C.parentOf(api.map(),id),g=p&&C.parentOf(api.map(),p.id);if(g)api.commit(m=>C.moveNode(m,id,g.id,g.children.indexOf(p.id)+1),'提升节点层级');};
 }
 if(fn){e.preventDefault();e.stopImmediatePropagation();try{fn();}catch(error){api.toast(error.message,true);}}
},true);
window.addEventListener('load',()=>{
 const dock=$('inspector-dock');new MutationObserver(schedule).observe(dock,{subtree:true,childList:true});
 const menu=$('popup-menu');new MutationObserver(()=>{if(menu.hidden||menu.querySelector('[data-qisi-menu-added]'))return;const b=document.createElement('button');b.type='button';b.className='menu-item';b.dataset.qisiMenuAdded='true';b.setAttribute('role','menuitem');const label=document.createElement('span');label.textContent='创建概要';const key=document.createElement('kbd');key.textContent='Ctrl G';b.append(label,key);b.onclick=()=>{menu.hidden=true;summary();};menu.append(b);}).observe(menu,{childList:true});
 schedule();
},{once:true});
})();
