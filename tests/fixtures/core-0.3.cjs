/* Pure document operations. No browser APIs or network access required. */
(function(global){
'use strict';
const LIMITS={nodes:2000,maps:40,totalNodes:10000,depth:40,title:320,note:100000,file:6000000};
const uid=(p='n')=>p+'-'+(global.crypto?.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2));
const clone=x=>JSON.parse(JSON.stringify(x));
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const idOK=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x)&&!['__proto__','prototype','constructor'].includes(x);
function node(title='新节点'){const id=uid();return {id,title,note:'',children:[],collapsed:false};}
function newMap(title='未命名导图'){const root=node(title);return {id:uid('map'),title,rootId:root.id,nodes:{[root.id]:root},relations:[],layout:'both',view:{x:0,y:0,k:1},updatedAt:new Date().toISOString()};}
function parentOf(m,id){for(const n of Object.values(m.nodes))if(n.children.includes(id))return n;return null;}
function descendants(m,id){const r=[];function visit(k){r.push(k);m.nodes[k].children.forEach(visit);}visit(id);return r;}
function depthOf(m,id){let d=0,p=parentOf(m,id);while(p){d++;p=parentOf(m,p.id);}return d;}
function validateMap(raw){
 if(!raw||typeof raw!=='object'||!idOK(raw.id)||!idOK(raw.rootId)||!raw.nodes||typeof raw.nodes!=='object'||Array.isArray(raw.nodes))throw Error('导图结构不正确。');
 const entries=Object.entries(raw.nodes);if(!entries.length||entries.length>LIMITS.nodes)throw Error('单张导图需包含 1–'+LIMITS.nodes+' 个节点。');
 const m={id:raw.id,title:'',rootId:raw.rootId,nodes:{},relations:[],layout:['both','right','left'].includes(raw.layout)?raw.layout:'both',view:{x:0,y:0,k:1},updatedAt:typeof raw.updatedAt==='string'?raw.updatedAt:new Date().toISOString()};
 for(const [id,n]of entries){
  if(!idOK(id)||!n||n.id!==id||typeof n.title!=='string'||!n.title.trim()||n.title.length>LIMITS.title||!Array.isArray(n.children)||!n.children.every(idOK))throw Error('节点标识、标题或子节点不合法。');
  if(n.note!=null&&(typeof n.note!=='string'||n.note.length>LIMITS.note))throw Error('备注过长或格式不正确。');
  if(new Set(n.children).size!==n.children.length)throw Error('同一子节点被重复引用。');
  m.nodes[id]={id,title:n.title,note:n.note||'',children:[...n.children],collapsed:!!n.collapsed};
  if(/^#[0-9a-f]{6}$/i.test(n.color||''))m.nodes[id].color=n.color;
  if(['left','right'].includes(n.side))m.nodes[id].side=n.side;
  if(n.mark!==undefined&&!['','todo','done','star'].includes(n.mark))throw Error('不支持的节点标记。');
  if(n.mark)m.nodes[id].mark=n.mark;
  if(Number.isFinite(n.fontSize)&&n.fontSize>=12&&n.fontSize<=28)m.nodes[id].fontSize=n.fontSize;
 }
 if(!Object.hasOwn(m.nodes,m.rootId))throw Error('缺少中心主题。');
 const seen=new Set(),active=new Set();
 function walk(id,d){if(d>LIMITS.depth)throw Error('层级超过 '+LIMITS.depth+' 层。');if(active.has(id))throw Error('存在循环引用。');if(seen.has(id))throw Error('一个节点只能属于一个父节点。');if(!Object.hasOwn(m.nodes,id))throw Error('引用了不存在的节点。');seen.add(id);active.add(id);m.nodes[id].children.forEach(x=>walk(x,d+1));active.delete(id);}
 walk(m.rootId,0);if(seen.size!==entries.length)throw Error('存在游离节点。');m.nodes[m.rootId].collapsed=false;m.title=m.nodes[m.rootId].title;
 const relIds=new Set();for(const r of(raw.relations||[])){if(m.relations.length>=500)throw Error('关系线数量过多。');if(!r||!idOK(r.id)||relIds.has(r.id)||!Object.hasOwn(m.nodes,r.from)||!Object.hasOwn(m.nodes,r.to)||r.from===r.to||typeof r.label!=='string'||r.label.length>200)throw Error('关系线格式不正确。');relIds.add(r.id);m.relations.push({id:r.id,from:r.from,to:r.to,label:r.label});}
 const v=raw.view;if(v&&[v.x,v.y,v.k].every(Number.isFinite)&&Math.abs(v.x)<1e7&&Math.abs(v.y)<1e7)m.view={x:v.x,y:v.y,k:Math.max(.08,Math.min(3,v.k))};return m;
}
function validateTemplate(t){
 if(!t||!idOK(t.id)||['blank','study','project','compare','ecosystem'].includes(t.id)||typeof t.name!=='string'||!t.name.trim()||t.name.length>80)throw Error('模板名称或标识无效；内置模板 ID 不能用作自定义模板。');
 if(t.description!==undefined&&(typeof t.description!=='string'||t.description.length>300))throw Error('模板描述最多 300 字。');
 return {id:t.id,name:t.name.trim(),description:t.description||'',createdAt:typeof t.createdAt==='string'?t.createdAt:'',map:validateMap(t.map)};
}
function validateLibrary(raw){
 if(!raw||raw.format!=='zhijian'||raw.version!==1||!Array.isArray(raw.maps)||!raw.maps.length||raw.maps.length>LIMITS.maps)throw Error('不是受支持的枝间备份（v1）。');
 const maps=raw.maps.map(validateMap);if(new Set(maps.map(m=>m.id)).size!==maps.length)throw Error('导图 ID 重复。');if(maps.reduce((s,m)=>s+Object.keys(m.nodes).length,0)>LIMITS.totalNodes)throw Error('资料库节点总数超过限制。');
 const docs=(Array.isArray(raw.docs)?raw.docs:[]).slice(0,100).map(d=>({id:idOK(d.id)?d.id:uid('doc'),title:String(d.title||'参考资料').slice(0,320),note:String(d.note||'').slice(0,LIMITS.note)}));
 const snapshots=[];for(const s of (Array.isArray(raw.snapshots)?raw.snapshots:[]).slice(-8)){try{snapshots.push({id:idOK(s.id)?s.id:uid('snap'),time:String(s.time||''),reason:String(s.reason||''),map:validateMap(s.map)});}catch{}}
 if(raw.templates!==undefined&&(!Array.isArray(raw.templates)||raw.templates.length>30))throw Error('自定义模板最多 30 个。');
 const templates=(raw.templates||[]).map(validateTemplate);
 if(new Set(templates.map(t=>t.id)).size!==templates.length)throw Error('模板 ID 重复。');
 if(templates.reduce((s,t)=>s+Object.keys(t.map.nodes).length,0)>10000)throw Error('模板总节点数超过 10000。');
 if(raw.minEditor!==undefined){const v=String(raw.minEditor).match(/^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/);if(!v)throw Error('最低编辑器版本格式无效。');const parts=v.slice(1).map(Number),supported=[0,3,0],at=parts.findIndex((n,i)=>n!==supported[i]);if(at>=0&&parts[at]>supported[at])throw Error('需要更新版本的枝间编辑器。');}
 return {format:'zhijian',version:1,minEditor:'0.3.0',libraryId:idOK(raw.libraryId)?raw.libraryId:uid('lib'),activeId:maps.some(m=>m.id===raw.activeId)?raw.activeId:maps[0].id,maps,docs,snapshots,templates,revision:String(raw.revision||''),writer:String(raw.writer||''),updatedAt:String(raw.updatedAt||'')};
}
function addNode(m,parent,title='新节点',index){if(Object.keys(m.nodes).length>=LIMITS.nodes)throw Error('节点数量已达上限。');if(!m.nodes[parent])throw Error('父节点不存在。');if(depthOf(m,parent)>=LIMITS.depth)throw Error('层级已达上限。');const n=node(title);m.nodes[n.id]=n;const p=m.nodes[parent];p.collapsed=false;p.children.splice(index==null?p.children.length:index,0,n.id);return n.id;}
function removeNode(m,id){if(id===m.rootId)throw Error('不能删除中心主题。');const p=parentOf(m,id);if(!p)throw Error('节点不存在。');const all=new Set(descendants(m,id));p.children=p.children.filter(x=>x!==id);for(const k of all)delete m.nodes[k];m.relations=m.relations.filter(r=>!all.has(r.from)&&!all.has(r.to));return p.id;}
function moveNode(m,id,parent,index){
 if(id===m.rootId)throw Error('中心主题不能移动。');if(!m.nodes[id]||!m.nodes[parent])throw Error('节点不存在。');if(descendants(m,id).includes(parent))throw Error('不能移动到自己或自己的子节点中。');
 const height=Math.max(...descendants(m,id).map(x=>depthOf(m,x)-depthOf(m,id)));if(depthOf(m,parent)+1+height>LIMITS.depth)throw Error('移动后层级过深。');
 const old=parentOf(m,id),oldIndex=old.children.indexOf(id);let target=index==null?m.nodes[parent].children.length:index;if(old.id===parent&&oldIndex<target)target--;old.children.splice(oldIndex,1);const p=m.nodes[parent];p.children.splice(Math.max(0,Math.min(target,p.children.length)),0,id);p.collapsed=false;if(parent!==m.rootId)delete m.nodes[id].side;return id;
}
function copySubtree(m,id){const ids=new Set(descendants(m,id));return {rootId:id,nodes:Object.fromEntries([...ids].map(k=>[k,clone(m.nodes[k])])),relations:m.relations.filter(r=>ids.has(r.from)&&ids.has(r.to)).map(clone)};}
function pasteSubtree(m,clip,parent,index){
 const sub=validateMap({id:'clipboard',...clone(clip)});const ids=Object.keys(sub.nodes);if(ids.length+Object.keys(m.nodes).length>LIMITS.nodes)throw Error('粘贴后节点过多。');const maxDepth=Math.max(...ids.map(x=>depthOf(sub,x)));if(depthOf(m,parent)+1+maxDepth>LIMITS.depth)throw Error('粘贴后层级过深。');
 const names=Object.fromEntries(ids.map(x=>[x,uid()]));for(const id of ids){const n=clone(sub.nodes[id]);n.id=names[id];n.children=n.children.map(x=>names[x]);delete n.side;m.nodes[n.id]=n;}
 const root=names[sub.rootId],p=m.nodes[parent];p.children.splice(index==null?p.children.length:index,0,root);p.collapsed=false;for(const r of sub.relations)m.relations.push({...r,id:uid('rel'),from:names[r.from],to:names[r.to]});return root;
}
function exportMarkdown(m){
 const lines=[];function visit(id,d){const n=m.nodes[id],clean=n.title.replace(/\r?\n/g,' ').replace(/([\\`*_\[\]])/g,'\\$1');lines.push(d<6?'#'.repeat(d+1)+' '+clean:'  '.repeat(d-6)+'- '+clean,'');if(n.note){lines.push(...n.note.split('\n').map(x=>'> '+x),'');}n.children.forEach(k=>visit(k,d+1));}visit(m.rootId,0);return lines.join('\n').trim()+'\n';
}
const unMD=s=>s.replace(/\\([\\`*_\[\]])/g,'$1').replace(/\[([^\]]+)\]\((https?:[^\s)]+)\)/g,'$1');
function importMarkdown(text,filename='导入的导图'){
 if(text.length>LIMITS.file)throw Error('文件过大。');const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/);let inFence=false;let scanFence=false,h1=0;for(const l of lines){if(/^\s*(```|~~~)/.test(l)){scanFence=!scanFence;continue;}if(!scanFence&&/^#\s+/.test(l))h1++;}const m=newMap(filename.replace(/\.[^.]+$/,''));const stack=[{level:0,id:m.rootId}];let current=m.rootId,usedRoot=false,notes=[],lastHeadingLevel=1;
 function flush(){if(notes.length)m.nodes[current].note+=(m.nodes[current].note?'\n':'')+notes.join('\n').trim();notes=[];}
 for(const line of lines){
  if(/^\s*(```|~~~)/.test(line)){inFence=!inFence;notes.push(line);continue;}
  if(inFence){notes.push(line);continue;}
  if(/^> ?/.test(line)){notes.push(line.replace(/^> ?/,''));continue;}
  const h=line.match(/^(#{1,6})\s+(.+?)\s*#*$/),b=line.match(/^(\s*)[-*+]\s+(.+)$/);let level,title;
  if(h){level=h[1].length;title=unMD(h[2]).trim();lastHeadingLevel=level;if(level===1&&h1===1&&!usedRoot){flush();m.nodes[m.rootId].title=title;m.title=title;current=m.rootId;usedRoot=true;continue;}if(h1!==1)level++;}
  else if(b){level=(usedRoot?lastHeadingLevel:1)+1+Math.floor(b[1].replace(/\t/g,'  ').length/2);title=unMD(b[2]).trim();}
  else {notes.push(line);continue;}
  flush();while(stack.length>1&&stack[stack.length-1].level>=level)stack.pop();const p=stack[stack.length-1].id;const id=addNode(m,p,title);stack.push({level,id});current=id;
 }
 flush();for(const n of Object.values(m.nodes))n.collapsed=depthOf(m,n.id)>=2&&!!n.children.length;return validateMap(m);
}
function exportOPML(m){function line(id){const n=m.nodes[id];return '<outline text="'+esc(n.title)+'" _note="'+esc(n.note).replace(/\n/g,'&#10;')+'">'+n.children.map(line).join('')+'</outline>';}return '<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0"><head><title>'+esc(m.title)+'</title></head><body>'+line(m.rootId)+'</body></opml>';}
function wrap(text,maxWidth,measure){const out=[];for(const para of String(text).split('\n')){let row='';for(const word of para.match(/[\u0000-\u007f]+|[^\u0000-\u007f]/g)||['']){for(const ch of word){if(row&&measure(row+ch)>maxWidth){const sp=row.lastIndexOf(' ');if(sp>row.length*.45&&/^[\x00-\x7F]$/.test(ch)){out.push(row.slice(0,sp));row=row.slice(sp+1)+ch;}else{out.push(row);row=ch;}}else row+=ch;}}out.push(row.trimEnd());}return out.length?out:[''];}
function layout(m,{focusId=null,measure=(s,size)=>[...s].reduce((w,c)=>w+(/[\x00-\x7F]/.test(c)?size*.55:size),0),expandAll=false}={}){
 const rootId=focusId&&m.nodes[focusId]?focusId:m.rootId,boxes={},placed=[],edges=[],colors=['#6489b9','#648f81','#a59065','#9885a3','#7098a4'];
 function box(id,d){if(boxes[id])return boxes[id];const n=m.nodes[id],size=n.fontSize||(d===0?22:d===1?16:d===2?15:14),max=d===0?250:d===1?182:d===2?256:248,min=d===0?188:d===1?134:d===2?180:100;
 const lines=wrap(n.title,max-30,s=>measure(s,size,d));const w=Math.min(max,Math.max(min,...lines.map(s=>measure(s,size,d)+30))),h=Math.max(d===0?70:d===1?42:40,lines.length*(size+6)+18);const children=(!expandAll&&n.collapsed&&id!==rootId)?[]:n.children;const sizes=children.map(k=>box(k,d+1).span);const gap=d===0?34:18;const span=Math.max(h,sizes.reduce((a,b)=>a+b,0)+Math.max(0,sizes.length-1)*gap);return boxes[id]={id,w,h,size,lines,span,children,d,gap};}
 const rb=box(rootId,0);rb.x=-rb.w/2;rb.y=-rb.h/2;rb.side='right';rb.color='#6489b9';placed.push(rb);
 function position(id,parent,side,cy,color){const b=box(id,parent.d+1);b.side=side;b.color=m.nodes[id].color||color;b.x=side==='right'?parent.x+parent.w+48:parent.x-48-b.w;b.y=cy-b.h/2;placed.push(b);edges.push({from:parent.id,to:id});let top=cy-(b.children.reduce((s,k)=>s+boxes[k].span,0)+Math.max(0,b.children.length-1)*b.gap)/2;for(const child of b.children){const cb=boxes[child];position(child,b,side,top+cb.span/2,b.color);top+=cb.span+b.gap;}}
 const sides={left:[],right:[]};let balance={left:0,right:0};rb.children.forEach((id,i)=>{let side=m.layout==='both'?(m.nodes[id].side||(balance.left<=balance.right?'left':'right')):m.layout;sides[side].push({id,color:m.nodes[id].color||colors[i%colors.length]});balance[side]+=boxes[id].span+34;});
 for(const side of ['left','right']){const group=sides[side];let top=-(group.reduce((s,r)=>s+boxes[r.id].span,0)+Math.max(0,group.length-1)*34)/2;for(const r of group){position(r.id,rb,side,top+boxes[r.id].span/2,r.color);top+=boxes[r.id].span+34;}}
 const bounds={x:Math.min(...placed.map(b=>b.x))-30,y:Math.min(...placed.map(b=>b.y))-30};bounds.w=Math.max(...placed.map(b=>b.x+b.w))+30-bounds.x;bounds.h=Math.max(...placed.map(b=>b.y+b.h))+30-bounds.y;
 return {rootId,nodes:placed,byId:Object.fromEntries(placed.map(x=>[x.id,x])),edges,bounds};
}
function edgePath(a,b){const right=b.side!=='left',x1=right?a.x+a.w:a.x,y1=a.y+a.h/2,x2=right?b.x:b.x+b.w,y2=b.y+b.h/2;const mid=(x1+x2)/2;return `M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`;}
function safeUrl(url){try{const u=new URL(url);return ['https:','http:','mailto:'].includes(u.protocol)?u.href:null;}catch{return null;}}
function inlineMD(s){let t=esc(s);t=t.replace(/`([^`]+)`/g,'<code>$1</code>').replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>');t=t.replace(/\[([^\]]+)\]\(([^\s)]+)\)/g,(_,label,raw)=>{const decoded=raw.replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;/g,"'");const url=safeUrl(decoded);return url?'<a href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">'+label+'</a>':label;});return t;}
function renderMarkdown(text){let out='',list=false,fence=false,code=[];function close(){if(list){out+='</ul>';list=false;}}for(const l of String(text||'').split('\n')){if(/^\s*(```|~~~)/.test(l)){close();if(fence){out+='<pre><code>'+esc(code.join('\n'))+'</code></pre>';code=[];}fence=!fence;continue;}if(fence){code.push(l);continue;}const h=l.match(/^(#{1,6})\s+(.*)/),b=l.match(/^\s*[-*+]\s+(.*)/);if(h){close();const n=Math.min(4,h[1].length+1);out+=`<h${n}>${inlineMD(h[2])}</h${n}>`;}else if(b){if(!list){out+='<ul>';list=true;}out+='<li>'+inlineMD(b[1])+'</li>';}else{close();if(l.trim())out+='<p>'+inlineMD(l.replace(/^>\s?/,''))+'</p>';}}close();if(code.length)out+='<pre><code>'+esc(code.join('\n'))+'</code></pre>';return out||'<p class="empty-text">暂无备注</p>';}
const api={LIMITS,uid,clone,esc,node,newMap,parentOf,descendants,depthOf,validateMap,validateTemplate,validateLibrary,addNode,removeNode,moveNode,copySubtree,pasteSubtree,exportMarkdown,importMarkdown,exportOPML,wrap,layout,edgePath,safeUrl,renderMarkdown};
if(typeof module!=='undefined'&&module.exports)module.exports=api;global.ZCore=api;
})(typeof globalThis!=='undefined'?globalThis:this);
