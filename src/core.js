/* Pure document operations. No browser APIs or network access required. */
(function(global){
'use strict';
const Q=typeof module!=='undefined'&&module.exports?require('./content-core.js'):global.ZContent;
const R=typeof module!=='undefined'&&module.exports?require('./relations-core.js'):global.ZRelations;
const V=typeof module!=='undefined'&&module.exports?require('./visual-core.js'):global.ZVisual;
const I=typeof module!=='undefined'&&module.exports?require('./inline-core.js'):global.ZInline;
const label=I.label;
const LIMITS={nodes:2000,maps:40,totalNodes:10000,depth:40,title:320,note:100000,file:25165824};
const uid=(p='n')=>p+'-'+(global.crypto?.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2));
const clone=x=>JSON.parse(JSON.stringify(x));
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const idOK=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x)&&!['__proto__','prototype','constructor'].includes(x);
function node(title='新节点'){const id=uid();return {id,title,note:'',children:[],collapsed:false};}
function newMap(title='未命名导图'){const root=node(title);return {id:uid('map'),title,rootId:root.id,roots:[root.id],rootPositions:{[root.id]:{x:0,y:0}},nodes:{[root.id]:root},relations:[],layout:'both',view:{x:0,y:0,k:1},updatedAt:new Date().toISOString()};}
function rootIds(m){return m.roots||[m.rootId];}
function isRoot(m,id){return rootIds(m).includes(id);}
function rootOf(m,id){let p=m.nodes[id],n;while(p&&(n=parentOf(m,p.id)))p=n;return p?.id;}
function rootPoint(m,id){const p=m.rootPositions?.[id];return p?{...p}:{x:rootIds(m).indexOf(id)*600,y:0};}
function validPoint(p){return p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&Math.abs(p.x)<=1000000&&Math.abs(p.y)<=1000000;}
function ensureRoots(m){m.roots=[...rootIds(m)];m.rootPositions={...m.rootPositions};for(const id of m.roots)m.rootPositions[id]=rootPoint(m,id);}
function addRoot(m,title='新主题',point={x:0,y:0}){if(Object.keys(m.nodes).length>=LIMITS.nodes)throw Error('节点数量已达上限。');if(!validPoint(point))throw Error('主题位置超出范围。');ensureRoots(m);const n=node(title);m.nodes[n.id]=n;m.roots.push(n.id);m.rootPositions[n.id]={...point};return n.id;}
function detachRoot(m,id,point){if(!m.nodes[id]||!validPoint(point))throw Error('主题或位置无效。');ensureRoots(m);const p=parentOf(m,id);if(p)p.children=p.children.filter(k=>k!==id);if(!m.roots.includes(id))m.roots.push(id);m.rootPositions[id]={...point};delete m.nodes[id].side;m.nodes[id].collapsed=false;return id;}
function setRootPoint(m,id,point){if(!isRoot(m,id)||!validPoint(point))throw Error('只能移动独立主题的位置。');ensureRoots(m);m.rootPositions[id]={...point};}
function parentOf(m,id){for(const n of Object.values(m.nodes))if(n.children.includes(id))return n;return null;}
function descendants(m,id){const r=[];function visit(k){r.push(k);m.nodes[k].children.forEach(visit);}visit(id);return r;}
function depthOf(m,id){let d=0,p=parentOf(m,id);while(p){d++;p=parentOf(m,p.id);}return d;}
function unsupportedExtension(message){const error=Error(message);error.code='QISI_UNSUPPORTED_EXTENSION';throw error;}
function assertSupportedExtensions(raw){
 if(!raw||typeof raw!=='object')return;
 const editorAvailable=!!api.__qisiEditorTools;
 if(!editorAvailable&&['layoutMode','pathMode'].some(k=>raw.appearance?.[k]!==undefined))unsupportedExtension('此导入工具不支持扩展布局，无法安全保留内容；请使用栖思页面。');
 if(!editorAvailable&&raw.appearance?.fontFamily!==undefined&&raw.appearance.fontFamily!=='auto'&&!Object.hasOwn(V.FONTS,raw.appearance.fontFamily))unsupportedExtension('此导入工具不支持扩展字体，无法安全保留内容；请使用栖思页面。');
 for(const n of Object.values(raw.nodes||{})){
  if(!n||typeof n!=='object')continue;
  if(n.textRuns!==undefined&&!I.__qisiRichText)unsupportedExtension('此导入工具不支持富文本，无法安全保留内容；请使用支持富文本的栖思页面。');
  if(!editorAvailable&&['fontItalic','fontUnderline','summaryOf','summaryOffset'].some(k=>n[k]!==undefined))unsupportedExtension('此导入工具不支持节点扩展样式，无法安全保留内容；请使用栖思页面。');
  if(!editorAvailable&&n.fontFamily!==undefined&&n.fontFamily!=='auto'&&!Object.hasOwn(V.FONTS,n.fontFamily))unsupportedExtension('此导入工具不支持节点扩展字体，无法安全保留内容；请使用栖思页面。');
  if(!Q.__qisiMedia&&n.table?.theme!==undefined)unsupportedExtension('此导入工具不支持表格扩展样式，无法安全保留内容；请使用栖思页面。');
 }
 if(!editorAvailable&&(Array.isArray(raw.relations)?raw.relations:[]).some(r=>['labelItalic','labelUnderline'].some(k=>r?.style?.[k]!==undefined)))unsupportedExtension('此导入工具不支持关系文字扩展样式，无法安全保留内容；请使用栖思页面。');
 if(!editorAvailable&&(Array.isArray(raw.relations)?raw.relations:[]).some(r=>r?.style?.labelFontFamily!==undefined&&!['auto','sans','serif','system','mono'].includes(r.style.labelFontFamily)))unsupportedExtension('此导入工具不支持关系文字扩展字体，无法安全保留内容；请使用栖思页面。');
}
// Compatible producers may attach JSON data the editor does not understand.
// Keep those fields opaque through normalization, undo, export and read-back.
// Known properties must still pass their own validators (including defaults).
const mapFields=new Set(['id','title','rootId','roots','rootPositions','nodes','relations','layout',
 'appearance','levelStyles','view','updatedAt']);
const nodeFields=new Set(['id','title','note','children','collapsed','color','side','mark','fontSize',
 'fontFamily','fontWeight','fontItalic','fontUnderline','textColor','fillColor','borderColor',
 'shape','nodeWidth','summaryOf','summaryOffset','images','inlineImages','textRuns','table']);
function extensionKeys(value,kind){
 const known=kind==='map'?mapFields:nodeFields;
 return Object.keys(value).filter(key=>!known.has(key));
}
function preserveExtensions(raw,target,kind){
 for(const key of extensionKeys(raw,kind)){
  if(key==='__proto__'||key==='constructor'||key==='prototype')
   unsupportedExtension('含无法安全保留的扩展字段，请保留原件。');
  if(raw[key]!==undefined)target[key]=clone(raw[key]);
 }
}
const LEVEL_EDITOR='0.18.0';
function needsLevelFormat(map){
 return map?.levelStyles!==undefined || Object.values(map?.nodes||{}).some(n=>n?.fontItalic===false||n?.fontUnderline===false);
}
function unwrapMap(raw){
 if(raw?.format!=='qisi-map')return raw;
 if(raw.version!==2||raw.minEditor!==LEVEL_EDITOR||!raw.map||raw.map.format!==undefined||
   Object.keys(raw).some(k=>!['format','version','minEditor','map'].includes(k)))
  unsupportedExtension('单图格式不受支持，请先保留原件。');
 return raw.map;
}
function fileMap(map){
 return needsLevelFormat(map)?{format:'qisi-map',version:2,minEditor:LEVEL_EDITOR,map}:map;
}
function validateMap(raw){
 raw=unwrapMap(raw);
 assertSupportedExtensions(raw);
 if(!raw||typeof raw!=='object'||!idOK(raw.id)||!idOK(raw.rootId)||!raw.nodes||typeof raw.nodes!=='object'||Array.isArray(raw.nodes))throw Error('导图结构不正确。');
 if(raw.format==='qisi-map'||raw.minEditor!==undefined)unsupportedExtension('导图含未识别的格式标记。');
 const appearance=raw.appearance===undefined?undefined:V.normalizeAppearance(raw.appearance);
 const entries=Object.entries(raw.nodes);if(!entries.length||entries.length>LIMITS.nodes)throw Error('单张导图需包含 1–'+LIMITS.nodes+' 个节点。');
 const m={id:raw.id,title:'',rootId:raw.rootId,nodes:{},relations:[],layout:['both','right','left'].includes(raw.layout)?raw.layout:'both',view:{x:0,y:0,k:1},updatedAt:typeof raw.updatedAt==='string'?raw.updatedAt:new Date().toISOString(),...(appearance?{appearance}:{})};
 if(raw.levelStyles!==undefined){
  try{m.levelStyles=V.validateLevelStyles(raw.levelStyles);}
  catch{unsupportedExtension('层级规则无效或版本过新，不能安全保存。');}
 }
 for(const [id,n]of entries){
  if(!idOK(id)||!n||n.id!==id||typeof n.title!=='string'||n.title.length>LIMITS.title||!Array.isArray(n.children)||!n.children.every(idOK))throw Error('节点标识、标题或子节点不合法。');
  if(n.note!=null&&(typeof n.note!=='string'||n.note.length>LIMITS.note))throw Error('备注过长或格式不正确。');
  if(new Set(n.children).size!==n.children.length)throw Error('同一子节点被重复引用。');
  m.nodes[id]={id,title:n.title,note:n.note||'',children:[...n.children],collapsed:!!n.collapsed};
  if(/^#[0-9a-f]{6}$/i.test(n.color||''))m.nodes[id].color=n.color;
  if(['left','right'].includes(n.side))m.nodes[id].side=n.side;
  if(n.mark!==undefined&&!['','todo','done','star'].includes(n.mark))throw Error('不支持的节点标记。');
  if(n.mark)m.nodes[id].mark=n.mark;
  if(Number.isFinite(n.fontSize)&&n.fontSize>=10&&n.fontSize<=48)m.nodes[id].fontSize=n.fontSize;
  V.validateNodeExtras(n,m.nodes[id]);Q.extras(n,m.nodes[id]);I.extras(n,m.nodes[id]);
  preserveExtensions(n,m.nodes[id],'node');
 }
 if(!Object.hasOwn(m.nodes,m.rootId))throw Error('缺少中心主题。');
 const roots=raw.roots===undefined?[m.rootId]:raw.roots;if(!Array.isArray(roots)||!roots.length||roots.length>LIMITS.nodes||!roots.every(idOK)||new Set(roots).size!==roots.length||!roots.includes(m.rootId))throw Error('独立主题列表无效。');m.roots=[...roots];m.rootPositions={};
 if(raw.rootPositions!==undefined&&(!raw.rootPositions||typeof raw.rootPositions!=='object'||Array.isArray(raw.rootPositions)))throw Error('主题位置格式无效。');
 for(const [id,p]of Object.entries(raw.rootPositions||{}))if(!roots.includes(id)||!validPoint(p))throw Error('主题位置不合法。');
 for(const [i,id]of roots.entries())m.rootPositions[id]=raw.rootPositions?.[id]?{x:raw.rootPositions[id].x,y:raw.rootPositions[id].y}:{x:i*600,y:0};
 const seen=new Set(),active=new Set();
 function walk(id,d){if(d>LIMITS.depth)throw Error('层级超过 '+LIMITS.depth+' 层。');if(active.has(id))throw Error('存在循环引用。');if(seen.has(id))throw Error('一个节点只能属于一个父节点。');if(!Object.hasOwn(m.nodes,id))throw Error('引用了不存在的节点。');seen.add(id);active.add(id);m.nodes[id].children.forEach(x=>walk(x,d+1));active.delete(id);}
 for(const id of roots){walk(id,0);m.nodes[id].collapsed=false;}if(seen.size!==entries.length)throw Error('存在未登记的游离节点。');m.title=label(m.nodes[m.rootId],'未命名导图');
 if(raw.relations!==undefined&&!Array.isArray(raw.relations))throw Error('关系线必须是数组。');
 const relIds=new Set();for(const r of(raw.relations||[])){const label=r?.label??'';if(m.relations.length>=500)throw Error('关系线数量过多。');if(!r||!idOK(r.id)||relIds.has(r.id)||!Object.hasOwn(m.nodes,r.from)||!Object.hasOwn(m.nodes,r.to)||r.from===r.to||typeof label!=='string'||label.length>200)throw Error('关系线格式不正确。');relIds.add(r.id);m.relations.push({id:r.id,from:r.from,to:r.to,label,...R.extras(r)});}
 preserveExtensions(raw,m,'map');
 const v=raw.view;if(v&&[v.x,v.y,v.k].every(Number.isFinite)&&Math.abs(v.x)<1e7&&Math.abs(v.y)<1e7)m.view={x:v.x,y:v.y,k:Math.max(.08,Math.min(3,v.k))};return m;
}
function validateTemplate(t){
 if(!t||!idOK(t.id)||['blank','study','project','compare','ecosystem'].includes(t.id)||typeof t.name!=='string'||!t.name.trim()||t.name.length>80)throw Error('模板名称或标识无效；内置模板 ID 不能用作自定义模板。');
 if(t.description!==undefined&&(typeof t.description!=='string'||t.description.length>300))throw Error('模板描述最多 300 字。');
 return {id:t.id,name:t.name.trim(),description:t.description||'',createdAt:typeof t.createdAt==='string'?t.createdAt:'',map:validateMap(t.map)};
}
function validateLibrary(raw){
 raw=Q.unpack(raw);Q.budget(raw||{});
 if(raw?.maps?.some?.(m=>m?.format==='qisi-map'))unsupportedExtension('整库内部不能使用单图文件封装。');
 if(!raw||raw.format!=='zhijian'||raw.version!==1||!Array.isArray(raw.maps)||!raw.maps.length||raw.maps.length>LIMITS.maps)throw Error('不是受支持的枝间备份（v1）。');
 const maps=raw.maps.map(validateMap);if(new Set(maps.map(m=>m.id)).size!==maps.length)throw Error('导图 ID 重复。');if(maps.reduce((s,m)=>s+Object.keys(m.nodes).length,0)>LIMITS.totalNodes)throw Error('资料库节点总数超过限制。');
 const docs=(Array.isArray(raw.docs)?raw.docs:[]).slice(0,100).map(d=>({id:idOK(d.id)?d.id:uid('doc'),title:String(d.title||'参考资料').slice(0,320),note:String(d.note||'').slice(0,LIMITS.note)}));
 const snapshots=[];for(const s of (Array.isArray(raw.snapshots)?raw.snapshots:[]).slice(-8)){try{snapshots.push({id:idOK(s.id)?s.id:uid('snap'),time:String(s.time||''),reason:String(s.reason||''),map:validateMap(s.map)});}catch(e){if(e?.code==='QISI_UNSUPPORTED_EXTENSION'||needsLevelFormat(s?.map))throw e;}}
 if(raw.templates!==undefined&&(!Array.isArray(raw.templates)||raw.templates.length>30))throw Error('自定义模板最多 30 个。');
 const templates=(raw.templates||[]).map(validateTemplate);
 if(new Set(templates.map(t=>t.id)).size!==templates.length)throw Error('模板 ID 重复。');
 if(templates.reduce((s,t)=>s+Object.keys(t.map.nodes).length,0)>10000)throw Error('模板总节点数超过 10000。');
 if(raw.minEditor!==undefined){const v=String(raw.minEditor).match(/^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/);if(!v)throw Error('最低编辑器版本格式无效。');const parts=v.slice(1).map(Number),supported=[0,18,0],at=parts.findIndex((n,i)=>n!==supported[i]);if(at>=0&&parts[at]>supported[at])throw Error('需要更新版本的枝间编辑器。');}
 return {format:'zhijian',version:1,minEditor:requiredEditor({maps,templates,snapshots}),libraryId:idOK(raw.libraryId)?raw.libraryId:uid('lib'),activeId:maps.some(m=>m.id===raw.activeId)?raw.activeId:maps[0].id,maps,docs,snapshots,templates,revision:String(raw.revision||''),writer:String(raw.writer||''),updatedAt:String(raw.updatedAt||'')};
}
function requiredEditor(lib){if(Q.mapList(lib).some(needsLevelFormat))return LEVEL_EDITOR;let need10=false,need11=false,need14=false,need16=false,need17=false;const shapes=['ellipse','diamond','hexagon'];for(const m of Q.mapList(lib)){if(shapes.includes(m.appearance?.nodeShape)||['longdash','dashdot'].includes(m.appearance?.lineDash))need17=true;if(m.appearance?.layoutMode!==undefined||m.appearance?.pathMode!==undefined||(m.appearance?.fontFamily!==undefined&&m.appearance.fontFamily!=='auto'))need16=true;for(const r of m.relations||[]){const s=r.style||{};if(['longdash','dashdot'].includes(s.dash)||['triangle','diamond'].includes(s.startArrow)||['triangle','diamond'].includes(s.endArrow))need17=true;if(s.labelItalic||s.labelUnderline||!['system','auto','sans','serif','mono',undefined].includes(s.labelFontFamily))need16=true;if(s.labelColor||(!['system','auto',undefined].includes(s.labelFontFamily))||(s.labelFontWeight!==undefined&&s.labelFontWeight!==400))need14=true;}for(const n of Object.values(m.nodes||{})){if(shapes.includes(n.shape))need17=true;if(n.fontItalic||n.fontUnderline||n.summaryOf||n.summaryOffset||n.table?.theme!==undefined||!['auto','sans','serif','system','mono',undefined].includes(n.fontFamily))need16=true;if(n.nodeWidth!==undefined)need11=true;if(!n.title.trim()||n.inlineImages?.length)need10=true;if(n.textRuns?.length)need16=true;}}return need17?'0.17.0':need16?'0.16.0':need14?'0.14.0':need11?'0.11.0':need10?'0.10.0':'0.8.0';}
function serializeLibrary(lib,space=0){const packed=Q.pack({...lib,minEditor:requiredEditor(lib)}),text=JSON.stringify(packed,null,space);if(new TextEncoder().encode(text).byteLength>LIMITS.file)throw Error('备份超过 24 MB，请拆分资料库。');return text;}
function addNode(m,parent,title='新节点',index){if(Object.keys(m.nodes).length>=LIMITS.nodes)throw Error('节点数量已达上限。');if(!m.nodes[parent])throw Error('父节点不存在。');if(depthOf(m,parent)>=LIMITS.depth)throw Error('层级已达上限。');const n=node(title);m.nodes[n.id]=n;const p=m.nodes[parent];p.collapsed=false;p.children.splice(index==null?p.children.length:index,0,n.id);return n.id;}
function removeNode(m,id){if(!m.nodes[id])throw Error('节点不存在。');const p=parentOf(m,id);ensureRoots(m);if(!p&&m.roots.length===1)throw Error('不能删除最后一个主题。');const all=new Set(descendants(m,id));if(p)p.children=p.children.filter(k=>k!==id);else{m.roots=m.roots.filter(k=>k!==id);delete m.rootPositions[id];if(m.rootId===id)m.rootId=m.roots[0];}for(const k of all)delete m.nodes[k];m.relations=m.relations.filter(r=>!all.has(r.from)&&!all.has(r.to));m.title=label(m.nodes[m.rootId],'未命名导图');return p?.id||m.rootId;}
function moveNode(m,id,parent,index){
 if(!m.nodes[id]||!m.nodes[parent])throw Error('节点不存在。');if(descendants(m,id).includes(parent))throw Error('不能移动到自己或自己的子节点中。');
 const height=Math.max(...descendants(m,id).map(x=>depthOf(m,x)-depthOf(m,id)));if(depthOf(m,parent)+1+height>LIMITS.depth)throw Error('移动后层级过深。');
 ensureRoots(m);const old=parentOf(m,id),oldIndex=old?.children.indexOf(id)??-1;let target=index==null?m.nodes[parent].children.length:index;if(old?.id===parent&&oldIndex<target)target--;if(old)old.children.splice(oldIndex,1);else{m.roots=m.roots.filter(k=>k!==id);delete m.rootPositions[id];if(id===m.rootId)m.rootId=rootOf(m,parent)||m.roots[0];}const p=m.nodes[parent];p.children.splice(Math.max(0,Math.min(target,p.children.length)),0,id);p.collapsed=false;if(!isRoot(m,parent))delete m.nodes[id].side;m.title=label(m.nodes[m.rootId],'未命名导图');return id;
}
function applyMoveIntent(m,id,intent){
 if(intent?.invalid)throw Error('无效移动预览。');if(intent?.kind==='root-position'){setRootPoint(m,id,intent.point);return id;}if(intent?.kind==='detach'){detachRoot(m,id,intent.point);return id;}
 if(!intent||intent.invalid||!m.nodes[intent.target])throw Error('没有有效的插入位置。');
 if(!['child','before','after'].includes(intent.kind))throw Error('未知的插入方式。');
 let parent,index;
 if(intent.kind==='child')parent=intent.target;
 else{const p=parentOf(m,intent.target);if(!p)throw Error('中心主题没有同级节点。');parent=p.id;index=p.children.indexOf(intent.target)+(intent.kind==='after'?1:0);}
 moveNode(m,id,parent,index);
 if(isRoot(m,parent)&&['left','right'].includes(intent.side))m.nodes[id].side=intent.side;
 return id;
}
function previewMove(m,id,intent,options={}){
 const copy=clone(m);applyMoveIntent(copy,id,intent);const valid=validateMap(copy),proposed=layout(valid,options);
 return {map:valid,layout:proposed,moved:proposed.byId[id],parentId:parentOf(valid,id)?.id||null};
}
function copySubtree(m,id){const ids=new Set(descendants(m,id));return {rootId:id,nodes:Object.fromEntries([...ids].map(k=>[k,clone(m.nodes[k])])),relations:m.relations.filter(r=>ids.has(r.from)&&ids.has(r.to)).map(clone)};}
function pasteSubtree(m,clip,parent,index){
 const sub=validateMap({id:'clipboard',...clone(clip)});const ids=Object.keys(sub.nodes);if(ids.length+Object.keys(m.nodes).length>LIMITS.nodes)throw Error('粘贴后节点过多。');const maxDepth=Math.max(...ids.map(x=>depthOf(sub,x)));if(depthOf(m,parent)+1+maxDepth>LIMITS.depth)throw Error('粘贴后层级过深。');
 const names=Object.fromEntries(ids.map(x=>[x,uid()]));for(const id of ids){const n=clone(sub.nodes[id]);n.id=names[id];n.children=n.children.map(x=>names[x]);delete n.side;m.nodes[n.id]=n;}
 const root=names[sub.rootId],p=m.nodes[parent];p.children.splice(index==null?p.children.length:index,0,root);p.collapsed=false;for(const r of sub.relations)m.relations.push({...r,id:uid('rel'),from:names[r.from],to:names[r.to]});return root;
}
function exportMarkdown(m){
 const lines=[];function visit(id,d){const n=m.nodes[id],clean=label(n,'').replace(/\r?\n/g,' ').replace(/([\\`*_\[\]])/g,'\\$1');lines.push(d<6?'#'.repeat(d+1)+' '+clean:'  '.repeat(d-6)+'- '+clean,'');if(n.note){lines.push(...n.note.split('\n').map(x=>'> '+x),'');}if(n.table)lines.push(...n.table.markdown.split('\n').map(s=>'> '+s),'');if(n.images?.length||n.inlineImages?.length)lines.push('> 节点含 '+((n.images?.length||0)+(n.inlineImages?.length||0))+' 张内嵌图片；请使用 JSON 或便携 HTML 保留图像。','');n.children.forEach(k=>visit(k,d+1));}if(rootIds(m).length>1)lines.push('<!-- zhijian-forest -->','');for(const id of rootIds(m))visit(id,0);return lines.join('\n').trim()+'\n';
}
const unMD=s=>s.replace(/\\([\\`*_\[\]])/g,'$1').replace(/\[([^\]]+)\]\((https?:[^\s)]+)\)/g,'$1');
function importMarkdown(text,filename='导入的导图'){
 if(text.length>LIMITS.file)throw Error('文件过大。');const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/);let inFence=false;let scanFence=false,h1=0;for(const l of lines){if(/^\s*(```|~~~)/.test(l)){scanFence=!scanFence;continue;}if(!scanFence&&/^#\s+/.test(l))h1++;}const forest=/<!-- zhijian-forest -->/.test(text),m=newMap(filename.replace(/\.[^.]+$/,''));const stack=[{level:0,id:m.rootId}];let current=m.rootId,usedRoot=false,notes=[],lastHeadingLevel=1;
 function flush(){if(notes.length)m.nodes[current].note+=(m.nodes[current].note?'\n':'')+notes.join('\n').trim();notes=[];}
 for(const line of lines){
 if(line.trim()==='<!-- zhijian-forest -->')continue;
  if(/^\s*(```|~~~)/.test(line)){inFence=!inFence;notes.push(line);continue;}
  if(inFence){notes.push(line);continue;}
  if(/^> ?/.test(line)){notes.push(line.replace(/^> ?/,''));continue;}
  const h=line.match(/^(#{1,6})\s+(.+?)(?:\s+#+\s*)?$/),b=line.match(/^(\s*)[-*+]\s+(.+)$/);let level,title;
  if(h){level=h[1].length;title=unMD(h[2]).trim();lastHeadingLevel=level;if(forest&&level===1){flush();if(!usedRoot){m.nodes[m.rootId].title=title;m.title=title;current=m.rootId;usedRoot=true;}else current=addRoot(m,title,{x:0,y:rootIds(m).length*600});stack.splice(0,stack.length,{level:1,id:current});continue;}if(level===1&&h1===1&&!usedRoot){flush();m.nodes[m.rootId].title=title;m.title=title;current=m.rootId;usedRoot=true;continue;}if(h1!==1){level++;lastHeadingLevel=level;}}
  else if(b){level=lastHeadingLevel+1+Math.floor(b[1].replace(/\t/g,'  ').length/2);title=unMD(b[2]).trim();}
  else {notes.push(line);continue;}
  flush();while(stack.length>1&&stack[stack.length-1].level>=level)stack.pop();const p=stack[stack.length-1].id;const id=addNode(m,p,title);stack.push({level,id});current=id;
 }
 flush();for(const n of Object.values(m.nodes))n.collapsed=depthOf(m,n.id)>=2&&!!n.children.length;return validateMap(m);
}
function exportOPML(m){function line(id){const n=m.nodes[id];return '<outline text="'+esc(label(n,''))+'" _note="'+esc([n.note,n.table?.markdown||'',(n.images?.length||n.inlineImages?.length)?'节点图片请使用 JSON 或便携 HTML 备份保留。':''].filter(Boolean).join('\n\n')).replace(/\n/g,'&#10;')+'">'+n.children.map(line).join('')+'</outline>';}return '<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0"><head><title>'+esc(m.title)+'</title></head><body>'+rootIds(m).map(line).join('')+'</body></opml>';}
function wrap(text,maxWidth,measure){const out=[];for(const para of String(text).split('\n')){let row='';for(const word of para.match(/[\u0000-\u007f]+|[^\u0000-\u007f]/g)||['']){for(const ch of word){if(row&&measure(row+ch)>maxWidth){const sp=row.lastIndexOf(' ');if(sp>row.length*.45&&/^[\x00-\x7F]$/.test(ch)){out.push(row.slice(0,sp));row=row.slice(sp+1)+ch;}else{out.push(row);row=ch;}}else row+=ch;}}out.push(row.trimEnd());}return out.length?out:[''];}
function layoutTree(m,{focusId=null,measure=(s,size)=>[...s].reduce((w,c)=>w+(/[\x00-\x7F]/.test(c)?size*.55:size),0),expandAll=false}={}){
 const appearance=V.normalizeAppearance(m.appearance),vg=appearance.verticalGap,hg=appearance.horizontalGap,rootId=focusId&&m.nodes[focusId]?focusId:m.rootId,boxes={},placed=[],edges=[],colors=['#6489b9','#648f81','#a59065','#9885a3','#7098a4'];
 function box(id,d){if(boxes[id])return boxes[id];const raw=m.nodes[id],visual=V.style(m,raw,d),n=m.levelStyles?{...raw,fontItalic:visual.italic,fontUnderline:visual.underline}:raw,size=visual.size,max=Math.max(d===0?250:d===1?182:d===2?256:248,size*7+30),min=d===0?188:d===1?134:d===2?180:100;
 const mediaWidth=Math.max(0,...(n.images||[]).map(i=>Math.min(i.width,600*i.naturalWidth/i.naturalHeight)+28),...(n.inlineImages||[]).map(i=>Math.min(i.width,600*i.naturalWidth/i.naturalHeight)+30),n.table?Math.max(n.table.width,Q.parseTable(n.table.markdown).head.length*62)+28:0),contentMax=Math.max(n.nodeWidth||max,mediaWidth);
 const lines=wrap(n.title,(n.nodeWidth||contentMax)-30,s=>measure(s,size,d,visual.stack,visual.weight));const inlineTitle=n.inlineImages?.length?I.layout(n,{maxWidth:contentMax-30,minWidth:n.nodeWidth||min,minHeight:d===0?70:d===1?42:40,size,measure:s=>measure(s,size,d,visual.stack,visual.weight)}):null;const titleWidth=inlineTitle?.w||(n.nodeWidth||Math.min(contentMax,Math.max(min,...lines.map(s=>measure(s,size,d,visual.stack,visual.weight)+30)))),titleHeight=inlineTitle?.h||Math.max(d===0?70:d===1?42:40,lines.length*(size+6)+Math.max(18,Math.ceil(size*.75)));const content=(n.images?.length||n.table)?Q.layout(n,{titleWidth,titleHeight,measure:(text,s,weight)=>measure(text,s,d,V.FONTS.sans,weight)}):null,w=content?.w||titleWidth,h=content?.h||titleHeight;const children=(!expandAll&&n.collapsed&&id!==rootId)?[]:n.children;const sizes=children.map(k=>box(k,d+1).span);const gap=d===0?vg+16:vg;const span=Math.max(h,sizes.reduce((a,b)=>a+b,0)+Math.max(0,sizes.length-1)*gap);return boxes[id]={id,w,h,size,lines,span,children,d,gap,shape:visual.shape,...(inlineTitle?{inlineTitle}:{}),...(content?{content}: {})};}
 const rb=box(rootId,0);rb.x=-rb.w/2;rb.y=-rb.h/2;rb.side='right';rb.color=m.nodes[rootId].color||'#6489b9';placed.push(rb);
 function position(id,parent,side,cy,color){const b=box(id,parent.d+1);b.side=side;b.color=m.nodes[id].color||color;b.x=side==='right'?parent.x+parent.w+hg:parent.x-hg-b.w;b.y=cy-b.h/2;placed.push(b);edges.push({from:parent.id,to:id});let top=cy-(b.children.reduce((s,k)=>s+boxes[k].span,0)+Math.max(0,b.children.length-1)*b.gap)/2;for(const child of b.children){const cb=boxes[child];position(child,b,side,top+cb.span/2,b.color);top+=cb.span+b.gap;}}
 const sides={left:[],right:[]};let balance={left:0,right:0};rb.children.forEach((id,i)=>{let side=m.layout==='both'?(m.nodes[id].side||(balance.left<=balance.right?'left':'right')):m.layout;sides[side].push({id,color:m.nodes[id].color||colors[i%colors.length]});balance[side]+=boxes[id].span+vg+16;});
 for(const side of ['left','right']){const group=sides[side];let top=-(group.reduce((s,r)=>s+boxes[r.id].span,0)+Math.max(0,group.length-1)*(vg+16))/2;for(const r of group){position(r.id,rb,side,top+boxes[r.id].span/2,r.color);top+=boxes[r.id].span+vg+16;}}
 const bounds={x:Math.min(...placed.map(b=>b.x))-30,y:Math.min(...placed.map(b=>b.y))-30};bounds.w=Math.max(...placed.map(b=>b.x+b.w))+30-bounds.x;bounds.h=Math.max(...placed.map(b=>b.y+b.h))+30-bounds.y;
 return {rootId,nodes:placed,byId:Object.fromEntries(placed.map(x=>[x.id,x])),edges,bounds};
}
function layout(m,options={}){if(options.focusId&&m.nodes[options.focusId])return layoutTree(m,options);const nodes=[],edges=[];for(const id of rootIds(m)){const part=layoutTree(m,{...options,focusId:id}),point=rootPoint(m,id);for(const b of part.nodes){b.x+=point.x;b.y+=point.y;b.treeRootId=id;nodes.push(b);}edges.push(...part.edges);}const bounds={x:Math.min(...nodes.map(b=>b.x))-30,y:Math.min(...nodes.map(b=>b.y))-30};bounds.w=Math.max(...nodes.map(b=>b.x+b.w))+30-bounds.x;bounds.h=Math.max(...nodes.map(b=>b.y+b.h))+30-bounds.y;return {rootId:m.rootId,rootIds:rootIds(m),nodes,byId:Object.fromEntries(nodes.map(b=>[b.id,b])),edges,bounds};}
function edgePath(a,b,appearance){return V.edgePath(a,b,appearance);}
function safeUrl(url){try{const u=new URL(url);return ['https:','http:','mailto:'].includes(u.protocol)?u.href:null;}catch{return null;}}
function inlineMD(s){return Q.escaped(s,inlineRaw,esc);}
function inlineRaw(s){let t=esc(s).replace(/&lt;br\s*\/?&gt;/gi,'<br>');t=t.replace(/`([^`]+)`/g,'<code>$1</code>').replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>');t=t.replace(/\[([^\]]+)\]\(([^\s)]+)\)/g,(_,label,raw)=>{const decoded=raw.replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;/g,"'");const url=safeUrl(decoded);return url?'<a href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">'+label+'</a>':label;});return t;}
function renderMarkdown(text){let out='',list=false,fence=false,code=[];const lines=String(text||'').replace(/\r/g,'').split('\n');function close(){if(list){out+='</ul>';list=false;}}for(let i=0;i<lines.length;i++){const l=lines[i];if(/^\s*(```|~~~)/.test(l)){close();if(fence){out+='<pre><code>'+esc(code.join('\n'))+'</code></pre>';code=[];}fence=!fence;continue;}if(fence){code.push(l);continue;}let table;try{table=Q.readTable(lines,i);}catch{}if(table){close();out+=Q.htmlTable(table,inlineMD);i=table.end-1;continue;}const h=l.match(/^(#{1,6})\s+(.*)/),b=l.match(/^\s*[-*+]\s+(.*)/);if(h){close();const n=Math.min(4,h[1].length+1);out+='<h'+n+'>'+inlineMD(h[2])+'</h'+n+'>';}else if(b){if(!list){out+='<ul>';list=true;}out+='<li>'+inlineMD(b[1])+'</li>';}else{close();if(l.trim())out+='<p>'+inlineMD(l.replace(/^>\s?/,''))+'</p>';}}close();if(code.length)out+='<pre><code>'+esc(code.join('\n'))+'</code></pre>';return out||'<p class="empty-text">暂无备注</p>';}
const api={label,assignTitle:I.plainTitle,requiredEditor,extensionKeys,needsLevelFormat,unwrapMap,fileMap,LEVEL_EDITOR,LIMITS,serializeLibrary,searchText:Q.searchText,inlineMD,uid,clone,esc,node,newMap,rootIds,isRoot,rootOf,rootPoint,addRoot,detachRoot,setRootPoint,parentOf,descendants,depthOf,validateMap,validateTemplate,validateLibrary,addNode,removeNode,moveNode,applyMoveIntent,previewMove,copySubtree,pasteSubtree,exportMarkdown,importMarkdown,exportOPML,wrap,layout,edgePath,safeUrl,renderMarkdown};
if(typeof module!=='undefined'&&module.exports)module.exports=api;global.ZCore=api;
})(typeof globalThis!=='undefined'?globalThis:this);
