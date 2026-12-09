/* Selection-aware node editing UI: a compact selection toolbar plus the
   editor-side glue for per-selection text styles.
   All model maths lives in QisiRichText (text-model workspace, API.md); this
   module only owns DOM read/write, real Selection/Range handling and the UI. */
(function(global){
'use strict';
const TOOLBAR_ID='qisi-run-toolbar',POPOVER_ID='qisi-run-popover';
const SIZES=[10,11,12,13,14,15,16,18,20,22,24,26,28,32,36,40,44,48];
const PALETTE=['#1f1f1f','#43584a','#6f6f6f','#9c9c9c','#6489b9','#4b7a5e','#a59065','#9885a3','#b06a6a','#c07a3a','#2f6f8f','#7a5fb0'];
const PATCH_KEYS=['fontFamily','fontSize','fontWeight','fontItalic','fontUnderline','textColor'];
let installed=false,active=null,toolbar=null,popover=null,popoverOwner=null,watcher=null,queued=false,compositionRange=null;
function rich(){return global.QisiRichText||null;}
function fonts(){return (global.ZVisual&&global.ZVisual.FONTS)||{};}
function doc(){try{return global.Zhijian&&global.Zhijian.getDocument?global.Zhijian.getDocument():null;}catch{return null;}}
function own(object,key){return Object.prototype.hasOwnProperty.call(object,key);}
function text(selector,value){const el=toolbar&&toolbar.querySelector(selector);if(el&&el.textContent!==value)el.textContent=value;}
function pressed(selector,on){const el=toolbar&&toolbar.querySelector(selector);if(el)el.setAttribute('aria-pressed',on?'true':'false');}
function families(){
 const f=fonts(),out=[['auto','默认',''],['sans','无衬线',f.sans||''],['serif','宋体',f.serif||''],['system','系统',f.system||''],['mono','等宽',f.mono||'']],list=global.QisiEditorTools&&global.QisiEditorTools.FONT_OPTIONS;
 if(Array.isArray(list))for(const item of list)out.push([item[0],item[1],item[2]]);
 return out;
}
function labelOf(key){const found=families().find(item=>item[0]===key);return found?found[1]:'默认';}
function keyOfStack(stack){if(!stack)return 'auto';const found=families().find(item=>item[2]===stack);return found?found[0]:'auto';}
function liveNode(){
 const document_=doc();
 if(!document_)return null;
 const map=(document_.maps||[]).find(item=>item.id===document_.activeId);
 if(!map)return null;
 const id=active&&active.state&&active.state.editing?active.state.editing.id:null;
 return id&&map.nodes[id]?{map,node:map.nodes[id]}:null;
}
function resolvedNodeStyle(){
 const live=liveNode();
 if(!live)return null;
 const layout=active&&active.state?active.state.layout:null;
 const box=layout&&layout.byId?layout.byId[live.node.id]:null;
 const depth=box&&Number.isFinite(box.d)?box.d:(global.ZCore&&global.ZCore.depthOf?global.ZCore.depthOf(live.map,live.node.id):0);
 return global.ZVisual.style(live.map,live.node,depth,box&&box.color?box.color:'#6489b9');
}
function baseStyle(){
 const live=liveNode(),style=resolvedNodeStyle();
 if(!live||!style)return {};
 /* The same key names the run contract uses; the toolbar and the model never
    translate between two vocabularies. */
 return {fontFamily:keyOfStack(style.stack),fontSize:style.size,fontWeight:style.weight,fontItalic:!!live.node.fontItalic,fontUnderline:!!live.node.fontUnderline,textColor:style.text};
}
function resolve(patch,base){
 const out=Object.assign({},base);
 if(!patch)return out;
  for(const key of Object.keys(patch)){
  if(!own(patch,key))continue;
  if(patch[key]===null)delete out[key];else out[key]=patch[key];
 }
 return out;
}
function current(){
 const R=rich();
 if(!R||!active)return {style:{},mixed:[]};
 const editor=active.editor,base=editor.read(),range=editor.selection(),fallback=baseStyle();
 const length=base.title.length,start=Math.max(0,Math.min(length,range.start)),end=Math.max(start,Math.min(length,range.end));
 if(start!==end)return R.selectionStyle(base,start,end,fallback);
 const pending=editor.inputStyle();
 if(!length)return {style:resolve(pending,fallback),mixed:[],caret:true,pending:!!(pending&&Object.keys(pending).length)};
 const at=Math.max(0,Math.min(length-1,start));
 const atStyle=R.styleAt(base,at,fallback);
 /* The toolbar must also show a pending style set at this caret. */
 if(pending&&Object.keys(pending).length)return {style:resolve(pending,atStyle),mixed:[],caret:true,pending:true};
 return {style:atStyle,mixed:[],caret:true};
}
 /* Effective keys (stack/size/weight/italic/underline/text) drive the toolbar; the
    raw patch keys are reported separately so nothing reads an override as effective. */
 function view(){
  const state=current();
  const overrides=active&&active.editor.isOpen()?active.editor.inputStyle():null;
  return Object.assign({},state,{overrides:overrides&&Object.keys(overrides).length?{...overrides}:null});
 }
/* ---------- toolbar DOM ---------- */
function markup(){
 return '<button type="button" class="qisi-run-button qisi-run-family" data-rich="family" tabindex="-1" aria-haspopup="listbox" title="所选文字的字体"></button>'+
 '<button type="button" class="qisi-run-button qisi-run-size" data-rich="size" tabindex="-1" aria-haspopup="listbox" title="所选文字的字号"></button>'+
 '<button type="button" class="qisi-run-button qisi-run-color" data-rich="color" tabindex="-1" aria-haspopup="listbox" title="所选文字的颜色"><i></i></button>'+
 '<span class="qisi-run-sep" aria-hidden="true"></span>'+
 '<button type="button" class="qisi-run-button qisi-run-bold" data-rich="bold" tabindex="-1" aria-pressed="false" title="加粗所选文字 · Ctrl B">B</button>'+
 '<button type="button" class="qisi-run-button qisi-run-italic" data-rich="italic" tabindex="-1" aria-pressed="false" title="斜体所选文字 · Ctrl I">I</button>'+
 '<button type="button" class="qisi-run-button qisi-run-underline" data-rich="underline" tabindex="-1" aria-pressed="false" title="下划线所选文字 · Ctrl U">U</button>'+
 '<button type="button" class="qisi-run-button qisi-run-reset" data-rich="reset" tabindex="-1" title="清除所选文字的局部格式">清除</button>'+
 '<div id="'+POPOVER_ID+'" class="qisi-run-popover" role="listbox" hidden></div>';
}
function build(){
 teardown();
 const el=document.getElementById('inline-editor'),area=document.getElementById('canvas-area');
 if(!el||!area)return;
 toolbar=document.createElement('div');
 toolbar.id=TOOLBAR_ID;
 toolbar.className='qisi-run-toolbar';
 toolbar.setAttribute('role','toolbar');
 toolbar.setAttribute('aria-label','选区文字格式');
 toolbar.hidden=true;
 toolbar.innerHTML=markup();
 document.body.append(toolbar);
 popover=toolbar.querySelector('#'+POPOVER_ID);
 popoverOwner=null;
 /* Keeping focus inside the editor is what preserves the real DOM selection. */
 for(const type of ['pointerdown','mousedown'])toolbar.addEventListener(type,event=>{if(event.target.closest('button'))event.preventDefault();event.stopPropagation();},true);
 toolbar.addEventListener('click',event=>{
  const choice=event.target.closest('[data-rich-value]');
  if(choice&&popover&&popover.contains(choice)){event.preventDefault();event.stopPropagation();choose(choice.dataset.richValue);return;}
  const button=event.target.closest('[data-rich]');
  if(!button||!toolbar.contains(button)){if(!(popover&&popover.contains(event.target)))closePopover();return;}
  event.preventDefault();event.stopPropagation();
  command(button.dataset.rich);
 });
 toolbar.addEventListener('keydown',event=>{
  if(event.key!=='Escape')return;
  event.preventDefault();event.stopPropagation();
  if(popoverOwner)closePopover();
 },true);
 watcher=setInterval(position,200);
}
function teardown(){
 if(watcher){clearInterval(watcher);watcher=null;}
 if(toolbar&&toolbar.parentNode)toolbar.parentNode.removeChild(toolbar);
 toolbar=null;popover=null;popoverOwner=null;queued=false;
}
function closePopover(){if(popover)popover.hidden=true;popoverOwner=null;}
function position(){
 if(!toolbar||!active)return;
 const el=active.el,area=active.area;
 if(!el.isConnected||el.hidden||!active.editor.isOpen()){toolbar.hidden=true;return;}
 const r=el.getBoundingClientRect(),a=area.getBoundingClientRect();
 if(!r.width&&!r.height){toolbar.hidden=true;return;}
 toolbar.hidden=false;
 const limit=Math.max(150,a.width-16);
 toolbar.style.maxWidth=limit+'px';
 const width=Math.min(toolbar.offsetWidth||limit,limit);
 toolbar.style.left=Math.round(Math.max(a.left+8,Math.min(a.right-width-8,r.left)))+'px';
 const height=toolbar.offsetHeight;
 let top=r.bottom+8;
 if(top+height>a.bottom-8){
  const above=r.top-height-8;
  top=above>=a.top+8?above:Math.max(a.top+8,a.bottom-height-8);
 }
 toolbar.style.top=Math.round(top)+'px';
 if(popoverOwner)positionPopover();
}
function positionPopover(){
 if(!popover||!popoverOwner||!toolbar||!active)return;
 const anchor=toolbar.querySelector('[data-rich="'+popoverOwner+'"]');
 if(!anchor)return;
 const a=active.area.getBoundingClientRect(),r=anchor.getBoundingClientRect();
 popover.style.maxHeight=Math.max(120,a.height-40)+'px';
 const width=popover.offsetWidth||200,height=popover.offsetHeight;
 popover.style.left=Math.round(Math.max(a.left+8,Math.min(a.right-width-8,r.left)))+'px';
 let top=r.bottom+4;
 if(top+height>a.bottom-8)top=Math.max(a.top+8,r.top-height-4);
 popover.style.top=Math.round(top)+'px';
}
function option(label,value,selected,style){
 const button=document.createElement('button');
 button.type='button';
 button.setAttribute('role','option');
 button.dataset.richValue=value;
 button.setAttribute('aria-selected',selected?'true':'false');
 button.tabIndex=-1;
 if(style)button.style.cssText=style;
 button.append(document.createTextNode(label));
 return button;
}
function openPopover(owner){
 if(!popover)return;
 if(popoverOwner===owner){closePopover();return;}
 popover.replaceChildren();
 const style=current().style||{};
 if(owner==='family'){
  for(const item of families()){
   const row=option(item[1],item[0],(style.fontFamily||'auto')===item[0]);
   if(item[2])row.style.fontFamily=item[2];
   popover.append(row);
  }
 }else if(owner==='size'){
  for(const size of SIZES)popover.append(option(String(size),String(size),Number(style.fontSize)===size));
 }else if(owner==='color'){
  for(const color of PALETTE){
   const row=document.createElement('button');
   row.type='button';
   row.setAttribute('role','option');
   row.dataset.richValue=color;
   row.setAttribute('aria-selected',String(String(style.textColor).toLowerCase()===color));
   row.tabIndex=-1;
   row.title=color;
   row.className='qisi-run-swatch';
   row.style.background=color;
   popover.append(row);
  }
  popover.append(option('继承节点颜色','inherit',false,'color:#6b6b6b'));
 }
 popover.hidden=false;
 popoverOwner=owner;
 positionPopover();
}
function choose(value){
 const owner=popoverOwner;
 closePopover();
 if(!owner)return;
 if(owner==='family')return apply({fontFamily:value==='auto'?null:value});
 if(owner==='size')return apply({fontSize:Number(value)});
 if(owner==='color')return apply({textColor:value==='inherit'?null:value});
}
function command(kind){
 if(kind==='family'||kind==='size'||kind==='color'){openPopover(kind);return;}
 closePopover();
 if(kind==='reset')return apply({fontFamily:null,fontSize:null,fontWeight:null,fontItalic:null,fontUnderline:null,textColor:null});
 return toggle(kind);
}
function apply(patch){
 const R=rich();
 if(!R||!active||!active.editor.isOpen())return false;
 const editor=active.editor,range=editor.selection();
 if(range.start===range.end){
  const pending=Object.assign({},editor.inputStyle()||{});
  for(const key of PATCH_KEYS){
   if(!own(patch,key))continue;
   if(patch[key]===null)delete pending[key];else pending[key]=patch[key];
  }
  editor.setInputStyle(Object.keys(pending).length?pending:null);
  schedule();
  return true;
 }
 const ok=editor.applyRange(range.start,range.end,patch);
 if(ok){editor.setInputStyle(null);schedule();}
 return ok;
}
function toggle(kind){
 const state=current(),style=state.style||{},mixed=state.mixed||[],editor=active&&active.editor;
 const key=kind==='bold'?'fontWeight':kind==='italic'?'fontItalic':'fontUnderline';
 const next=kind==='bold'?(Number(style.fontWeight)===600&&!mixed.includes('fontWeight')?400:600):(kind==='italic'?!(style.fontItalic===true&&!mixed.includes('fontItalic')):!(style.fontUnderline===true&&!mixed.includes('fontUnderline')));
 if(editor&&editor.isOpen()){
  const range=editor.selection();
  if(range.start===range.end){
   const base=editor.read(),fallback=baseStyle(),len=base.title.length,R=rich();
   const at=len?Math.max(0,Math.min(len-1,range.start)):0;
   const under=R&&len?R.styleAt(base,at,fallback):fallback;
   return apply({[key]:under[key]===next?null:next});
  }
 }
 return apply({[key]:next});
}
function refresh(){
 if(!toolbar||!active)return;
 const state=current(),style=state.style||{};
 text('.qisi-run-family',labelOf(style.fontFamily||'auto'));
 text('.qisi-run-size',style.fontSize?String(style.fontSize):'字号');
 const swatch=toolbar.querySelector('.qisi-run-color i');
 if(swatch)swatch.style.background=style.textColor&&style.textColor!=='transparent'?style.textColor:'#c9c9c9';
 pressed('.qisi-run-bold',Number(style.fontWeight)===600);
 pressed('.qisi-run-italic',style.fontItalic===true);
 pressed('.qisi-run-underline',style.fontUnderline===true);
 toolbar.classList.toggle('qisi-run-pending',!!state.pending);
 toolbar.title=state.pending?'当前输入样式（未选中文字）':'所选文字的格式';
}
function schedule(){
 if(queued)return;
 queued=true;
 requestAnimationFrame(()=>{queued=false;if(!active||!active.editor.isOpen())return;refresh();position();});
}
/* ---------- composition and navigation keep typed text in the right style ---------- */
function onCompositionStart(){compositionRange=active?active.editor.selection():null;}
function onCompositionEnd(){
 const range=compositionRange;
 compositionRange=null;
 if(!active||!range)return;
 const editor=active.editor,R=rich();
 if(!R)return;
 const after=editor.selection();
 const start=range.start,end=Math.max(after.start,after.end);
 if(end<=start)return;
 const pending=editor.inputStyle();
 if(pending&&Object.keys(pending).length){editor.applyRange(start,end,pending);editor.setSelection(end,end);schedule();return;}
 for(const run of editor.read().textRuns||[]){
  if(run.start<start&&start<=run.end){editor.applyRange(start,end,run.style);editor.setSelection(end,end);break;}
 }
 schedule();
}
function onNavigate(event){
 if(!active||!active.editor)return;
 if(event.type==='keydown'){
  if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown'].includes(event.key))return;
 }
 active.editor.setInputStyle(null);
 closePopover();
 schedule();
}
function onDocumentEscape(event){
 if(event.key!=='Escape'||!popoverOwner)return;
 event.preventDefault();event.stopImmediatePropagation();
 closePopover();
}
/* ---------- instance wrapper ---------- */
function paintBase(el,family,node){
 if(!el)return;
 const resolved=resolvedNodeStyle();
 const stack=fonts()[family]||fonts()[node.fontFamily]||(resolved&&resolved.stack)||'';
 el.style.fontFamily=stack||'';
 const weight=resolved?resolved.weight:(node.fontWeight===600?600:400);
 el.style.fontWeight=weight===600?'600':'400';
 /* The editor box must stay decoration-neutral: italic and underline are painted on
    each fragment span, because a descendant cannot cancel an inherited decoration. */
 el.style.removeProperty('font-style');
 el.style.removeProperty('text-decoration');
 const textColor=node.textColor&&node.textColor!=='transparent'?node.textColor:(resolved&&resolved.text&&resolved.text!=='transparent'?resolved.text:'');
 el.style.color=textColor;
}
function wrap(editor,api){
 const out={};
 for(const key of Object.keys(editor))out[key]=editor[key];
 const baseOpen=editor.open,baseClose=editor.close;
 out.rich=()=>out;
 out.open=function(node){
  teardown();
  baseOpen(node);
  if(!editor.isOpen())return;
  const el=document.getElementById('inline-editor'),area=document.getElementById('canvas-area');
  if(!el||!area)return;
  active={editor,state:api.state,el,area};
  editor.setInputStyle(null);
  paintBase(el,node.fontFamily,node);
  editor.resize();
  build();
  el.addEventListener('compositionstart',onCompositionStart,true);
  el.addEventListener('compositionend',onCompositionEnd,false);
  el.addEventListener('keydown',onNavigate,true);
  el.addEventListener('pointerup',onNavigate,true);
  document.addEventListener('keydown',onDocumentEscape,true);
  document.addEventListener('selectionchange',schedule,true);
  global.addEventListener('resize',schedule,true);
  refresh();
  position();
 };
 out.close=function(cancel){
  const el=active&&active.el;
  if(el){
   el.removeEventListener('compositionstart',onCompositionStart,true);
   el.removeEventListener('compositionend',onCompositionEnd,false);
   el.removeEventListener('keydown',onNavigate,true);
   el.removeEventListener('pointerup',onNavigate,true);
  }
  document.removeEventListener('keydown',onDocumentEscape,true);
  document.removeEventListener('selectionchange',schedule,true);
  global.removeEventListener('resize',schedule,true);
  active=null;
  teardown();
  return baseClose(cancel);
 };
 return out;
}
function install(){
 if(installed)return false;
 const factory=global.ZInlineEditor;
 if(!factory||typeof factory.create!=='function')return false;
 const create=factory.create;
 factory.create=function(api){
  const editor=create(api);
  return editor&&typeof editor.open==='function'?wrap(editor,api):editor;
 };
 installed=true;
 return true;
}
const api={
 install,
 formatSelection:kind=>{if(!active||!active.editor.isOpen()||!rich())return false;toggle(kind);return true;},
 setFamily:value=>apply({fontFamily:value}),
 setSize:value=>apply({fontSize:Number(value)}),
 setColor:value=>apply({textColor:value}),
 clearFormat:()=>apply({fontFamily:null,fontSize:null,fontWeight:null,fontItalic:null,fontUnderline:null,textColor:null}),
 toolbar:()=>toolbar,
 state:()=>{
  if(!active)return {open:false};
  const state=view();
  return {open:active.editor.isOpen(),nodeId:active.state.editing?active.state.editing.id:null,range:active.editor.selection(),style:state.style,mixed:state.mixed,overrides:state.overrides,pending:!!state.pending,input:active.editor.inputStyle(),toolbar:!!toolbar&&!toolbar.hidden,popover:popoverOwner};
 }};
global.QisiRichEditor=api;
install();
global.addEventListener('load',install,{once:true});
})(window);
