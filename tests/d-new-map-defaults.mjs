// Real disk, writer fence, style service and blank-map command. The only
// inputs are synthetic. Faults are scoped to this test process or reader page.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {Library} from '../local/library.mjs';
import {start} from '../local/server.mjs';
import model from '../local/model.cjs';
import R from '../src/reuse.js';
import editor from './d-s2-editor.cjs';

const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH||'playwright');
const root=fileURLToPath(new URL('../.tmp',import.meta.url));
const html=fileURLToPath(new URL('../qisi.html',import.meta.url));
const A={kind:'theme',id:'a',name:'旧样式 A',layout:'left',appearance:{nodeShape:'ellipse',background:'#eeeeff'},levelStyles:{first:{fontSize:17}}};
const B={kind:'theme',id:'b',name:'新样式 B',layout:'right',appearance:{nodeShape:'diamond',background:'#efffee'},levelStyles:{first:{fontSize:23,fontItalic:false}}};
let browser;
before(async()=>{
 assert.ok(editor()===await fs.readFile(html,'utf8'),'Build the isolated candidate first');
 await fs.mkdir(root,{recursive:true});
 browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH,args:['--disable-background-networking']});
});
after(async()=>browser?.close());
function gate(){
 let release;
 const wait=new Promise(ok=>{release=ok;});
 return {wait,release};
}
async function fixture(t){
 const dataDir=await fs.mkdtemp(path.join(root,'d-default-check-'));
 const store=new Library(path.join(dataDir,'maps'));
 const seed=R.library(model.Core.newMap('已有图'));
 seed.revision='initial';
 const initial=await store.init(seed),pages=[],errors=[];
 const server=await start({dataDir,port:0,updates:false});
 t.after(async()=>{
  for(const p of pages)await p.close();
  await server.close();
  assert.equal(path.dirname(dataDir),root);await fs.rm(dataDir,{recursive:true,force:true});
  assert.deepEqual(errors,[]);
 });
 async function open(control){
  const p=await browser.newPage({viewport:{width:1240,height:820},serviceWorkers:'block'});
  pages.push(p);p.setDefaultTimeout(12000);p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/*',route=>{
   const u=new URL(route.request().url());
   if(u.origin!==server.origin||u.pathname==='/api/qisi/open-maps-folder')return route.abort();
   // The isolated reader may have missed a broadcast while disconnected.
   if(control&&!control.events&&u.pathname==='/api/qisi/events')return route.abort();
   if(control?.get&&u.pathname==='/api/qisi/styles'&&route.request().method()==='GET')return control.get(route);
   return route.continue();
  });
  await p.goto(server.origin+'/');await p.waitForFunction(()=>window.Zhijian&&window.QisiApp);
  return p;
 }
 const writer=await open();
 async function publish(defaultId){
  const result=await writer.evaluate(async({items,defaultId})=>{
   const api=__qisiHostV2.styles,{libraryId,version,state}=await api.read();
   return api.commit({libraryId,opId:crypto.randomUUID(),baseVersion:version,
    state:{...state,items,defaultId,defaultResolved:true}});
  },{items:[A,B],defaultId});
  assert.equal(result.status,'applied');assert.equal((await store.styles(seed.libraryId)).state.defaultId,defaultId);
 }
 async function saved(p,title,expected){
  await p.waitForFunction(title=>Zhijian.getDocument().maps.some(m=>m.title===title),title);
  let disk;
  const deadline=Date.now()+18000;
  do{
   try{disk=await store.read();}catch(e){if(!/incomplete save/.test(e.message))throw e;}
   if(disk?.library.maps.some(m=>m.title===title))break;
   await new Promise(ok=>setTimeout(ok,100));
  }while(Date.now()<deadline);
  assert.ok(disk.library.maps.some(m=>m.title===title),'map did not reach the disk-backed library');
  const reopened=await open();
  const maps=await reopened.evaluate(()=>Zhijian.getDocument().maps);
  await reopened.close();
  console.log(title,'disk/reopen layouts', [disk.library.maps,maps].map(rows=>rows.find(m=>m.title===title)?.layout));
  for(const rows of [disk.library.maps,maps]){
   const created=rows.filter(m=>m.title===title);
   assert.equal(created.length,1);
   const m=created[0];
   assert.equal(m.layout,expected?.layout??'both',title+' layout');
   assert.equal(m.appearance?.nodeShape,expected?.appearance.nodeShape);
   assert.equal(m.appearance?.background,expected?.appearance.background);
   assert.deepEqual(m.levelStyles,expected?.levelStyles);
   assert.equal(Object.keys(m.nodes).length,1);
  }
  assert.deepEqual(disk.library.maps[0],initial.library.maps[0]);
 }
 return {store,publish,open,saved,initial};
}

// The original two-500 regression must hold a real writer *outside* the
// process that serves GETs. In-process waits are covered by style-document-lock.
async function withWriter(store,run){
 const writer=fork(fileURLToPath(new URL('./fixtures/hold-writer.mjs',import.meta.url)),[store.dir],
   {windowsHide:true,execArgv:[]});
 const exited=once(writer,'exit');
 const unlock=async()=>{
  if(writer.connected)writer.disconnect();
  assert.equal((await exited)[0],0);
 };
 try{
  const [signal]=await Promise.race([once(writer,'message'),exited]);
  assert.equal(signal,'locked');
  await fs.access(store.documentLock);
  await run(unlock);
 }finally{await unlock();}
}
async function prompt(p,title){
 await p.locator('#canvas').press('Control+k');
 await p.locator('#command-input').fill('新建空白导图');
 await p.locator('#command-input').press('Enter');
 await p.locator('#prompt-input').fill(title);
}
const create=p=>p.locator('#modal-actions .primary').click();
const choice=(p,key)=>p.locator('[data-new-map-style="'+key+'"]');
const fallback=p=>p.locator('#modal-body .qisi-new-map-fallback');
for(const warm of [false,true])test('two real 500s during a write, then latest B / '+(warm?'cached A':'fresh'),async t=>{
 const f=await fixture(t),control={},startRead=gate(),first=gate(),statuses=[];
 if(warm)await f.publish('a');
 else control.get=async route=>{await startRead.wait;return control.get(route);};
 const p=await f.open(control);
 if(warm)assert.equal((await p.evaluate(()=>QisiStyleDefaults.forNewMap())).layout,A.layout);
 await f.publish('b');
 const title=warm?'缓存端新图':'首次打开新图';
 await prompt(p,title);
 await withWriter(f.store,async unlock=>{
  control.get=async route=>{
   const response=await route.fetch();
   statuses.push(response.status());
   if(statuses.length===2)await unlock();
   await route.fulfill({response});
   first.release();
  };
  if(warm)await p.evaluate(()=>window.dispatchEvent(new Event('online')));
  else startRead.release();
  await first.wait;
  await create(p);
  await p.waitForFunction(()=>!document.getElementById('modal').open||document.querySelector('.qisi-new-map-fallback'));
 });
 console.log(title, statuses);
 assert.equal(await fallback(p).count(),0);
 await f.saved(p,title,B);
 assert.deepEqual(statuses.slice(0,3),[500,500,200]);
});

async function cachedReader(f,control){
 await f.publish('a');
 const p=await f.open(control);
 assert.equal((await p.evaluate(()=>QisiStyleDefaults.forNewMap())).layout,A.layout);
 await f.publish('b');
 return p;
}
async function unchanged(f,p,title){
 await fallback(p).waitFor();
 assert.match(await fallback(p).innerText(),/无法确认最新默认样式/);
 assert.equal(await p.locator('#prompt-input').inputValue(),title);
 assert.equal(await p.evaluate(()=>Zhijian.getDocument().maps.length),1);
 assert.equal(await p.evaluate(()=>Zhijian.getDocument().activeId),f.initial.library.activeId);
 assert.equal((await f.store.read()).diskVersion,f.initial.diskVersion);
 assert.equal(await choice(p,'retry').isEnabled(),true);
 assert.equal(await choice(p,'builtin').isEnabled(),true);
}
const abort=route=>route.abort('internetdisconnected');
test('a confirmed removal supersedes A without a warning; delayed success uses B exactly once',async t=>{
 const f=await fixture(t),control={},p=await cachedReader(f,control);
 await f.publish(null);
 await prompt(p,'主动清除默认');await create(p);
 await f.saved(p,'主动清除默认',null);assert.equal(await fallback(p).count(),0);
 await f.publish('b');
 const ready=gate(),resume=gate();
 control.get=async route=>{
  const response=await route.fetch();ready.release();
  await resume.wait;await route.fulfill({response});
 };
 await prompt(p,'延迟成功');await p.locator('#prompt-input').press('Enter');await ready.wait;
 await p.waitForTimeout(1300); // longer than the old silent-fallback deadline
 assert.equal(await p.locator('#prompt-input').inputValue(),'延迟成功');
 assert.equal(await p.evaluate(()=>Zhijian.getDocument().maps.length),2);
 assert.equal(await fallback(p).count(),0);
 await p.locator('#prompt-input').press('Enter');
 resume.release();
 await f.saved(p,'延迟成功',B);assert.equal(await fallback(p).count(),0);
});
test('fresh unavailable reader offers no invented cache, retains the title and retries with the edited name',async t=>{
 let reads=0;
 const f=await fixture(t),control={get:route=>{reads++;return abort(route);}};
 await f.publish('b');const p=await f.open(control);
 const title='未确认时的输入';await prompt(p,title);await create(p);await unchanged(f,p,title);
 assert.equal(await choice(p,'cached').count(),0);
 assert.ok(reads>=2&&reads<=5,'bounded reads including initial refresh');
 await p.locator('#prompt-input').fill('重试时保留新名字');
 control.get=null;await choice(p,'retry').click();
 await f.saved(p,'重试时保留新名字',B);
 assert.equal((await f.store.read()).library.maps.length,2);
});
test('a newer broadcast invalidates an older successful reply still in flight',async t=>{
 const f=await fixture(t),control={events:true};
 await f.publish('a');const p=await f.open(control);
 assert.equal((await p.evaluate(()=>QisiStyleDefaults.forNewMap())).layout,A.layout);
 await p.evaluate(()=>{window.styleSeen=false;__qisiHostV2.styles.subscribe(()=>{window.styleSeen=true;});});
 const ready=gate(),resume=gate();
 control.get=async route=>{
  const response=await route.fetch();ready.release();await resume.wait;await route.fulfill({response});
 };
 await prompt(p,'迟到的旧样式');await create(p);await ready.wait;
 try{
  control.get=null;await f.publish('b');await p.waitForFunction(()=>window.styleSeen);
 }finally{resume.release();}
 await f.saved(p,'迟到的旧样式',B);assert.equal(await fallback(p).count(),0);
});
test('full browser disconnect: opt into the named A snapshot, edit offline, reconnect and create B',async t=>{
 const f=await fixture(t),control={},p=await cachedReader(f,control);
 const title='离线主动使用 A';
 await p.context().setOffline(true);
 try{
  await prompt(p,title);await create(p);await unchanged(f,p,title);
  assert.match(await fallback(p).innerText(),/旧样式 A.*可能已过期/);
  await choice(p,'cached').click();
  await p.waitForFunction(()=>Zhijian.getDocument().maps.length===2);
  const m=await p.evaluate(()=>Zhijian.getDocument().maps.at(-1));
  assert.equal(m.layout,'left');assert.deepEqual(m.levelStyles,A.levelStyles);
  await p.locator('#qisi-disk-pill.is-error').waitFor();
  assert.equal((await f.store.read()).library.maps.length,1);
 }finally{await p.context().setOffline(false);}
 await f.saved(p,title,A);
 await prompt(p,'恢复后沿用 B');await create(p);await f.saved(p,'恢复后沿用 B',B);
 const data=await f.store.read();
 assert.equal(data.library.maps.find(m=>m.title===title).layout,A.layout);
 assert.equal((await f.store.styles(data.library.libraryId)).state.defaultId,'b');
});
test('expired replies cannot overwrite an explicit built-in choice or create another map',async t=>{
 const f=await fixture(t),control={},p=await cachedReader(f,control);
 const resume=gate();let requests=0,returned=0;
 control.get=async route=>{
  requests++;const response=await route.fetch();
  await resume.wait;await route.fulfill({response});returned++;
 };
 const title='只为这张图使用内置';
 try{
  await prompt(p,title);await create(p);await unchanged(f,p,title);
  assert.ok(requests>=1&&requests<=4);
  assert.equal(await choice(p,'cached').isVisible(),true);
  await choice(p,'retry').click();
  await choice(p,'builtin').click();
  await p.waitForFunction(()=>Zhijian.getDocument().maps.length===2);
 }finally{control.get=null;resume.release();}
 await f.saved(p,title,null);
 assert.equal(returned,requests);
 assert.equal((await f.store.read()).library.maps.length,2);
 assert.equal((await p.evaluate(()=>QisiStyleDefaults.forNewMap())).layout,B.layout);
});
test('cancelling a pending read leaves the next dialog and the original map untouched',async t=>{
 const f=await fixture(t),control={},p=await cachedReader(f,control);
 const ready=gate(),resume=gate(),done=gate();
 control.get=async route=>{
  const response=await route.fetch();ready.release();await resume.wait;
  await route.fulfill({response});done.release();
 };
 await prompt(p,'取消这个名字');await create(p);await ready.wait;
 await p.locator('#modal-actions button:not(.primary)').click();
 await prompt(p,'保留这个名字');
 control.get=null;resume.release();await done.wait;
 await p.evaluate(()=>QisiStyleDefaults.forNewMap());
 assert.equal(await p.locator('#prompt-input').inputValue(),'保留这个名字');
 assert.equal((await f.store.read()).diskVersion,f.initial.diskVersion);
 await create(p);await f.saved(p,'保留这个名字',B);
 assert.equal((await f.store.read()).library.maps.length,2);
});
test('failed style lookup does not take over import or rename',async t=>{
 const f=await fixture(t),control={get:abort},p=await f.open(control);
 await prompt(p,'取消的空白图');await create(p);await fallback(p).waitFor();
 await p.keyboard.press('Escape');await p.locator('#modal[open]').waitFor({state:'detached'});
 const imported=model.Core.newMap('导入原文');
 Object.assign(imported,{layout:A.layout,appearance:A.appearance,levelStyles:A.levelStyles});
 await p.locator('#import-input').setInputFiles({name:'synthetic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(imported))});
 await p.getByRole('button',{name:'合并导入'}).click();
 await f.saved(p,'导入原文',A);
 await p.locator('#document-title').click();await p.locator('#prompt-input').fill('重新命名');
 await p.locator('#prompt-input').press('Enter');await f.saved(p,'重新命名',A);
 assert.equal(await fallback(p).count(),0);
});
test('standalone offline editor still uses its local template, without contacting a host',async()=>{
 const p=await browser.newPage({offline:true,serviceWorkers:'block'});p.setDefaultTimeout(12000);
 const network=[];
 try{
  await p.route(/^https?:/,route=>{network.push(route.request().url());return route.abort();});
  await p.goto(pathToFileURL(html).href);
  await p.evaluate(item=>{
   localStorage.setItem('zhijian:v1:'+Zhijian.getDocument().libraryId+':style-templates-v2',
    JSON.stringify({items:[item],defaultId:item.id}));
  },A);
  await p.reload();await prompt(p,'本地空白图');await create(p);
  await p.waitForFunction(()=>Zhijian.getDocument().maps.some(m=>m.title==='本地空白图'));
  assert.equal(await fallback(p).count(),0);
  assert.equal(await p.evaluate(()=>Zhijian.getDocument().maps.at(-1).layout),'left');
  assert.deepEqual(network,[]);
 }finally{await p.close();}
});
