/* Focused appearance inspector. Every visual edit goes through the document undo stack. */
(function(global){
'use strict';
function create(api){
 const {state,map,commit,finishEdit,closeDetail,toast,canvas,renderMap}=api,C=global.ZCore,V=global.ZVisual,R=global.ZRelations,$=id=>document.getElementById(id),E=C.esc;
 const panel=$('appearance-panel'),body=$('appearance-content');let tab='diagram',scope='node',signature='',working=false;
 const nodes=()=>scope==='map'?Object.keys(map().nodes):scope==='branch'?C.descendants(map(),state.sel):[state.sel];
 const select=(field,items)=>`<select data-appearance="${field}" aria-label="${field}">${items.map(([value,label])=>`<option value="${value}">${label}</option>`).join('')}</select>`;
 const color=(field,label,reset=false)=>`<div class="appearance-row"><label>${label}</label><div class="appearance-color"><input type="color" data-appearance="${field}" aria-label="${label}"><input type="text" class="hex-input" data-appearance="${field}" data-hex="true" maxlength="7" aria-label="${label}十六进制">${reset?`<button data-style-reset="${field}" title="恢复默认" aria-label="恢复${label}默认">↺</button>`:''}</div></div>`;
 const range=(field,label,min,max,step)=>`<label class="appearance-range"><span>${label}<output data-output="${field}"></output></span><input type="range" min="${min}" max="${max}" step="${step}" data-appearance="${field}" aria-label="${label}"></label>`;
 function markup(){
  if(tab==='relation-label')return `<details open><summary>关系说明文字</summary><div class="appearance-row"><label>字号</label><div class="font-stepper"><button data-rel-label-font-step="-1" aria-label="减小关系说明字号">A−</button><input type="number" min="10" max="48" step="1" data-appearance="relationLabel:labelSize" aria-label="关系说明字号"><span>px</span><button data-rel-label-font-step="1" aria-label="增大关系说明字号">A＋</button></div></div><div class="appearance-row"><label>字体</label>${select('relationLabel:labelFontFamily',[['system','系统无衬线'],['sans','清晰无衬线'],['serif','宋体／衬线'],['mono','等宽字体']])}</div><div class="appearance-row"><label>字重</label>${select('relationLabel:labelFontWeight',[['400','常规'],['600','加粗']])}</div>${color('relationLabel:labelColor','文字颜色',true)}<button class="appearance-reset" data-reset-relation-label>恢复文字默认</button></details><p class="appearance-caption">这里只调整关系说明文字。关系线的位置、颜色、线型和箭头需要明确点击线条后再调整。</p>`;
  if(tab==='diagram')return `<details open><summary>布局与间距</summary><div class="appearance-row"><label>布局方向</label><select id="dock-layout"><option value="both">双侧</option><option value="right">向右</option><option value="left">向左</option></select></div><div class="appearance-row"><label>主题水平间距</label><input data-appearance="map:horizontalGap" type="number" min="20" max="180"></div><div class="appearance-row"><label>分支垂直间距</label><input data-appearance="map:verticalGap" type="number" min="8" max="100"></div><button class="appearance-reset" data-action="arrange-roots">整理独立主题位置</button></details><p class="appearance-caption">只改变当前导图，不影响其他主题。</p><details open><summary>背景</summary>${color('map:background','背景颜色')}<div class="appearance-row"><label>辅助底纹</label>${select('map:pattern',[['none','无底纹'],['dots','点阵'],['grid','网格']])}</div>${color('map:patternColor','底纹颜色')}</details><details open><summary>连线与节点</summary><div class="appearance-row"><label>路径</label>${select('map:lineStyle',[['curve','平滑曲线'],['elbow','圆角折线'],['straight','直线']])}</div><div class="appearance-row"><label>线型</label>${select('map:lineDash',[['solid','实线'],['dashed','虚线'],['dotted','点线'],['longdash','长虚线'],['dashdot','点划线']])}</div>${range('map:lineWidth','线条粗细',.5,5,.1)}${range('map:lineOpacity','线条可见度',.15,1,.05)}<label class="appearance-check"><input type="checkbox" id="line-auto" data-appearance="line-auto">跟随各分支的颜色</label>${color('map:lineColor','统一连线颜色')}<div class="appearance-row"><label>全图节点形状</label>${select('map:nodeShape',[['auto','按层级默认'],['rounded','圆角矩形'],['square','直角矩形'],['pill','胶囊'],['ellipse','椭圆'],['diamond','菱形'],['hexagon','六边形'],['underline','下划线'],['none','仅文字']])}</div><p class="appearance-caption">节点单独设置的形状优先。字体与字色在“节点与文字”中调整。</p><button class="appearance-reset" data-reset-diagram>恢复画布与连线默认</button></details>`;
  return `<label class="appearance-scope"><span>应用范围</span><select id="appearance-scope" aria-label="样式应用范围"><option value="node">所选节点</option><option value="branch">整条分支（包括隐藏子节点）</option><option value="map">当前导图全部节点</option></select></label><p class="appearance-caption" id="appearance-scope-count"></p><div class="appearance-row"><label>标记</label><select id="dock-node-mark" aria-label="节点标记"><option value="">无</option><option value="todo">待办</option><option value="done">完成</option><option value="star">重点</option></select></div><details open><summary>文字</summary><div class="appearance-row"><label>字号</label><div class="font-stepper"><button data-font-step="-1" aria-label="减小字号">A−</button><input type="number" min="10" max="48" step="1" data-appearance="node:fontSize" aria-label="外观节点字号"><span>px</span><button data-font-step="1" aria-label="增大字号">A＋</button></div></div><div class="appearance-row"><label>字体</label>${select('node:fontFamily',[['auto','默认（标题衬线）'],['sans','清晰无衬线'],['serif','宋体／衬线'],['system','系统字体'],['mono','等宽字体']])}</div><div class="appearance-row"><label>字重</label>${select('node:fontWeight',[['400','常规'],['600','加粗']])}</div>${color('node:textColor','文字颜色',true)}</details><details open><summary>节点样式</summary><div class="appearance-row"><label>形状</label>${select('node:shape',[['auto','跟随整张图'],['rounded','圆角矩形'],['square','直角矩形'],['pill','胶囊'],['ellipse','椭圆'],['diamond','菱形'],['hexagon','六边形'],['underline','下划线'],['none','仅文字']])}</div>${color('node:fillColor','填充颜色',true)}<label class="appearance-check"><input type="checkbox" data-appearance="transparent-fill">透明填充</label>${color('node:borderColor','边框颜色',true)}${color('node:color','分支颜色',true)}<button class="appearance-reset" data-reset-nodes>恢复此范围的节点样式</button></details>`;
 }
 function refresh(force=false){if(panel.hidden)return;const m=map(),relation=state.relationId&&m.relations.find(r=>r.id===state.relationId),tabs=$('appearance-diagram-tab').parentElement,foot=panel.querySelector('.appearance-foot');
  if(tab==='relation-label'){if(!relation)return;const key=[m.id,relation.id,tab].join('|');if(force||key!==signature){signature=key;body.innerHTML=markup();}tabs.hidden=true;if(foot)foot.textContent='关系说明文字 · 实时应用 · 支持撤销 · 随导图保存';$('appearance-diagram-tab').classList.remove('active');$('appearance-node-tab').classList.remove('active');const s=R.style(relation.style),ls=R.labelStyle(s);for(const el of body.querySelectorAll('[data-appearance]')){const k=el.dataset.appearance.split(':')[1],value=k==='labelSize'?s.labelSize:k==='labelFontFamily'?s.labelFontFamily:k==='labelFontWeight'?s.labelFontWeight:k==='labelColor'?ls.color:'';if(el!==document.activeElement||force)el.value=String(value);}return;}
  tabs.hidden=false;if(foot)foot.innerHTML='Ctrl + = / − 调选中节点字号<br>实时应用 · 支持撤销 · 随导图保存';const n=m.nodes[state.sel];if(!n)return;const key=[m.id,n.id,tab,scope].join('|');
  if(force||key!==signature){signature=key;body.innerHTML=markup();}
  if($('dock-layout'))$('dock-layout').value=m.layout;
 $('appearance-diagram-tab').classList.toggle('active',tab==='diagram');$('appearance-node-tab').classList.toggle('active',tab==='node');
  $('appearance-diagram-tab').setAttribute('aria-selected',String(tab==='diagram'));$('appearance-node-tab').setAttribute('aria-selected',String(tab==='node'));
  const b=state.layout?.byId[n.id],s=V.style(m,n,b?.d??C.depthOf(m,n.id),b?.color||'#6489b9'),a=V.normalizeAppearance(m.appearance);
     if($('appearance-scope')){$('appearance-scope').value=scope;$('appearance-scope-count').textContent=scope==='node'?'':nodes().length+' 个节点';$('appearance-scope-count').hidden=scope==='node';}
   if($('dock-node-mark'))$('dock-node-mark').value=n.mark||'';
  for(const el of body.querySelectorAll('[data-appearance]')){
   const field=el.dataset.appearance;let value;
   if(field==='line-auto'){el.checked=!a.lineColor;continue;}if(field==='transparent-fill'){el.checked=s.fill==='transparent';continue;}
   const [type,k]=field.split(':');
   if(type==='map')value=a[k];else value=k==='fontSize'?s.size:k==='fontFamily'?n.fontFamily||'auto':k==='fontWeight'?s.weight:k==='shape'?n.shape||'auto':k==='nodeWidth'?n.nodeWidth??'':k==='textColor'?s.text:k==='fillColor'?s.fill:k==='borderColor'?s.border:k==='color'?b?.color||'#6489b9':'';
   if(k==='lineColor'&&!a.lineColor)value='#718679';
   if(value==='transparent')value='#ffffff';
   if(el!==document.activeElement||force){el.value=String(value);}
   if(type==='map'&&k==='lineColor')el.disabled=!a.lineColor;
   if(type==='map'&&k==='patternColor')el.disabled=a.pattern==='none';
   if(type==='node'&&k==='fillColor')el.disabled=s.fill==='transparent';
  }
  for(const el of body.querySelectorAll('[data-output]')){const k=el.dataset.output.split(':')[1];el.textContent=k==='lineOpacity'?Math.round(a[k]*100)+'%':a[k]+' px';}
 }
 function open(nextTab){finishEdit();closeDetail();if(nextTab)tab=nextTab;panel.hidden=false;$('canvas-area').classList.add('appearance-open');$('appearance-button').setAttribute('aria-expanded','true');refresh(true);api.onVisibility?.(true);}
 function close(){panel.hidden=true;$('canvas-area').classList.remove('appearance-open');$('appearance-button').setAttribute('aria-expanded','false');api.onVisibility?.(false);canvas.focus({preventScroll:true});}
 function changeNode(key,value,reset=false,scopeOverride){
  const m=map(),ids=scopeOverride==='selected'?[state.sel]:nodes();if(!ids.length)return;
  const group=`appearance:${m.id}:${state.sel}:${scopeOverride||scope}:${key}`;
  const ok=commit(d=>{if(scope==='map'&&!scopeOverride&&(key==='fontFamily'||key==='shape')){const apKey=key==='shape'?'nodeShape':'fontFamily';d.appearance=V.normalizeAppearance({...d.appearance,[apKey]:reset||value==='auto'?'auto':value});}for(const id of ids){if(reset||((key==='fontFamily'||key==='shape')&&value==='auto'))delete d.nodes[id][key];else d.nodes[id][key]=value;if(d.nodes[id].textRuns?.length&&['fontFamily','fontSize','fontWeight','textColor'].includes(key)){const cleaned=[];for(const run of d.nodes[id].textRuns){const rs={...run.style};delete rs[key];if(Object.keys(rs).length)cleaned.push({start:run.start,end:run.end,style:rs});}if(cleaned.length)d.nodes[id].textRuns=cleaned;else delete d.nodes[id].textRuns;}}},'修改节点外观',{group});if(ok&&['fontSize','fontFamily','fontWeight','shape','nodeWidth'].includes(key))api.ensureSelectionVisible();
 }
 function changeMap(key,value,group=true){commit(m=>{m.appearance=V.normalizeAppearance({...m.appearance,[key]:value});},'修改画布与连线',{group:group?'appearance-map:'+map().id+':'+key:null});}
 function changeRelationLabel(key,value,reset=false){const id=state.relationId;if(!id)return;commit(m=>{const r=m.relations.find(x=>x.id===id);if(!r)return;const raw={...(r.style||{})};if(reset)delete raw[key];else raw[key]=value;r.style=R.style(raw);},'修改关系说明文字',{group:'relation-label-style:'+map().id+':'+id+':'+key});}
 function step(delta,keyboard=false){if(tab==='relation-label'){const r=state.relationId&&map().relations.find(x=>x.id===state.relationId);if(!r)return;const size=R.style(r.style).labelSize;changeRelationLabel('labelSize',Math.max(10,Math.min(48,size+delta)));refresh();return;}const ids=keyboard?[state.sel]:nodes();
  const ok=commit(m=>{for(const id of ids){const depth=C.depthOf(m,id),s=V.style(m,m.nodes[id],depth);m.nodes[id].fontSize=Math.max(10,Math.min(48,s.size+delta));}},'调整节点字号',{group:'font-step:'+map().id+':'+state.sel+':'+(keyboard?'node':scope)});
  if(ok)api.ensureSelectionVisible();if(!ok&&!state.conflict)toast('字号范围为 10–48 px。');refresh();
 }
 function valueChanged(el){const field=el.dataset.appearance;if(!field)return;
  try{
   if(field==='line-auto'){changeMap('lineColor',el.checked?'': '#718679');refresh();return;}
   if(field==='transparent-fill'){if(el.checked)changeNode('fillColor','transparent');else changeNode('fillColor','#ffffff');refresh();return;}
   const [type,k]=field.split(':');let value=el.value;
   if(k==='nodeWidth'&&!String(value).trim()){changeNode(k,null,true);refresh();return;}if(['fontSize','fontWeight','nodeWidth','lineWidth','lineOpacity','horizontalGap','verticalGap','labelSize','labelFontWeight'].includes(k)){value=Number(value);if(!Number.isFinite(value))throw Error('请输入合法数值。');if((k==='fontSize'||k==='labelSize')&&(value<10||value>48))throw Error('字号范围为 10–48 px。');if(k==='nodeWidth'&&(value<80||value>800))throw Error('节点宽度范围为 80–800 px。');}
   if(el.type==='color'||el.dataset.hex){if(!V.color(value))throw Error('颜色请使用六位十六进制，例如 #6589B9。');}
   if(type==='map')changeMap(k,value);else if(type==='relationLabel')changeRelationLabel(k,value);else changeNode(k,value,value==='auto');refresh();
  }catch(e){toast(e.message,true);refresh(true);}
 }
 body.addEventListener('input',e=>{if(['range','color'].includes(e.target.type))valueChanged(e.target);});
 body.addEventListener('change',e=>{if(e.target.id==='dock-node-mark'){changeNode('mark',e.target.value,!e.target.value);refresh();return;}if(e.target.id==='dock-layout'){commit(m=>m.layout=e.target.value,'调整布局方向');return;}if(e.target.id==='appearance-scope'){scope=e.target.value;refresh(true);return;}valueChanged(e.target);});
 body.addEventListener('click',e=>{
  const reset=e.target.closest('[data-style-reset]');if(reset){const [type,key]=reset.dataset.styleReset.split(':');if(type==='relationLabel')changeRelationLabel(key,null,true);else changeNode(key,null,true);refresh(true);return;}
  const relationStep=e.target.closest('[data-rel-label-font-step]');if(relationStep){step(Number(relationStep.dataset.relLabelFontStep));return;}const stepButton=e.target.closest('[data-font-step]');if(stepButton){step(Number(stepButton.dataset.fontStep));return;}
  if(e.target.closest('[data-reset-diagram]')){commit(m=>{delete m.appearance;},'恢复画布默认');refresh(true);}
  if(e.target.closest('[data-reset-relation-label]')){const id=state.relationId;commit(m=>{const r=m.relations.find(x=>x.id===id);if(r){const raw={...(r.style||{})};for(const key of ['labelSize','labelColor','labelFontFamily','labelFontWeight'])delete raw[key];r.style=R.style(raw);}},'恢复关系说明文字默认');refresh(true);return;}if(e.target.closest('[data-reset-nodes]')){const ids=nodes();commit(m=>{for(const id of ids)for(const key of ['fontSize','fontFamily','fontWeight','textColor','fillColor','borderColor','shape','color','nodeWidth'])delete m.nodes[id][key];},'恢复节点样式');refresh(true);}
 });
 $('appearance-close').onclick=close;$('appearance-diagram-tab').onclick=()=>{tab='diagram';refresh(true);};$('appearance-node-tab').onclick=()=>{tab='node';refresh(true);};
 return {open,close,refresh,step,isOpen:()=>!panel.hidden,handle(name){if(name==='appearance'){panel.hidden?open():close();return true;}if(name==='node-appearance'){open('node');return true;}return false;}};
}
global.ZAppearance={create};
})(window);
