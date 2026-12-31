// Hold only the autosave timer. Both clicks must see the same dirty flag.
// View-only changes can export the saved content, actual edits must never be omitted.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtemp,readFile,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {start} from '../local/server.mjs';
import {fixture,inventory} from './s3-fixture.mjs';
import {decodeTransfer} from '../tools/migrate-library.mjs';
import model from '../local/model.cjs';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH||'playwright');
const root=await realpath(tmpdir()),dir=await mkdtemp(path.join(root,'qisi-export-'));
let browser,host,browserServer;
try{
 const f=await fixture(path.join(dir,'source'));
 host=await start({port:0,dataDir:path.join(dir,'source'),updates:false});
 assert(![4380,4393,47831].includes(+new URL(host.origin).port));
 browserServer=await chromium.launchServer({headless:true,executablePath:process.env.BROWSER_PATH||undefined,
  args:['--disable-background-networking','--proxy-server=http://127.0.0.1:0']});
 browser=await chromium.connect(browserServer.wsEndpoint());
 const p=await browser.newPage({acceptDownloads:true,serviceWorkers:'block'});
 const errors=[],downloads=[],writes=[];
 p.setDefaultTimeout(10000);
 p.on('pageerror',e=>errors.push(e.message));
 p.on('download',d=>downloads.push(d));
 p.on('request',q=>{if(q.method()==='PUT')writes.push(q.url())});
 await p.goto(host.origin+'/');
 await p.locator('.map-node').first().waitFor();
 const idle=()=>p.waitForFunction(()=>!Zhijian.getState().dirty&&document.querySelector('#qisi-disk-pill[aria-busy=false]')?.textContent.includes('硬盘直存'));
 await idle();
 const before=await f.store.read(),files=await inventory(f.dir);
 await p.evaluate(()=>{
  const timer=window.setTimeout;
  window.setTimeout=function(cb,ms,...args){
   if(cb.name==='saveLocal'&&ms===350){
    const id=timer(cb,60000,...args);
    window.releaseSave=()=>{clearTimeout(id);window.setTimeout=timer;cb(...args);};
    return id;
   }
   return timer(cb,ms,...args);
  };
 });
 const waitForHeld=()=>p.waitForFunction(()=>window.releaseSave&&Zhijian.getState().dirty);
 const button=t=>p.locator('#popup-menu [role=menuitem]').filter({hasText:t}).first();
 const exportAll=async()=>{
  await p.locator('#app-menu-button').click();
  await button('导出与备份').click();
  assert(await p.evaluate(()=>Zhijian.getState().dirty));
  await button('下载整库迁移包').click();
 };
 const warning=p.locator('.toast.error').filter({hasText:'请等待改动保存'});
 await p.locator('#canvas').press('Control+0');await waitForHeld();
 const first=Promise.race([
  p.waitForEvent('download').then(()=>true),
  warning.waitFor().then(()=>false)
 ]);
 await exportAll();
 assert(await first,'viewport alone incorrectly blocked the download');
 assert.equal(downloads.length,1);
 const file=path.join(dir,'view.qisi-library.json');
 await downloads[0].saveAs(file);
 const body=decodeTransfer(await readFile(file));
 assert.deepEqual(body.library,before.library);
 assert.deepEqual(await inventory(f.dir),files);
 assert.equal(writes.length,0);
 console.log('PASS held view change exported seven saved maps with all metadata and no writes');
 const node=p.locator('.map-node[data-id="'+f.first+'"]');
 await node.locator('.node-title').first().click();
 await p.locator('#canvas').press('F2');
 const ed=p.locator('#inline-editor'),text='未保存的实际修改';
 await ed.fill(text);await ed.press('Enter');await waitForHeld();
 assert.equal(await p.evaluate(id=>Zhijian.getDocument().maps[0].nodes[id].title,f.first),text);
 await exportAll();await warning.waitFor();
 assert.equal(downloads.length,1);
 assert.deepEqual(await inventory(f.dir),files);
 assert.equal(writes.length,0);
 await p.evaluate(()=>window.releaseSave());await idle();
 const after=model.Content.unpack((await f.store.read()).library);
 assert.equal(after.maps[0].nodes[f.first].title,text);
 assert.deepEqual(after.maps.slice(1),model.Content.unpack(before.library).maps.slice(1));
 assert.equal(writes.length,1);assert.equal(downloads.length,1);
 assert.deepEqual(errors,[]);
 console.log('PASS unsaved title blocked download, subsequently persisted and retained the six peers');
}finally{
 await browser?.close().catch(()=>{});
 if(browserServer){
  const child=browserServer.process();let timer;
  await Promise.race([browserServer.close().catch(()=>{}),new Promise(r=>{timer=setTimeout(()=>{child?.kill();r()},5000)})]);
  clearTimeout(timer);
 }
 await host?.close();
 assert.equal(path.dirname(dir),root);assert.match(path.basename(dir),/^qisi-export-[a-zA-Z0-9]{6}$/);
 await rm(dir,{recursive:true,force:true,maxRetries:4});
}
