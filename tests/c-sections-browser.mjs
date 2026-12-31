// Run on the combined checkout after building qisi.html. --stub also works
// on the contract commit, with the real RC4 disk host and a section double.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as pause} from 'node:timers/promises';
import {start} from '../local/server.mjs';
import {Library} from '../local/library.mjs';
import build from '../v2/build.cjs';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const stub=process.argv.includes('--stub');
const dir=fileURLToPath(new URL('../.tmp/',import.meta.url));
fs.mkdirSync(dir,{recursive:true});
const root=fs.mkdtempSync(path.join(dir,'section-test-'));
const maps=path.join(root,'maps');
const hashes=()=>Object.fromEntries(fs.readdirSync(maps).filter(f=>f.endsWith('.qisi.json')).sort()
 .map(f=>[f,createHash('sha256').update(fs.readFileSync(path.join(maps,f))).digest('hex')]));
const data=build.data();
data.libraryId='seven-sections';data.revision='initial';
const dates=[2,1,5,7,3,4,6];
data.maps=dates.map((day,i)=>{
 const m=structuredClone(data.maps[0]);m.id='m'+i;
 m.title=m.nodes[m.rootId].title=['阅读计划','项目讨论','周末清单','旅行安排','创意手册','工作记录','设计笔记'][i];
 m.updatedAt='2026-12-0'+day+'T12:00:00Z';
 m.nodes.organize.collapsed=true;
 m.nodes['organize-1'].note='跨区证据 '+i+' <img src=x>';
 m.nodes['organize-2'].title='折叠线索 '+i;
 m.view={x:570,y:340,k:.8};return m;
});
data.activeId='m0';
await new Library(maps).init(data);
const app=await start({port:0,dataDir:root,updates:false});
assert(![4380,4393,47831].includes(+new URL(app.origin).port));
const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH||undefined,
 args:['--disable-background-networking','--proxy-server=http://127.0.0.1:0','--proxy-bypass-list=127.0.0.1']});
const errors=[],puts=[],pages=[];
const allFiles=hashes();
assert.equal(Object.keys(allFiles).length,7);
const disk=async()=> (await (await fetch(app.origin+'/api/qisi/library')).json()).library;
const initial=await disk();
const endpoint=app.origin+'/api/qisi/sections';
const sections=p=>p.evaluate(async()=> (await __qisiHostV2.sections.read()).state);
const shown=p=>p.locator('#library-list [data-map]').evaluateAll(rows=>rows.map(r=>r.dataset.map));
const matches=p=>p.locator('.library-hit').evaluateAll(rows=>rows.map(r=>r.dataset.mapId+'/'+r.dataset.nodeId).sort());
const clickNav=(p,nav)=>p.locator('[data-v2-nav="'+nav+'"]').click();
async function library(p){
 if(!await p.locator('#sidebar').isVisible())await p.locator('.brand-toggle').click();
 await clickNav(p,'library');
}
const search=(p,q)=>p.locator('#search').fill(q);
const choose=(p,id)=>p.locator('#section-filter').selectOption(id);
const option=(p,name)=>p.locator('#popup-menu').getByRole('menuitem',{name,exact:true}).click();
const confirm=(p,name)=>p.locator('#modal-actions').getByRole('button',{name,exact:true}).click();
const field=(p,name)=>p.locator('#prompt-input').fill(name);
const waitOption=async(p,name)=>p.waitForFunction(name=>[...document.querySelectorAll('#section-filter option')].some(x=>x.textContent===name),name);
const idle=p=>p.waitForFunction(()=>document.querySelector('#qisi-disk-pill[aria-busy="false"]')?.textContent.includes('硬盘直存'));
async function until(fn,reason){
 for(let i=0;i<170;i++){if(await fn())return;await pause(70);}
 throw Error('timeout '+reason);
}
async function capture(p,label) {
 if(process.env.SECTION_SCREENSHOTS)await p.locator('.qisi-rail').screenshot({path:path.join(process.env.SECTION_SCREENSHOTS,label+'.png')});
}
async function menu(p,name){
 await p.locator('#section-menu:enabled').click();await option(p,name);
}
async function create(p,name){
 await menu(p,'新建分区…');await field(p,name);await confirm(p,'创建');
 await waitOption(p,name);
 return (await sections(p)).sections.find(s=>s.name===name).id;
}
async function moveDialog(p,id){
 await p.locator('[data-map-menu="'+id+'"]').click();
 await option(p,'移动到分区…');
}
async function move(p,id,target){
 await moveDialog(p,id);await p.locator('#section-target').selectOption(target);
 await confirm(p,'移动');
 await until(async()=> (await sections(p)).membership[id]===target,'assignment');
 await p.locator('#section-menu:enabled').waitFor();
}
async function remove(p,id){
 await choose(p,id);await menu(p,'移除分区…');await confirm(p,'移除分区');
 await until(async()=>!(await sections(p)).sections.some(s=>s.id===id),'remove');
}
let fake={schemaVersion:1,sections:[],membership:{}},version=0;
async function open(){
 const ctx=await browser.newContext({viewport:{width:1390,height:820},serviceWorkers:'block'});
 await ctx.route(u=>u.origin!==app.origin||u.pathname.includes('open-maps-folder'),r=>r.abort());
 const p=await ctx.newPage();pages.push(p);p.setDefaultTimeout(12000);
 p.on('pageerror',e=>errors.push(e.stack));
 p.on('request',r=>{if(r.method()==='PUT')puts.push({url:r.url(),text:r.postData()});});
 if(stub){
  await p.exposeFunction('fakeSections',async q=>{
   const base={libraryId:data.libraryId,version:'s'+version};
   if(!q)return {...base,state:structuredClone(fake)};
   if(q.baseVersion!==base.version)return {status:'conflict',version:base.version};
   const a=q.action;
   if(a.type==='create')fake.sections.push({id:a.id,name:a.name});
   if(a.type==='rename')fake.sections.find(s=>s.id===a.id).name=a.name;
   if(a.type==='assign'){if(a.sectionId)fake.membership[a.mapId]=a.sectionId;else delete fake.membership[a.mapId];}
   if(a.type==='remove'){
    fake.sections=fake.sections.filter(s=>s.id!==a.id);
    for(const key of Object.keys(fake.membership))if(fake.membership[key]===a.id)delete fake.membership[key];
   }
   version++;
   for(const tab of pages)void tab.evaluate(()=>window.refreshSections?.()).catch(()=>{});
   return {...base,version:'s'+version,opId:q.opId,status:'applied'};
  });
  await p.addInitScript(()=>{
   let host;
   Object.defineProperty(window,'__qisiHostV2',{configurable:true,get:()=>host,set(h){
    host=h;h.sections={read:()=>fakeSections(null),commit:req=>fakeSections(req),
     subscribe:fn=>{window.refreshSections=fn;return ()=>{window.refreshSections=null;};}};
   }});
  });
 }
 await p.goto(app.origin+'/');await p.locator('#qisi-disk-pill').waitFor({state:'attached'});
 await library(p);
 await p.locator('#section-filter:enabled').waitFor();
 return p;
}
async function checkSeven(a){
 await library(a);
 assert.deepEqual(await shown(a),data.maps.map(m=>m.id));
 await search(a,'跨区证据');
 assert.deepEqual(await matches(a),dates.map((_,i)=>'m'+i+'/organize-1'));
 assert.equal(await a.locator('#library-list img').count(),0);
 await search(a,'折叠线索 5');
 assert.deepEqual(await matches(a),['m5/organize-2']);
 await search(a,'设计笔记');
 assert.deepEqual(await matches(a),['m6/qisi-root']);
 await search(a,'');
 await pause(400);
 assert.deepEqual(hashes(),allFiles);
 assert.deepEqual(await disk(),initial);
 assert(!puts.some(r=>r.url.endsWith('/library')));
}
async function delayAndLose(a){
 let discarded=false;
 await a.route(endpoint,async route=>{
  if(route.request().method()!=='PUT'||discarded)return route.continue();
  discarded=true;
  const result=await route.fetch({maxRedirects:0});
  assert.equal((await result.json()).status,'applied');
  return route.abort('failed');
 });
}
async function verify(){
 const a=await open(),b=await open();
 assert.deepEqual(await sections(a),{schemaVersion:1,sections:[],membership:{}});
 await checkSeven(a);await capture(a,'all');
 await clickNav(a,'recent');
 assert.deepEqual(await shown(a),['m3','m6','m2','m5','m4','m0','m1']);
 await clickNav(a,'library');
 assert.deepEqual(await shown(a),['m0','m1','m2','m3','m4','m5','m6']);
 console.log('PASS no automatic sections, manual and recent order, seven-map search');
 if(!stub)await delayAndLose(a);
 const first=await create(a,'阅读');
 await waitOption(b,'阅读');
 if(!stub){
  await a.unroute(endpoint);
  const retries=puts.filter(r=>r.url===endpoint);
  assert.equal(retries.length,2);assert.equal(retries[0].text,retries[1].text);
 }
 const second=await create(a,'工作');
 await waitOption(b,'工作');
 await move(a,'m1',first);await move(a,'m4',first);await move(a,'m6',second);
 await choose(a,first);await choose(b,second);
 assert.deepEqual(await shown(a),['m1','m4']);assert.deepEqual(await shown(b),['m6']);
 await menu(a,'重命名分区…');await field(a,'学习与阅读');await confirm(a,'保存');
 await waitOption(b,'学习与阅读');
 await search(a,'跨区证据');
 assert.deepEqual(await matches(a),dates.map((_,i)=>'m'+i+'/organize-1'));
 await capture(a,'matches');
 await search(a,'查不到的查询');
 await a.locator('.library-empty').getByText('没有匹配的导图').waitFor();
 await a.locator('[data-action="clear-search"]').last().click();
 assert.deepEqual(await shown(a),['m1','m4']);
 await a.locator('[data-map-menu=m1]').click();await option(a,'移出分区');
 await until(async()=>!(await sections(a)).membership.m1,'move out');
 await choose(a,'@none');
 await until(async()=>(await shown(a)).includes('m1'),'drawer read-back after move out');
 assert.deepEqual(await shown(a),['m0','m1','m2','m3','m5']);
 await clickNav(a,'recent');assert.equal((await shown(a)).length,7);
 await library(a);await library(b);
 await moveDialog(a,'m4');
 await a.locator('#section-target').selectOption('');
 await move(b,'m4',second);
 await confirm(a,'移动');
 await a.locator('#toasts').getByText(/归属已被修改/).waitFor();
 assert.equal((await sections(a)).membership.m4,second);
 await choose(a,first);await a.getByText('这里还没有导图').waitFor();
 await remove(b,first);
 await until(async()=>await a.locator('#section-filter').inputValue()==='','peer removed current filter');
 assert.equal((await shown(a)).length,7);
 await remove(a,second);
 await a.locator('#section-menu:enabled').waitFor();
 await a.locator('#toasts .toast').filter({hasText:'已移除分区'}).last().getByRole('button',{name:'撤销'}).click();
 await until(async()=>{const s=await sections(a);return s.membership.m4===second&&s.membership.m6===second;},'undo remove restores prior members');
 await library(a);
 await remove(a,second);
 await a.locator('#section-menu:enabled').waitFor();
 await checkSeven(a);
 assert.deepEqual(await sections(a),{schemaVersion:1,sections:[],membership:{}});
 console.log('PASS section lifecycle, peer race, removal, unassigned, unchanged map bytes and hit set');
 await a.locator('#search').press('Control+f');
 await search(a,'跨区证据 5');
 await a.locator('.library-hit').click();
 await a.locator('.map-node[data-id="organize-1"]').waitFor();
 assert.deepEqual(await a.evaluate(()=>[Zhijian.getDocument().activeId,Zhijian.getState().selectedId]),['m5','organize-1']);
 await a.keyboard.press('Control+k');
 await a.locator('#command-input').fill('折叠线索 3');
 await a.locator('#command-input').press('Enter');
 await a.locator('.map-node[data-id="organize-2"]').waitFor();
 assert.deepEqual(await a.evaluate(()=>[Zhijian.getDocument().activeId,Zhijian.getState().selectedId]),['m3','organize-2']);
 await pause(950);
 assert((await a.evaluate(()=>Zhijian.getDocument().maps.every(m=>m.nodes.organize.collapsed))));
 await checkSeven(a);
 console.log('PASS Ctrl+K and drawer locate hidden nodes without saving an unfold');
 if(!stub){
  let outage=true;
  await a.route(endpoint,r=>outage&&r.request().method()==='PUT'?r.abort('failed'):r.continue());
  const offset=puts.length;
  await menu(a,'新建分区…');await field(a,'恢复连接');await confirm(a,'创建');
  await a.locator('#section-status button').waitFor();
  assert.equal((await sections(b)).sections.length,0);
  outage=false;await a.locator('#section-status button').click();await waitOption(b,'恢复连接');
  const attempts=puts.slice(offset).filter(r=>r.url===endpoint);
  assert.equal(attempts.length,3);assert.equal(new Set(attempts.map(r=>r.text)).size,1);
  await a.unroute(endpoint);
  await a.route(endpoint,r=>r.abort('failed'));
  await a.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await a.locator('#section-status').waitFor();
  await checkSeven(a);
  await a.unroute(endpoint);
  await a.evaluate(()=>window.dispatchEvent(new Event('online')));
  await a.locator('#section-filter:enabled').waitFor();
  await waitOption(a,'恢复连接');
  console.log('PASS lost response, retry after outage, read degradation and reconnect');
 }
 await a.setViewportSize({width:1000,height:575});
 await library(a);await capture(a,'short');
 assert(await a.locator('#library-controls').evaluate(e=>e.scrollWidth<=e.clientWidth));
 await a.setViewportSize({width:1390,height:820});
 await b.locator('.map-node[data-id="editor-1"]').dblclick();
 const input=b.locator('#inline-editor');
 await input.fill('切图之前的内容');
 await input.dispatchEvent('compositionstart');
 await b.evaluate(()=>document.querySelector('[data-map=m2]').click());
 assert.equal(await b.evaluate(()=>Zhijian.getDocument().activeId),'m0');
 assert.equal(await input.textContent(),'切图之前的内容');
 await input.dispatchEvent('compositionend');
 await b.evaluate(()=>document.querySelector('[data-map=m2]').click());
 assert.equal(await b.evaluate(()=>Zhijian.getDocument().activeId),'m2');
 await until(async()=> (await disk()).maps[0].nodes['editor-1'].title==='切图之前的内容','last input saved on original');
 assert.equal((await disk()).maps[2].nodes['editor-1'].title,initial.maps[2].nodes['editor-1'].title);
 await idle(b);
 console.log('PASS composition guard and last input on source map');
 if(!stub){
  const url=app.origin+'/api/qisi/library';
  const existing=(await sections(b)).sections[0];
  let release,held=false;
  const gate=new Promise(resolve=>release=resolve);
  await b.route(url,async route=>{
   if(route.request().method()==='PUT'&&!held){held=true;await gate;}
   return route.continue();
  });
  try{
   await b.evaluate(()=>document.querySelector('[data-action="new-map"]').click());
   await field(b,'直接创建');await confirm(b,'创建');
   await b.waitForFunction(()=>Zhijian.getDocument().maps.length===8);
   const id=await b.evaluate(()=>Zhijian.getDocument().activeId);
   await until(()=>held,'first blank document commit held');
   assert.equal((await disk()).maps.length,7);
   assert.equal((await sections(b)).membership[id],undefined);
   await library(b);await moveDialog(b,id);await b.locator('#section-target').selectOption(existing.id);
   const offset=puts.length;
   await confirm(b,'移动');await pause(400);
   assert.equal(puts.slice(offset).filter(r=>r.url===endpoint).length,0,'intent must wait for durable map');
   release();
   await idle(b);
   await until(async()=> (await sections(a)).membership[id]===existing.id,'move after disk save');
   assert.equal(puts.slice(offset).filter(r=>r.url===endpoint).length,1);
   assert.equal((await disk()).maps.length,8);
   console.log('PASS blank creation has no implicit membership; explicit move waits for its first disk write');
  }finally{release();await b.unroute(url);}
 }
 const beforeBlank=(await disk()).maps.length,priorFiles=hashes();
 const levelFormat=await b.evaluate(()=>typeof ZCore.unwrapMap==='function');
 assert.equal(levelFormat,true);
 // Set the shared default from the other window, then exercise the shipped
 // D -> C handoff. Mutate only a separate returned copy, never the catalog.
 await a.evaluate(async()=>{
  const host=__qisiHostV2.styles,{libraryId,version,state}=await host.read();
  const theme={id:'test-theme',name:'测试主题',kind:'theme',layout:'right',appearance:{lineWidth:2.5},
    levelStyles:{root:{fontSize:24},first:{fontItalic:false,fontWeight:400},deeper:{fontSize:14}}};
  state.items.push(theme);state.defaultId=theme.id;
  const result=await host.commit({libraryId,baseVersion:version,opId:crypto.randomUUID(),state});
  if(result.status!=='applied')throw Error('fixture default was not applied');
 });
 await b.evaluate(async()=>{
  const style=await QisiStyleDefaults.forNewMap();
  style.appearance.lineWidth=8;style.levelStyles.first.fontWeight=700;
  document.querySelector('[data-action="new-map"]').click();
 });
 await field(b,'空白规则验证');await confirm(b,'创建');
 await b.waitForFunction(()=>Zhijian.getDocument().maps.at(-1).title==='空白规则验证');
 const incoming=await b.evaluate(()=>Zhijian.getDocument().maps.at(-1));
 assert.equal(incoming.appearance.lineWidth,2.5);
 assert.equal(incoming.layout,'right');
 assert.deepEqual(incoming.levelStyles,{root:{fontSize:24},first:{fontItalic:false,fontWeight:400},deeper:{fontSize:14}});
 assert(!incoming.note&&!incoming.name);
 assert.equal(Object.keys(incoming.nodes).length,1);
 {
  await until(async()=> (await disk()).maps.length===beforeBlank+1,'level map saved');
  await idle(b);
  assert.deepEqual((await disk()).maps.at(-1).levelStyles,incoming.levelStyles);
  const files=hashes();
  for(const [name,digest] of Object.entries(priorFiles))assert.equal(files[name],digest,name);
  const added=Object.keys(files).filter(name=>!Object.hasOwn(priorFiles,name));
  assert.equal(added.length,1);
  const stored=JSON.parse(fs.readFileSync(path.join(maps,added[0]),'utf8'));
  assert.equal(stored.format,'qisi-map');assert.equal(stored.version,2);assert.equal(stored.minEditor,'0.18.0');
  assert.deepEqual(stored.map.levelStyles,incoming.levelStyles);
  assert.equal(stored.map.id,incoming.id);
  assert.equal(stored.map.appearance.lineWidth,2.5);
  assert.equal(stored.map.layout,'right');
  await a.waitForFunction(id=>Zhijian.getDocument().maps.some(m=>m.id===id),incoming.id);
  assert.deepEqual(await a.evaluate(()=>Zhijian.getDocument().maps.at(-1).levelStyles),incoming.levelStyles);
  await b.reload();
  assert.deepEqual(await b.evaluate(()=>Zhijian.getDocument().maps.at(-1).levelStyles),incoming.levelStyles);
  console.log('PASS real cross-window default, deep copy, v2 map bytes, peer, reload and prior files');
 }
 assert.deepEqual(errors,[]);
}
try{await verify();}
catch(e){
 console.error(e.stack,errors);
 for(const p of pages)if(!p.isClosed())console.error(await p.evaluate(()=>({tab:document.querySelector('#sidebar-label')?.textContent,
   dialog:document.querySelector('#modal[open] #modal-title')?.textContent,toast:document.querySelector('#toasts')?.innerText,
   alerts:document.querySelector('#section-status:not([hidden])')?.innerText,filter:document.querySelector('#section-filter')?.value,active:window.Zhijian?.getDocument().activeId})));
 process.exitCode=1;
}finally{
 for(const ctx of browser.contexts())await ctx.close();
 await app.close();
 await browser.close();
 assert.equal(path.dirname(root),path.resolve(dir));
 fs.rmSync(root,{recursive:true,force:true});
}
