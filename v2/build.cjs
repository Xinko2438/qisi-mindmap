'use strict';
// The neutral-white shell reuses every Classic engine module byte-for-byte.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const ROOT=path.resolve(__dirname,'..'),C=require('../src/core.js'),Shared=require('../tools/zhijian.cjs');
const read=p=>fs.readFileSync(path.join(ROOT,p),'utf8');
const palette=['#9c9c9c','#969696','#a0a0a0','#919191','#a6a6a6','#999999'];
function demoMap(){
 const m={id:'qisi-v2-demo',rootId:'qisi-root',nodes:{},relations:[],layout:'both',view:{x:0,y:0,k:1},updatedAt:'2026-10-06T00:00:00.000Z',appearance:{background:'#fcfcfc',lineStyle:'curve',lineWidth:1.35,lineOpacity:.85,horizontalGap:75,verticalGap:26,nodeShape:'pill'}};
 function n(id,title,d,side,color){m.nodes[id]={id,title,note:'',children:[],collapsed:false,fontSize:d===0?34:d===1?19:14,fontFamily:d<2?'serif':'sans',fontWeight:400,textColor:d<2?'#1f1f1f':'#6f6f6f',fillColor:'#ffffff',borderColor:d===0?'#cecece':d===1?'#e2e2e2':'#eaeaea',shape:d===0?'rounded':'pill',color,...(side?{side}:{})};return m.nodes[id];}
 n('qisi-root','栖思',0,null,'#939393').note='这是一张可编辑的示例图。双击节点编辑，使用快捷键创建节点。';
 const groups=[['organize','思路整理','left',['核心问题','观点与关联','下一步行动']],['content','内容表达','left',['文字与图片','Markdown 表格','补充资料']],['plan','项目规划','left',['目标与范围','阶段任务','进度标记']],['canvas','自由画布','right',['独立主题','关系线','拖边调宽']],['editor','快捷编辑','right',['直接粘贴','框选与批改','原位编辑']],['reuse','持续积累','right',['导图库','结构模板','离线备份']]];
 groups.forEach(([id,title,side,leaves],i)=>{const parent=n(id,title,1,side,palette[i]);m.nodes['qisi-root'].children.push(id);parent.note=['节点可以分层组织，也能跨分支建立关系。','图片与文字混排，表格和说明可以放在节点或备注里。','标记待办与完成，按项目组织可复用结构。','双击空白建立独立主题；主题内部保持自动排版。','选中节点显示右侧属性；悬停样式可直接在画布预览。','JSON 与便携 HTML 保留全部导图内容。'][i];leaves.forEach((text,j)=>{const key=id+'-'+(j+1);n(key,text,2,side,palette[i]);parent.children.push(key);});});return C.validateMap(m);
}
function data(){const demo=demoMap();const lib=require('../src/reuse.js').library(demo);lib.libraryId='qisi-public-demo';return C.validateLibrary(lib);}
const icon=name=>`<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const button=(action,name,label,extra='')=>`<button class="icon-button ${extra}" data-action="${action}" title="${label}" aria-label="${label}">${icon(name)}</button>`;
function render(library=data()){
 const shared=Shared.render(library);let html=shared,logo=read('v2/assets/qisi-mint.svg').trim(),uri='data:image/svg+xml,'+encodeURIComponent(logo),css=read('v2/theme.css')+'\n'+read('v2/editor-tools.css')+'\n'+read('v2/media-inspector.css')+'\n'+read('v2/style-defaults.css');
 const version=JSON.parse(read('package.json')).version;
 assert.match(version,/^\d+\.\d+\.\d+(?:-rc\.\d+)?$/);
 const shell=read('v2/shell.js');
 assert.equal(shell.split('__QISI_VERSION__').length,2);
 const bridge=shell.replace('__QISI_VERSION__',version);
 new vm.Script(bridge,{filename:'v2/shell.js'});
 const cut=html.indexOf('<script id="seed"');assert.ok(cut>0);let chrome=html.slice(0,cut),engine=html.slice(cut);
 chrome=chrome.replace('<body>','<body class="qisi-v2">').replace(/<title>[\s\S]*?<\/title>/,'<title>栖思 · '+C.esc(library.maps.find(m=>m.id===library.activeId)?.title||'思维导图')+'</title>');
 chrome=chrome.replace('<meta name="application-name" content="思维导图工作台">','<meta name="application-name" content="栖思">').replace('<meta name="theme-color" content="#426957">','<meta name="theme-color" content="#fcfcfc">');
 chrome=chrome.replace(/<link id="app-favicon"[^>]*>/,()=>`<link id="app-favicon" rel="icon" type="image/svg+xml" sizes="any" href="${uri}">`);
 chrome=chrome.replace('</style>',()=>'</style><style id="qisi-v2-theme">'+css+'</style>');
 const brand=`<div class="qisi-brand-lockup"><button class="brand brand-toggle" data-action="toggle-sidebar" aria-label="栖思：展开或收起导航" title="导航 · A"><img class="qisi-brand-mark" src="${uri}" alt=""><span>栖思</span></button></div>`;
 const header=`<header class="topbar qisi-topbar">${brand}<div class="document-head"><button id="document-title" class="document-title" data-action="rename-map" title="重命名导图">栖思</button><span id="save-status" hidden aria-live="polite">正在打开</span></div><div class="qisi-top-tools" role="toolbar" aria-label="编辑历史"><button id="undo-btn" class="icon-button" data-action="undo" title="撤销 · Ctrl Z" aria-label="撤销">${icon('undo')}</button><button id="redo-btn" class="icon-button" data-action="redo" title="重做 · Ctrl Shift Z" aria-label="重做">${icon('redo')}</button></div><div class="qisi-top-actions"><button id="app-menu-button" class="icon-button app-menu-button" data-action="app-menu" title="全部操作 · Ctrl K" aria-label="全部操作" aria-haspopup="menu">${icon('more')}</button></div></header>`;
 chrome=chrome.replace(/<header class="topbar">[\s\S]*?<\/header>/,()=>header);
 const nav=(id,label)=>`<button class="qisi-nav-item" data-v2-nav="${id}" title="${label}" aria-label="${label}"><span>${label}</span></button>`;
 const sidebar=chrome.match(/ <aside class="sidebar" id="sidebar" hidden>[\s\S]*?\n <\/aside>/);assert.ok(sidebar,'Classic sidebar anchor changed');
 const rail=`<aside class="qisi-rail" aria-label="工作台导航"><header class="qisi-drawer-head"><span>导图</span>${button('new-map','plus','新建导图')}${button('import','import','导入')}${button('toggle-sidebar','close','收起导航')}</header><nav class="qisi-main-nav" aria-label="资料与导图">${nav('library','我的导图')}${nav('recent','最近编辑')}${nav('outline','当前大纲')}</nav>${sidebar[0]}</aside>`;
 chrome=chrome.replace(sidebar[0],()=>rail);
 const oldBottom=chrome.match(/<div hidden class="bottom-tools">[\s\S]*?<\/div><\/div>/);assert.ok(oldBottom,'Classic zoom markup changed');
 const view=`<div class="qisi-view-control"><button class="qisi-view-trigger" data-v2-command="view-controls" aria-label="缩放与视图" aria-expanded="false" aria-controls="qisi-view-popover"><span id="legacy-zoom-label">100%</span>${icon('chevron')}</button><div id="qisi-view-popover" class="qisi-view-popover" hidden role="toolbar" aria-label="缩放与视图">${button('zoom-out','minus','缩小')}${button('zoom-in','plus','放大')}${button('fit','fit','适合窗口 · 1')}${button('zoom-reset','target','恢复 100%')}<i class="separator"></i>${button('toggle-minimap','panel','导航图')}</div></div><button class="qisi-locate-button" data-action="fit" title="定位到导图 · 1" aria-label="定位到导图">${icon('target')}</button>`;
 chrome=chrome.replace(oldBottom[0],()=>view);
 chrome=chrome.replace('<span class="status-end">离线工作台 <span class="version">0.15.2</span></span>','<span class="status-end">栖思</span>');

 const app=read('src/app.js').replace(/<\/script/gi,'<\\/script');assert.ok(engine.includes('<script>'+app+'</script>'));
 const fixes=['level-styles-core.js','editor-tools-core.js','media-core.js','branch-color.js','layout-engine.js','style-defaults-core.js','level-styles-ui.js','style-templates.js','editor-tools-ui.js','media-inspector.js'].map(file=>{const source=read('v2/'+file);new vm.Script(source,{filename:'v2/'+file});return '<script id="qisi-'+file.replace('.js','')+'">'+source.replace(/<\/script/gi,'<\\/script')+'</script>';}).join('\n');
 const contentDelivery='<script id="qisi-ecosystem-payload" type="application/json">{}</script>';
 const adapter=fixes+'\n'+contentDelivery+'\n<script id="qisi-v2-shell">'+bridge.replace(/<\/script/gi,'<\\/script')+'</script>';
 engine=engine.replace('<script>'+app+'</script>',()=>adapter+'\n<script>'+app+'</script>');html=chrome+engine;
 assert.equal((html.match(/id="document-title"/g)||[]).length,1);assert.ok(!/<script[^>]+src=/i.test(html));return require('./web-experience/pipeline.cjs').patch(html);
}
module.exports={render,data,demoMap};
