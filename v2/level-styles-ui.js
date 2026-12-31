/* Miniature edits position rules only. Its labels are illustrative, never map content. */
(()=>{
'use strict';
const L=window.QisiLevelStyles,V=window.ZVisual,E=window.ZCore.esc;
const names=['中心主题','主分支','子分支'];
const colors=['#ffffff','#dff2e9','#e2edff','#efe7fc','#fff1dc','#ffe7e1'];
const shapes={rounded:'圆角',pill:'胶囊',square:'直角',ellipse:'椭圆',diamond:'菱形',hexagon:'六边形',underline:'下划线',none:'仅文字'};
const fonts={sans:'无衬线',serif:'衬线',system:'系统字体',mono:'等宽',...Object.fromEntries(window.QisiEditorTools.FONT_OPTIONS.map(([k,v])=>[k,v]))};
function create(api,schedule,saveLevels){
 let mapId,level='',baseline,last,more=false,signature='',element;
 function reset(){level='';baseline=last=null;more=false;signature='';}
 function begin(key){
  reset();level=key;baseline=L.copyRules(api.map().levelStyles)[key]||{};last=baseline;
  schedule();
 }
 function modify(rule){
  if(!level||api.map().id!==mapId||api.state.conflict)return;
  const rules=V.validateLevelStyles({...api.map().levelStyles,[level]:rule});
  const ok=api.commit(m=>{
   if(Object.keys(rules).length)m.levelStyles=rules;else delete m.levelStyles;
  },'调整'+names[L.levels.indexOf(level)]+'样式');
  if(ok)last=rules[level]||{};
  schedule();
 }
 function set(field,value){
  const rule={...api.map().levelStyles?.[level]};
  if(value==null||value==='')delete rule[field];else rule[field]=value;
  modify(rule);
 }
 function onClick(e){
  const b=e.target.closest('button');if(!b)return;
  const d=b.dataset;
  if(d.level)return begin(d.level);
  if(d.close!==undefined){reset();schedule();return;}
  if(d.saveLevels!==undefined)return saveLevels();
  if(d.revert!==undefined)return modify(baseline);
  if(d.reset!==undefined)return modify({});
  if(d.more!==undefined){more=!more;schedule();return;}
  if(d.fill)return set('fillColor',d.fill);
  const s=L.resolveNodeStyle(api.map(),{},L.levels.indexOf(level));
  if(d.step)return set('fontSize',Math.max(10,Math.min(48,s.fontSize+Number(d.step))));
  if(d.toggle==='fontWeight')return set(d.toggle,s.fontWeight===600?400:600);
  if(d.toggle)return set(d.toggle,!s[d.toggle]);
  if(d.clear)return set(d.clear,null);
 }
 function onChange(e){
  const key=e.target.dataset.rule;if(!key)return;
  const value=e.target.value;
  if(key==='fontSize'&&value&&(+value<10||+value>48)){
   api.toast('字号范围为 10–48 px。',true);signature='';schedule();return;
  }
  set(key,key==='fontSize'&&value?Number(value):value);
 }
 function option(field,label,items,value){
  return '<select data-rule="'+field+'" aria-label="'+label+'"><option value="">继承</option>'+
   Object.entries(items).map(([k,name])=>'<option value="'+k+'"'+(k===value?' selected':'')+'>'+E(name)+'</option>').join('')+'</select>';
 }
 function controls(m,rule,dirty){
  const i=L.levels.indexOf(level),s=L.resolveNodeStyle(m,{},i);
  const button=(key,label,glyph,pressed)=>'<button type="button" data-toggle="'+key+'" aria-label="'+label+'" aria-pressed="'+pressed+'">'+glyph+'</button>';
  const color=(key,label)=>'<label title="'+label+'">'+label+'<input aria-label="'+label+'" type="color" data-rule="'+key+'" value="'+(s[key]==='transparent'?'#ffffff':E(s[key]))+'"></label>';
  return '<div class="ql-controls"><div class="ql-row"><strong>'+names[i]+'</strong><small>手动格式优先</small><i></i>'+
   '<button type="button" data-reset title="恢复此层继承" aria-label="恢复此层继承">↺</button><button type="button" data-close aria-label="收起层级调整">×</button></div>'+
   '<div class="ql-row ql-swatches">'+colors.map(c=>'<button type="button" data-fill="'+c+'" aria-label="填充 '+c+'" aria-pressed="'+(s.fillColor===c)+'" style="background:'+c+'">'+(s.fillColor===c?'✓':'')+'</button>').join('')+
   '<label title="自选填色">＋<input type="color" aria-label="自选填色" data-rule="fillColor" value="'+(s.fillColor==='transparent'?'#ffffff':E(s.fillColor))+'"></label></div>'+
   '<div class="ql-row ql-font">'+option('fontFamily','层级字体',fonts,rule.fontFamily)+
   '<div><button type="button" data-step="-1" aria-label="减小层级字号">−</button><input aria-label="层级字号" type="number" min="10" max="48" data-rule="fontSize" value="'+s.fontSize+'"><button type="button" data-step="1" aria-label="增大层级字号">＋</button></div>'+
   button('fontWeight','层级加粗','<b>B</b>',s.fontWeight===600)+'</div>'+
   '<div class="ql-row">形状'+option('shape','层级形状',shapes,rule.shape)+'<i></i>'+color('textColor','字色')+'<button type="button" data-more aria-label="更多层级设置" aria-expanded="'+more+'">…</button></div>'+
   (more?'<div class="ql-row">'+button('fontItalic','层级斜体','<em>I</em>',s.fontItalic)+button('fontUnderline','层级下划线','<u>U</u>',s.fontUnderline)+color('borderColor','边框')+'<button type="button" data-fill="transparent">透明</button></div>'+
     '<div class="ql-row ql-inherit">'+Object.keys(rule).map(k=>'<button type="button" data-clear="'+k+'">↺ '+({fontFamily:'字体',fontSize:'字号',fontWeight:'字重',fontItalic:'斜体',fontUnderline:'下划线',shape:'形状',fillColor:'填色',borderColor:'边框',textColor:'字色'})[k]+'</button>').join('')+'</div>':'')+
   '<div class="ql-row ql-foot">'+(dirty?'<button type="button" data-revert>撤回调整</button>':'')+
   '<i></i><button type="button" data-save-levels '+(m.levelStyles?'':'disabled')+'>仅保存层级</button></div></div>';
 }
 function render(target,matched){
  const m=api.map();
  if(mapId!==m.id){reset();mapId=m.id;}
  const rule=m.levelStyles?.[level]||{};
  // A template application, undo or peer update ends the previous revert scope.
  if(level&&JSON.stringify(rule)!==JSON.stringify(last)){baseline=last=rule;}
  const next=JSON.stringify([m.id,m.appearance,m.levelStyles,level,more,matched,baseline]);
  if(element===target&&next===signature)return;
  const active=target.contains(document.activeElement)?document.activeElement:null;
  const focus=active&&Array.from(active.attributes).find(a=>a.name.startsWith('data-'));
  signature=next;element=target;
  const a=V.normalizeAppearance(m.appearance);
  const line=a.lineColor||'#a6b9af';
  target.innerHTML='<div class="ql-tree" role="group" aria-label="点击示意图调整对应层级" style="background:'+E(a.background)+'">'+
   '<svg viewBox="0 0 240 136" preserveAspectRatio="none" aria-hidden="true"><path d="M44 68 C65 68 48 34 75 34 M44 68 C65 68 48 102 75 102 M135 34 C157 34 150 17 172 17 M135 34 C157 34 150 51 172 51 M135 102 C157 102 150 85 172 85 M135 102 C157 102 150 119 172 119" fill="none" stroke="'+E(line)+'"/></svg></div>';
  const tree=target.firstChild;
  const labels=[['中心'],['主分支','主分支'],['子主题','子主题','子主题','子主题']];
  L.levels.forEach((k,d)=>{
   const style=L.resolveNodeStyle(m,{},d),col=document.createElement('div');tree.append(col);
   labels[d].forEach(label=>{
    const b=document.createElement('button');b.type='button';b.dataset.level=k;b.dataset.shape=style.shape;
    b.setAttribute('aria-label','调整'+names[d]+'样式');b.setAttribute('aria-pressed',String(level===k));
    b.title='点击调整'+names[d];b.textContent=label;
    Object.assign(b.style,{color:style.textColor,backgroundColor:style.fillColor,borderColor:style.borderColor,
     fontFamily:V.FONTS[style.fontFamily],fontSize:Math.min(d?15:18,Math.max(10,style.fontSize*.74))+'px',
     fontWeight:style.fontWeight,fontStyle:style.fontItalic?'italic':'normal',textDecoration:style.fontUnderline?'underline':'none'});
    col.append(b);
   });
  });
  if(level)target.insertAdjacentHTML('beforeend',controls(m,rule,JSON.stringify(rule)!==JSON.stringify(baseline)));
  if(!matched&&m.levelStyles)target.insertAdjacentHTML('beforeend','<small class="ql-unsaved">尚未保存为样式模板</small>');
  target.onclick=onClick;target.onchange=onChange;
  if(focus)target.querySelector('['+focus.name+'="'+CSS.escape(focus.value)+'"]')?.focus({preventScroll:true});
 }
 return {render,reset};
}
window.QisiLevelPanel={create};
})();
