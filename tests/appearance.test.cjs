'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../src/core.js'),V=require('../src/visual-core.js'),G=require('../src/graphics.js'),R=require('../src/reuse.js');
const seed=require('./fixtures/neutral-seed.json');
function sample(){return R.fromSpec({title:'中心',ref:'root',children:[{title:'A',ref:'a',children:['A1','A2']},{title:'B',ref:'b',children:['B1']},{title:'C',ref:'c'}]});}
const id=(m,title)=>Object.values(m.nodes).find(n=>n.title===title).id;
function decorated(){const m=sample();m.appearance={background:'#fff9ee',pattern:'grid',patternColor:'#c2c3c4',lineStyle:'elbow',lineDash:'dotted',lineWidth:2.2,lineOpacity:.8,lineColor:'#345678',nodeShape:'underline'};Object.assign(m.nodes[id(m,'A')],{textColor:'#253545',fillColor:'#eef2fa',borderColor:'#405060',fontSize:26,fontFamily:'serif',fontWeight:600,shape:'pill',mark:'todo'});return C.validateMap(m);}
test('默认外观保持旧图数据与完整参考资料',()=>{const d=C.validateLibrary(seed);assert.equal(Object.keys(d.maps[0].nodes).length,48);assert.equal(d.docs.length,9);assert.equal(d.libraryId,seed.libraryId);assert.equal(d.minEditor,'0.8.0');assert.equal(d.maps[0].appearance,undefined);assert.equal(V.normalizeAppearance().background,'#fbfcfa');});
test('可读 0.3 模板、任务及备注，旧编辑器拒绝新版而非丢样式',()=>{const old=require('./fixtures/core-0.3.cjs'),raw=old.validateLibrary(seed);raw.maps[0].nodes.motion.mark='done';raw.templates=[R.saveTemplate(sample(),'旧模板')];const n=C.validateLibrary(raw);assert.equal(n.templates.length,1);assert.equal(n.maps[0].nodes.motion.mark,'done');assert.throws(()=>old.validateLibrary(n),/更新/);});
test('JSON 往返保留整图和节点外观',()=>{const m=decorated(),lib=R.library(m);assert.deepEqual(C.validateLibrary(JSON.parse(JSON.stringify(lib))),lib);});
test('颜色格式与类型严格验证，不允许 CSS 注入',()=>{for(const text of ['red','url(https://example.org/x)','" onload="alert(1)','var(--x)','#12','#12345678',null]){assert.throws(()=>V.normalizeAppearance({background:text}));const m=sample();m.nodes[m.rootId].textColor=text;assert.throws(()=>C.validateMap(m));}});
test('数值范围、未知样式与数组配置明确拒绝',()=>{for(const a of [{lineWidth:0},{lineWidth:6},{lineWidth:'2'},{lineOpacity:.05},{lineOpacity:2},{lineStyle:'evil'},{pattern:'image'},[]])assert.throws(()=>V.normalizeAppearance(a));});
test('标准化结果不是共享对象',()=>{const a=V.normalizeAppearance(),b=V.normalizeAppearance();a.background='#000000';assert.notEqual(a.background,b.background);});
test('新节点样式允许透明，文字颜色不能透明',()=>{const m=sample(),n=m.nodes[m.rootId];n.fillColor=n.borderColor='transparent';C.validateMap(m);n.textColor='transparent';assert.throws(()=>C.validateMap(m));});
test('字体族、形状、字重仅允许已知选项',()=>{for(const [key,value]of [['fontFamily','";url(x)'],['fontWeight',900],['shape','triangle']]){const m=sample();m.nodes[m.rootId][key]=value;assert.throws(()=>C.validateMap(m));}});
test('字体允许 10–48，历史不合法值继续正常回退',()=>{const m=sample();for(const x of [10,11,28,32,48]){m.nodes[m.rootId].fontSize=x;assert.equal(C.validateMap(m).nodes[m.rootId].fontSize,x);}m.nodes[m.rootId].fontSize=90;assert.equal(C.validateMap(m).nodes[m.rootId].fontSize,undefined);});
test('单独字色不改变分支颜色，根分支色也生效',()=>{const m=sample(),n=m.nodes[m.rootId];n.color='#abcd12';n.textColor='#eeeeee';const l=C.layout(m);assert.equal(l.byId[m.rootId].color,n.color);assert.equal(V.style(m,n,0,l.nodes[0].color).text,n.textColor);});
test('布局测量得到所选字体和字重，不按旧默认字体猜宽度',()=>{const m=decorated(),calls=[];C.layout(m,{measure:(s,size,d,font,weight)=>{calls.push({font,weight});return s.length*size;}});assert.ok(calls.some(x=>x.weight===600&&x.font===V.FONTS.serif));});
test('长中文、大字号和三种布局没有矩形重叠',()=>{const m=decorated();for(const n of Object.values(m.nodes)){n.fontSize=48;n.title+='非常长的中文描述需要自动换行和清晰排布';n.collapsed=false;}for(const type of ['both','left','right']){m.layout=type;const l=C.layout(m);for(const a of l.nodes)for(const b of l.nodes)if(a.id<b.id)assert.ok(a.x+a.w<=b.x||b.x+b.w<=a.x||a.y+a.h<=b.y||b.y+b.h<=a.y,a.id+' overlaps '+b.id);}});
test('三种连接路径有确定端点，折线没有 NaN',()=>{const a={x:0,y:0,w:100,h:40},b={x:160,y:80,w:100,h:40,side:'right'};assert.match(C.edgePath(a,b,{lineStyle:'curve'}),/C/);assert.match(C.edgePath(a,b,{lineStyle:'elbow'}),/Q/);assert.match(C.edgePath(a,b,{lineStyle:'straight'}),/ L/);assert.ok(!C.edgePath(a,{...b,y:0},{lineStyle:'elbow'}).includes('NaN'));});
test('下划线节点连接到底边，不穿过文字',()=>{const a={x:0,y:0,w:100,h:40,shape:'underline'},b={x:150,y:80,w:100,h:40,shape:'underline',side:'right'};assert.equal(C.edgePath(a,b,{lineStyle:'straight'}),'M100,40 L150,120');});
test('虚线和点线随线宽，SVG 与实时路径使用同一属性',()=>{const m=decorated(),l=C.layout(m),e=l.edges[0],s=G.edgeMarkup(m,l.byId[e.from],l.byId[e.to]);assert.ok(s.includes('stroke:#345678'));assert.ok(s.includes('stroke-width:2.2'));assert.ok(s.includes('stroke-dasharray:.1 '));assert.ok(s.includes('opacity:0.8'));});
test('SVG 中保留背景、网格、字色、字体、大小和加粗',()=>{const m=decorated(),s=G.svgDocument(m,C.layout(m));for(const part of ['#fff9ee','export-pattern','#253545','font-size="26"','font-weight="600"',C.esc(V.FONTS.serif)])assert.ok(s.includes(part),part);});
test('SVG 没有活动选择或拖动预览，没有外部脚本',()=>{const m=decorated(),s=G.svgDocument(m,C.layout(m));assert.ok(!s.includes('drag-preview'));assert.ok(!s.includes('data-fold='));assert.ok(!s.includes('data-task-toggle='));assert.ok(!s.includes('<script'));});
test('标题中 HTML 被转义，外部链接不会自动生成可执行代码',()=>{const m=sample();m.nodes[m.rootId].title='</text><script>alert(1)</script>';const svg=G.svgDocument(m,C.layout(m));assert.ok(!svg.includes('<script>'));assert.ok(svg.includes('&lt;/text&gt;'));});
test('模板复制整图外观，并让节点样式独立',()=>{const m=decorated(),t=R.saveTemplate(m,'外观模板'),copy=R.instantiate(t);assert.deepEqual(copy.appearance,m.appearance);const a=copy.nodes[id(copy,'A')];assert.equal(a.fontWeight,600);a.textColor='#ffffff';assert.notEqual(a.textColor,t.map.nodes[id(t.map,'A')].textColor);});
test('分支剪贴板保留局部字体、字色和填充',()=>{const m=decorated(),a=id(m,'A'),b=id(m,'B'),copy=C.copySubtree(m,a),newId=C.pasteSubtree(m,copy,b);assert.equal(m.nodes[newId].fontSize,26);assert.equal(m.nodes[newId].shape,'pill');});
test('结构化内容入口支持外观并严格验证',()=>{const m=R.fromSpec({title:'自定义',appearance:{background:'#123456'},children:[{title:'事项',fontSize:32,textColor:'#fafafa',fontWeight:600,shape:'underline'}]});assert.equal(m.appearance.background,'#123456');assert.equal(m.nodes[id(m,'事项')].fontSize,32);});
test('移动预览不修改源树、折叠状态或视觉数据',()=>{const m=decorated(),before=JSON.stringify(m),a=id(m,'A'),b=id(m,'B');m.nodes[b].collapsed=true;const saved=JSON.stringify(m);const plan=C.previewMove(m,a,{target:b,kind:'child'});assert.equal(JSON.stringify(m),saved);assert.equal(plan.map.nodes[b].collapsed,false);assert.ok(plan.moved);});
test('松手应用与试排版完全一致，包括坐标与左右方向',()=>{for(const kind of ['child','before','after']){const m=decorated(),a=id(m,'A'),b=id(m,'B'),intent={target:b,kind,side:'right'},plan=C.previewMove(m,a,intent);C.applyMoveIntent(m,a,intent);const l=C.layout(m);assert.deepEqual(C.validateMap(m),plan.map);assert.equal(l.byId[a].x,plan.moved.x);assert.equal(l.byId[a].y,plan.moved.y);}});
test('非法目标、自身、后代和根节点不能移动',()=>{const m=sample(),a=id(m,'A'),a1=id(m,'A1');for(const [src,intent]of [[m.rootId,{target:a,kind:'child'}],[a,{target:a1,kind:'child'}],[a,{target:a,kind:'child'}],[a,{target:'missing',kind:'child'}],[a,{target:m.rootId,kind:'before'}]]){const before=JSON.stringify(m);assert.throws(()=>C.previewMove(m,src,intent));assert.equal(JSON.stringify(m),before);}});
test('根分支在空白插入意图里可换边和排序',()=>{const m=sample(),a=id(m,'A'),b=id(m,'B');C.applyMoveIntent(m,a,{target:b,kind:'after',side:'right'});assert.equal(m.nodes[a].side,'right');assert.equal(m.nodes[m.rootId].children.indexOf(a),m.nodes[m.rootId].children.indexOf(b)+1);});
test('可预览收起父节点的展开结果而不提前修改',()=>{const m=sample(),a=id(m,'A'),b=id(m,'B');m.nodes[b].collapsed=true;const plan=C.previewMove(m,a,{target:b,kind:'child'});assert.equal(m.nodes[b].collapsed,true);assert.equal(plan.map.nodes[b].collapsed,false);assert.equal(C.parentOf(plan.map,a).id,b);});
test('未来版本拒绝，旧版本在新程序中正常升级',()=>{const lib=C.validateLibrary(seed);lib.minEditor='0.19.0';assert.throws(()=>C.validateLibrary(lib));lib.minEditor='0.3.0';assert.equal(C.validateLibrary(lib).minEditor,'0.8.0');});
test('default nodes use white fill and neutral text independently of branch color',()=>{
 const map=sample(),node=map.nodes[map.rootId];
 for(let depth=0;depth<=4;depth++){
  const style=V.style(map,node,depth,'#4b7a5e');
  assert.equal(style.fill,'#ffffff');
  assert.equal(style.text,'#333333');
 }
 assert.equal(V.style(map,{...node,fillColor:'#ffeedd',textColor:'#334455'},1).fill,'#ffeedd');
 assert.equal(V.style(map,{...node,shape:'underline'},1,'#4b7a5e').border,'#4b7a5e');
 assert.equal(V.style(map,{...node,shape:'none'},1).fill,'transparent');
});
