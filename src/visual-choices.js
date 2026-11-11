/* Compact visual pickers. The rail shows one current value; choices float inside the inspector. */
(function(global){
'use strict';
function create(api){
 const C=global.ZCore,V=global.ZVisual,{state,map,stage}=api,dock=document.getElementById('inspector-dock'),slot=document.getElementById('inspector-slot');
 const widgets=new WeakMap();let current=null,queued=false,pointer=null,opened=null;
 const popover=document.createElement('div');popover.id='visual-picker-popover';popover.className='visual-picker-popover';popover.hidden=true;dock.append(popover);
 const svg=body=>'<svg viewBox="0 0 72 32" aria-hidden="true">'+body+'</svg>';
 function sample(field,value){
  if(value==='__mixed')return '<span class="mixed-sample">···</span>';
  if(field==='fontFamily'||field==='labelFontFamily'){const family=value==='auto'?V.FONTS.serif:V.FONTS[value]||V.FONTS.sans;return '<span class="font-sample" style="font-family:'+C.esc(family)+'">知 Aa</span>';}
  if(field==='fontWeight'||field==='labelFontWeight')return '<span class="font-sample" style="font-weight:'+Number(value)+'">Aa</span>';
  if(['shape','nodeShape'].includes(field)){
   if(value==='none')return svg('<text x="36" y="21" text-anchor="middle">主题</text>');
   if(value==='underline')return svg('<text x="36" y="19" text-anchor="middle">主题</text><path d="M8 27H64"/>');
   if(value==='ellipse')return svg('<ellipse cx="36" cy="16" rx="29" ry="13"/><text x="36" y="21" text-anchor="middle">主题</text>');
   if(value==='diamond')return svg('<path d="M36 2 L68 16 L36 30 L4 16 Z"/><text x="36" y="20" text-anchor="middle">主题</text>');
   if(value==='hexagon')return svg('<path d="M20 3 H52 L66 16 L52 29 H20 L6 16 Z"/><text x="36" y="21" text-anchor="middle">主题</text>');
   return svg('<rect x="7" y="3" width="58" height="26" rx="'+(value==='pill'?13:value==='square'?0:5)+'"/><text x="36" y="21" text-anchor="middle">'+(value==='auto'?'自动':'主题')+'</text>');
  }
  if(field==='pattern'){if(value==='none')return svg('<rect class="sample-paper" x="4" y="2" width="64" height="28" rx="3"/>');let body='';for(let x=10;x<70;x+=12)for(let y=7;y<32;y+=10)if(value==='dots')body+='<circle cx="'+x+'" cy="'+y+'" r="1.2"/>';if(value==='grid')for(let x=10;x<70;x+=12)body+='<path d="M'+x+' 2V30"/>';if(value==='grid')for(let y=8;y<32;y+=10)body+='<path d="M4 '+y+'H68"/>';return svg(body);}
  if(['lineStyle','kind'].includes(field))return svg('<path d="'+(value==='straight'?'M6 25L66 7':value==='elbow'?'M6 25H32Q36 25 36 21V11Q36 7 40 7H66':'M6 25C40 25 32 7 66 7')+'"/><circle cx="6" cy="25" r="2"/><circle cx="66" cy="7" r="2"/>');
  if(['lineDash','dash'].includes(field))return svg('<path d="M5 16H67" stroke-dasharray="'+(value==='dashed'?'8 5':value==='dotted'?'1 5':value==='longdash'?'14 6':value==='dashdot'?'8 4 1 4':'none')+'" stroke-linecap="round"/>');
  if(['startArrow','endArrow'].includes(field)){let d='<path d="M8 16H60"/>';if(value==='triangle')d+='<path class="sample-solid" d="M60 10L68 16L60 22Z"/>';else if(value==='arrow')d+='<path d="M59 9L67 16L59 23"/>';else if(value==='circle'||value==='dot')d+='<circle cx="62" cy="16" r="4"/>';else if(value==='diamond')d+='<path d="M58 16L63 11L68 16L63 21Z"/>';return svg(field==='startArrow'?'<g transform="translate(72 0) scale(-1 1)">'+d+'</g>':d);}
  if(field==='layout'){const left=value!=='right',right=value!=='left';return svg('<rect x="27" y="11" width="18" height="10" rx="3"/>'+(left?'<path d="M27 16H19V6H10M19 16V26H10"/>':'')+(right?'<path d="M45 16H53V6H62M53 16V26H62"/>':''));}
  if(field==='mark')return '<span class="mark-sample">'+({'':'○',todo:'□',done:'✓',star:'☆'}[value]||'○')+'</span>';
  if(field==='fontSize')return '<span class="font-sample" style="font-size:'+Math.min(25,Number(value))+'px">Aa</span>';
  return svg('<path d="M10 16H62"/>');
 }
 function describe(el){
  if(el.dataset.appearance){const [kind,field]=el.dataset.appearance.split(':');return {kind:kind==='map'?'map':kind==='relationLabel'?'relationLabel':'node',field};}
  if(el.dataset.batchField)return {kind:'batch',field:el.dataset.batchField};
  if(el.dataset.relProp)return {kind:'relation',field:el.dataset.relProp};
  if(el.id==='dock-layout')return {kind:'map',field:'layout'};
  if(el.id==='dock-node-mark')return {kind:'node',field:'mark'};
  return null;
 }
 function spec(el,value){
  const d=describe(el);if(!d)return null;let val=['fontSize','fontWeight','labelSize','labelFontWeight','width','opacity'].includes(d.field)?Number(value):value;
  if(d.kind==='relation'||d.kind==='relationLabel')return {kind:'relation',id:state.relationId,field:d.field,value:val};
  if(d.kind==='map')return {kind:'map',field:d.field,value:val};
  if(!state.selectionVisible||state.relationId)return null;
  let ids=d.kind==='batch'?[...state.multiSelection]:[state.sel];
  if(d.kind==='node'){const scope=document.getElementById('appearance-scope')?.value;if(scope==='map')ids=Object.keys(map().nodes);else if(scope==='branch')ids=C.descendants(map(),state.sel);}
  return {kind:'node',ids,field:d.field,value:val,reset:val==='auto'||(d.field==='mark'&&!val)};
 }
 function choiceLabel(d,o){const labels={auto:d.field==='fontFamily'?'默认':'自动',sans:'无衬线',serif:'宋体',system:'系统',mono:'等宽'};return ['fontFamily','labelFontFamily'].includes(d.field)?(labels[o.value]||o.textContent):o.textContent;}
 function button(el,value,label,art,group){const b=document.createElement('button'),d=describe(el);b.type='button';b.className='visual-choice';b.dataset.choiceField=d.kind+':'+d.field;b.dataset.choiceValue=value;b.setAttribute('aria-label',label);b.title=label;b.innerHTML=art+'<span class="choice-label">'+C.esc(label)+'</span>';b._source=el;group.append(b);return b;}
 function trigger(el,colorMode=false){const b=document.createElement('button'),d=describe(el);b.type='button';b.className='visual-picker-trigger'+(colorMode?' visual-color-trigger':'');b.dataset.pickerField=d.kind+':'+d.field;b.setAttribute('aria-haspopup','listbox');b.setAttribute('aria-expanded','false');b._source=el;return b;}
 function updateWidget(el,w){
  if(!el?.isConnected||!w?.trigger?.isConnected)return;
  if(w.color){const raw=String(el.value||'').trim(),valid=V.color(raw),value=valid?raw:'#ffffff',sig='color:'+raw+':'+valid;if(w.signature!==sig){w.signature=sig;w.trigger.innerHTML='<span class="color-sample'+(valid?'':' mixed-color')+'" style="background:'+C.esc(value)+'"></span><span class="visual-picker-chevron">⌄</span>';}w.trigger.setAttribute('aria-label','打开颜色预设'+(valid?'，当前 '+raw:'，当前为混合值'));return;}
  const d=describe(el),o=[...el.options].find(x=>x.value===el.value)||el.options[0],value=o?.value??'',label=o?choiceLabel(d,o):'选择',sig='select:'+value+':'+label;
  if(w.signature!==sig){w.signature=sig;w.trigger.innerHTML='<span class="visual-picker-art">'+sample(d.field,value)+'</span><span class="visual-picker-current-label">'+C.esc(label)+'</span><span class="visual-picker-chevron">⌄</span>';}
  w.trigger.setAttribute('aria-label',(el.getAttribute('aria-label')||d.field)+'，当前 '+label+'，点击展开');
 }
 function options(el){
  if(widgets.has(el))return;const d=describe(el);if(!d)return;
  const g=document.createElement('div');g.className='visual-choices'+(['fontFamily','labelFontFamily'].includes(d.field)?' font-choices':'');g.setAttribute('role','listbox');g.setAttribute('aria-label',el.getAttribute('aria-label')||d.field);
  for(const o of el.options){if(o.value==='__mixed'||(el.id==='dock-layout'&&o.hidden))continue;const label=choiceLabel(d,o);button(el,o.value,label,sample(d.field,o.value),g);}
  const t=trigger(el);el.after(t);el.hidden=true;el.tabIndex=-1;el.dataset.visualControl='true';el.setAttribute('aria-hidden','true');el.closest('.appearance-row,.relation-field,.batch-field')?.classList.add('visual-setting-row');
  const w={source:el,trigger:t,group:g,color:false};t._widget=w;widgets.set(el,w);updateWidget(el,w);
 }
 function swatches(el){
  if(widgets.has(el))return;const d=describe(el);if(!d)return;
  const g=document.createElement('div');g.className='visual-choices visual-swatches';g.setAttribute('role','listbox');g.setAttribute('aria-label','配色预览');
  const colors=d.field==='background'?['#fbfcfa','#ffffff','#f1f5fc','#fff8eb','#191e28','#000000']:['#43584a','#6489b9','#a59065','#9885a3','#7098a4','#c4786c','#ffffff','#000000'];
  for(const color of colors){const b=button(el,color,color,'<span class="color-sample" style="background:'+color+'"></span>',g);b.title=color+' · 悬停预览';}
  const t=trigger(el,true);el.after(t);const row=el.closest('.appearance-row,.relation-field,.batch-field');row?.classList.add('visual-color-row');
  const w={source:el,trigger:t,group:g,color:true};t._widget=w;widgets.set(el,w);updateWidget(el,w);
 }
 function clearTrial(){if(current)current.classList.remove('trying');current=null;stage.clear('style');}
 function closePicker(clear=true){if(opened?.trigger)opened.trigger.setAttribute('aria-expanded','false');opened=null;popover.hidden=true;popover.replaceChildren();if(clear)clearTrial();}
 function positionPicker(){
  if(!opened||popover.hidden)return;const dr=dock.getBoundingClientRect(),tr=opened.trigger.getBoundingClientRect(),width=Math.max(180,Math.min(224,dr.width-20));
  popover.style.width=width+'px';let left=tr.right-dr.left-width;left=Math.max(10,Math.min(dr.width-width-10,left));popover.style.left=left+'px';popover.style.top='8px';
  const h=Math.min(popover.getBoundingClientRect().height,250),below=tr.bottom-dr.top+5;let top=below;if(top+h>dr.height-8)top=Math.max(8,tr.top-dr.top-h-5);popover.style.top=Math.max(8,Math.min(dr.height-h-8,top))+'px';
 }
 function openPicker(w){
  if(!w?.source?.isConnected||w.trigger.disabled)return;if(opened===w){closePicker();return;}closePicker();opened=w;popover.replaceChildren(w.group);popover.hidden=false;w.trigger.setAttribute('aria-expanded','true');syncChoices(w.group);positionPicker();const chosen=w.group.querySelector('.visual-choice.chosen');if(chosen)w.group.scrollTop=Math.max(0,chosen.offsetTop-w.group.clientHeight/2+chosen.offsetHeight/2);
 }
 function syncChoices(root){
  for(const b of root.querySelectorAll('.visual-choice')){const el=b._source;if(!el)continue;const selected=String(el.value).toLowerCase()===b.dataset.choiceValue.toLowerCase();b.classList.toggle('chosen',selected);b.setAttribute('aria-selected',String(selected));b.disabled=el.disabled;}
 }
 function sync(){
  if(current&&!current.isConnected)clearTrial();if(opened&&!opened.source.isConnected)closePicker();
  const selectors='select[data-appearance],select[data-batch-field],select[data-rel-prop],select#dock-layout,select#dock-node-mark';
  for(const el of dock.querySelectorAll(selectors))options(el);
  for(const el of dock.querySelectorAll('input[type=color][data-appearance],input[type=color][data-rel-prop],input[data-batch-field=textColor],input[data-batch-field=fillColor],input[data-batch-field=borderColor],input[data-batch-field=color]'))swatches(el);
  for(const t of dock.querySelectorAll('.visual-picker-trigger')){const w=t._widget;if(w)updateWidget(w.source,w);}
  if(opened){syncChoices(opened.group);positionPicker();}
 }
 function hover(b){if(!b||b.disabled||b===current)return;clearTrial();const el=b._source;if(!el?.isConnected)return;try{const s=spec(el,b.dataset.choiceValue);if(s&&stage.show(s,'style')){current=b;b.classList.add('trying');}}catch(error){api.toast(error.message,true);}}
 dock.addEventListener('pointerover',e=>{pointer={x:e.clientX,y:e.clientY};if(e.pointerType!=='touch')hover(e.target.closest('.visual-choice'));});
 dock.addEventListener('pointerout',e=>{const b=e.target.closest('.visual-choice');if(b&&!b.contains(e.relatedTarget))clearTrial();});
 dock.addEventListener('focusin',e=>hover(e.target.closest('.visual-choice')));
 dock.addEventListener('focusout',e=>{if(e.target.closest('.visual-choice'))clearTrial();});
 dock.addEventListener('pointerdown',e=>{if(e.target.closest('.visual-choice')){e.preventDefault();api.finishEdit();}else clearTrial();},true);
 dock.addEventListener('click',e=>{
  const t=e.target.closest('.visual-picker-trigger');if(t){e.preventDefault();e.stopPropagation();openPicker(t._widget);return;}
  const b=e.target.closest('.visual-choice');if(!b||b.disabled)return;e.preventDefault();e.stopPropagation();const el=b._source,value=b.dataset.choiceValue;clearTrial();closePicker(false);if(!el?.isConnected)return;el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}));queueMicrotask(sync);
 });
 document.addEventListener('pointerdown',e=>{if(opened&&!popover.contains(e.target)&&!e.target.closest('.visual-picker-trigger'))closePicker();},true);
 document.addEventListener('keydown',e=>{if(e.key==='F4'){closePicker();return;}if(e.key==='Escape'&&(opened||current)){e.preventDefault();e.stopImmediatePropagation();closePicker();}},true);
 dock.addEventListener('scroll',e=>{if(popover.contains(e.target))return;if(opened)closePicker();else clearTrial();},{capture:true,passive:true});
 window.addEventListener('resize',()=>{if(opened)positionPicker();});window.addEventListener('blur',()=>closePicker());
 new MutationObserver(records=>{if(queued||!records.some(r=>r.type==='childList'))return;queued=true;queueMicrotask(()=>{queued=false;sync();});}).observe(dock,{subtree:true,childList:true});
 return {sync,cancel:()=>closePicker()};
}
global.ZVisualChoices={create};
})(window);
