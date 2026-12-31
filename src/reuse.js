/* Reusable content adapters and templates. Shared by browser and CLI. */
(function(global){
'use strict';
const C=typeof module!=='undefined'&&module.exports?require('./core.js'):global.ZCore;
const Relations=typeof module!=='undefined'&&module.exports?require('./relations-core.js'):global.ZRelations;
const BUILTINS=[
 {id:'blank',name:'空白导图',description:'只保留中心主题，自由展开。',spec:{title:'新的思路'}},
 {id:'study',name:'学习笔记',description:'问题、概念、例子与复习，解释留在备注里。',spec:{title:'学习一个主题',children:[{title:'要解决的问题',children:['核心问题','学习目标']},{title:'概念与关系',children:['关键概念','相互联系']},{title:'例子与证据',children:['代表案例','资料来源']},{title:'我的理解',children:['一句话结论','仍然不明白的地方']},{title:'复习与实践',children:[{title:'完成一次练习',mark:'todo'},{title:'复述核心概念',mark:'todo'}]}]}},
 {id:'project',name:'项目规划',description:'目标、范围、执行与验收，内置可勾选任务。',spec:{title:'项目规划',children:[{title:'目标与成功标准',children:['为谁解决什么','怎样判断完成']},{title:'范围与限制',children:['本次要做','本次不做']},{title:'执行计划',children:[{title:'第一阶段',mark:'todo'},{title:'第二阶段',mark:'todo'}]},{title:'风险与依赖',children:['关键依赖','失败后怎么办']},{title:'验收与记录',children:['验收清单','决定与变更']}]}},
 {id:'compare',name:'方案比较',description:'统一维度看差异，不把信息重复铺满画布。',spec:{title:'方案比较',children:[{title:'目标与约束',children:['真正需要什么','不可妥协的限制']},{title:'方案 A',children:['能力与优势','成本与局限']},{title:'方案 B',children:['能力与优势','成本与局限']},{title:'共同维度',children:['可用性','维护与迁移']},{title:'结论与验证',children:['暂定选择',{title:'需要验证的假设',mark:'todo'}]}]}},
 {id:'ecosystem',name:'生态梳理',description:'按分工看项目，把长资料放进节点备注。',spec:{title:'生态全景',children:[{title:'基础能力',note:'这里只放底层能力；每个项目仅出现一次。',children:['代表项目']},{title:'工具与引擎',children:['代表项目']},{title:'方法与知识',children:['代表项目']},{title:'工作流与组织',children:['代表项目']},{title:'场景与选择',children:['代表场景']}]}},
];
function fromSpec(raw){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('内容规格必须是包含 title 的对象。');
 const m=C.newMap('导图'),refs=new Map(),seen=new WeakSet();let count=0;
 function walk(value,parent,depth){
  if(depth>C.LIMITS.depth||++count>C.LIMITS.nodes)throw Error('内容超过节点或层级限制。');
  const obj=typeof value==='string'?{title:value}:value;
  if(!obj||typeof obj!=='object'||Array.isArray(obj)||seen.has(obj))throw Error('树形内容无效或含循环。');seen.add(obj);
  if(typeof obj.title!=='string'||obj.title.length>C.LIMITS.title)throw Error('每个节点都需要合法的 title。');
  if(obj.textRuns!==undefined&&!global.ZInline?.__qisiRichText)throw Error('此导入工具不支持富文本，无法安全保留内容；请使用支持富文本的栖思页面。');if(!global.ZCore?.__qisiEditorTools&&['fontItalic','fontUnderline','summaryOf','summaryOffset'].some(k=>obj[k]!==undefined))throw Error('此导入工具不支持节点扩展样式，无法安全保留内容；请使用栖思页面。');
  if(obj.children!==undefined&&!Array.isArray(obj.children))throw Error('children 必须是数组。');
  const id=parent?C.addNode(m,parent,obj.title):m.rootId,n=m.nodes[id];n.title=obj.title;
  for(const k of ['note','color','fontSize','side','mark','fontFamily','fontWeight','textColor','fillColor','borderColor','shape','nodeWidth','images','inlineImages','table','fontItalic','fontUnderline','summaryOf','summaryOffset','textRuns'])if(obj[k]!==undefined)n[k]=obj[k];
  if(obj.ref!==undefined){if(typeof obj.ref!=='string'||!obj.ref||refs.has(obj.ref))throw Error('ref 必须是唯一的非空字符串。');refs.set(obj.ref,id);}
  for(const ch of obj.children||[])walk(ch,id,depth+1);
  n.collapsed=depth>=2&&n.children.length>0;return id;
 }
 walk(raw,null,0);if(raw.topics!==undefined){if(!Array.isArray(raw.topics)||raw.topics.length>100)throw Error('topics 必须是至多100个独立主题。');for(const topic of raw.topics){if(topic.topics)throw Error('附加主题不接受嵌套topics。');const t=fromSpec(topic),point={x:topic.x??0,y:topic.y??C.rootIds(m).length*600};const id=C.addRoot(m,t.title,point),copy=C.copySubtree(t,t.rootId),inserted=C.pasteSubtree(m,copy,id);const n=m.nodes[inserted];m.nodes[id]={...n,id};delete m.nodes[inserted];for(const r of m.relations){if(r.from===inserted)r.from=id;if(r.to===inserted)r.to=id;}}}if(raw.layout!==undefined)m.layout=raw.layout;if(raw.appearance!==undefined)m.appearance=raw.appearance;if(raw.levelStyles!==undefined)m.levelStyles=raw.levelStyles;
 if(raw.relations!==undefined&&!Array.isArray(raw.relations))throw Error('relations 必须是数组。');
 for(const r of raw.relations||[]){if(!r||!refs.has(r.from)||!refs.has(r.to))throw Error('关系线 from/to 必须引用存在的 ref。');m.relations.push({id:C.uid('rel'),from:refs.get(r.from),to:refs.get(r.to),label:r.label??'',...Relations.extras(r)});}
 return C.validateMap(m);
}
function library(maps){if(!Array.isArray(maps))maps=[maps];return C.validateLibrary({format:'zhijian',version:1,libraryId:C.uid('lib'),activeId:maps[0]?.id,maps,docs:[],snapshots:[],templates:[]});}
function instantiate(template,title){
 const source=template.spec?fromSpec(C.clone(template.spec)):C.validateMap(template.map);
 const m=C.clone(source),ids=Object.fromEntries(Object.keys(source.nodes).map(id=>[id,C.uid()]));m.id=C.uid('map');m.rootId=ids[source.rootId];m.nodes={};
 for(const n of Object.values(source.nodes)){const copy=C.clone(n);copy.id=ids[n.id];copy.children=n.children.map(id=>ids[id]);if(Array.isArray(copy.summaryOf)){copy.summaryOf=copy.summaryOf.map(id=>ids[id]).filter(Boolean);if(!copy.summaryOf.length){delete copy.summaryOf;delete copy.summaryOffset;}}m.nodes[copy.id]=copy;}
 m.roots=C.rootIds(source).map(id=>ids[id]);m.rootPositions=Object.fromEntries(C.rootIds(source).map(id=>[ids[id],C.rootPoint(source,id)]));
 m.relations=source.relations.map(r=>({...r,id:C.uid('rel'),from:ids[r.from],to:ids[r.to]}));
 if(title!==undefined)C.assignTitle(m.nodes[m.rootId],title);m.title=C.label(m.nodes[m.rootId],'未命名导图');m.view={x:0,y:0,k:1};m.updatedAt=new Date().toISOString();
 return C.validateMap(m);
}
function saveTemplate(map,name,description='来自我的导图'){return C.validateTemplate({id:C.uid('tpl'),name,description,createdAt:new Date().toISOString(),map:C.clone(map)});}
function templateText(t){const template=C.validateTemplate(t),required=C.requiredEditor({templates:[template]}),minEditor=required==='0.14.0'?'0.16.0':required,version=minEditor===C.LEVEL_EDITOR?8:minEditor==='0.17.0'?7:minEditor==='0.16.0'?6:minEditor==='0.11.0'?5:minEditor==='0.10.0'?4:3;return JSON.stringify({format:'zhijian-template',version,minEditor,template},null,2);}
function parseTemplate(text){const raw=JSON.parse(text);if(raw.format!=='zhijian-template'||![1,2,3,4,5,6,7,8].includes(raw.version))throw Error('不是受支持的枝间模板。');if((raw.version===2&&raw.minEditor!=='0.7.0')||(raw.version===3&&raw.minEditor!=='0.8.0')||(raw.version===4&&raw.minEditor!=='0.10.0')||(raw.version===5&&raw.minEditor!=='0.11.0')||(raw.version===6&&!['0.14.0','0.16.0'].includes(raw.minEditor))||(raw.version===7&&raw.minEditor!=='0.17.0')||(raw.version===8&&raw.minEditor!==C.LEVEL_EDITOR))throw Error('需要对应版本的枝间编辑器来读取此模板。');const t=C.validateTemplate(raw.template);if(C.needsLevelFormat(t.map)&&raw.version!==8)throw Error('此模板缺少层级样式的版本保护。');return t;}
function outline(text){
 if(typeof text!=='string'||!text.trim())throw Error('请输入要添加的大纲。');if(text.length>100000)throw Error('本次大纲过长，请拆分。');
 const root={title:'批量输入',children:[]},stack=[{indent:-1,node:root}];let prior=-1,count=0;
 for(const raw of text.replace(/\r\n?/g,'\n').split('\n')){if(!raw.trim())continue;
  const m=raw.match(/^(\s*)(.*)$/),spaces=m[1].replace(/\t/g,'  ').length;
  if(spaces%2)throw Error('请用两个空格或一个 Tab 缩进一级。');const depth=spaces/2;
  if((count===0&&depth!==0)||depth>prior+1)throw Error('缩进不能跳级，第一行不能缩进。');
  const title=m[2].replace(/^[-*+]\s+|^\d+[.)]\s+/,'').trim();
  while(stack[stack.length-1].indent>=depth)stack.pop();const item={title,children:[]};stack[stack.length-1].node.children.push(item);stack.push({indent:depth,node:item});prior=depth;count++;
  if(count>500)throw Error('每次批量录入最多 500 个节点。');
 }
 return {map:fromSpec(root),count};
}
function addOutline(map,parent,text){const parsed=outline(text),next=C.clone(map),ids=[];
 for(const id of parsed.map.nodes[parsed.map.rootId].children)ids.push(C.pasteSubtree(next,C.copySubtree(parsed.map,id),parent));
 const valid=C.validateMap(next);Object.assign(map,valid);return {ids,count:parsed.count};
}
function search(lib,query,limit=60){const q=String(query).trim().toLocaleLowerCase();if(!q)return [];const hits=[];
 for(const m of lib.maps)for(const n of Object.values(m.nodes)){const text=C.searchText(n),title=n.title.toLocaleLowerCase().includes(q),at=text.toLocaleLowerCase().indexOf(q);if(!title&&at<0)continue;hits.push({mapId:m.id,nodeId:n.id,title:n.title,mapTitle:m.title,score:title?0:1,excerpt:title?'标题匹配':text.slice(Math.max(0,at-12),at+60).replace(/\n/g,' ')});}
 return hits.sort((a,b)=>a.score-b.score).slice(0,limit);
}
const api={BUILTINS,fromSpec,library,instantiate,saveTemplate,templateText,parseTemplate,outline,addOutline,search};
if(typeof module!=='undefined'&&module.exports)module.exports=api;global.ZReuse=api;
})(typeof globalThis!=='undefined'?globalThis:this);
