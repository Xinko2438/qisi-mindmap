// Exercise the injected API in two independent, temporary browser profiles.
// No production launcher, native host, update feed or existing user data.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {createRequire} from 'node:module';
import {start} from '../local/server.mjs';
import {Library} from '../local/library.mjs';
import build from '../v2/build.cjs';
const tmp=path.resolve(process.env.QISI_TEST_TMP||fileURLToPath(new URL('../.tmp',import.meta.url)));
await fs.mkdir(tmp,{recursive:true});
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH||'playwright');
const root=await fs.mkdtemp(path.join(tmp,'transport-'));
let app,browser,browserServer;
try {
  const legacy=build.data();
  legacy.revision='legacy';
  legacy.maps[0].nodes['organize-2'].note='L'.repeat(100001);
  await new Library(path.join(root,'maps')).init(legacy);
  app=await start({port:0,dataDir:root,updates:false});
  browserServer=await chromium.launchServer({headless:true,executablePath:process.env.BROWSER_PATH||undefined,
    args:['--disable-background-networking','--proxy-server=http://127.0.0.1:0']});
  browser=await chromium.connect(browserServer.wsEndpoint());
  const errors=[];
  async function open() {
    const context=await browser.newContext({serviceWorkers:'block'});
    await context.route('**/*',route=>{
      const url=new URL(route.request().url());
      return url.origin===app.origin && !url.pathname.endsWith('open-maps-folder')?route.continue():route.abort();
    });
    const page=await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(app.origin+'/');
    await page.evaluate(()=>{
      const {documents,styles}=window.__qisiHostV2;
      window.signals={docs:[],styles:[]};
      documents.subscribe(v=>signals.docs.push(v.diskVersion));
      styles.subscribe(v=>signals.styles.push(v.version));
    });
    return page;
  }
  const a=await open(),b=await open();
  const pkg=JSON.parse(await fs.readFile(new URL('../package.json',import.meta.url),'utf8'));
  assert.equal(await a.evaluate(()=>QisiApp.version),pkg.version);
  assert.equal(await a.evaluate(()=>window.Zhijian.getDocument().maps[0].nodes['organize-2'].note.length),100001);
  const op=await a.evaluate(async()=>{
    const {documents}=window.__qisiHostV2;
    const {libraryText,diskVersion,libraryId}=await documents.read();
    const lib=JSON.parse(libraryText);
    lib.maps[0].nodes['organize-1'].title='transport-edit';
    lib.revision=crypto.randomUUID();
    return {libraryId,opId:crypto.randomUUID(),baseVersion:diskVersion,libraryText:JSON.stringify(lib),
      putIds:[lib.maps[0].id],deleteIds:[],shared:[]};
  });
  const commit=req=>window.__qisiHostV2.documents.commit(req);
  const written=await a.evaluate(commit,op);
  assert.equal(written.status,'applied');
  await b.waitForFunction(v=>signals.docs.includes(v),written.diskVersion);
  assert.equal((await b.evaluate(id=>window.__qisiHostV2.documents.receipt(id),op.opId)).diskVersion,written.diskVersion);
  assert.equal((await a.evaluate(commit,op)).status,'duplicate');
  assert.equal((await b.evaluate(commit,{...op,opId:'different'})).status,'conflict');
  const style=await b.evaluate(async()=>{
    const {styles}=window.__qisiHostV2;
    const {libraryId,version,state}=await styles.read();
    state.items.push({id:'example',name:'example',kind:'theme',layout:'right',appearance:{nodeShape:'ellipse'}});
    state.defaultId='example';
    return styles.commit({libraryId,baseVersion:version,state,opId:'styleop-test'});
  });
  assert.equal(style.status,'applied');
  await a.waitForFunction(v=>signals.styles.includes(v),style.version);
  assert.equal((await a.evaluate(()=>window.__qisiHostV2.styles.read())).state.defaultId,'example');
  const actual=await b.evaluate(()=>window.__qisiHostV2.documents.read());
  assert.equal(JSON.parse(actual.libraryText).maps[0].nodes['organize-1'].title,'transport-edit');
  assert.equal(actual.diskVersion,written.diskVersion);
  assert.equal(JSON.parse(actual.libraryText).maps[0].nodes['organize-2'].note.length,100001);
  // Exercise C's actual blank-map command after D refreshes the shared default.
  // Wait for the asynchronous command and the peer's rendered document.
  await a.locator('#canvas').press('Control+k');
  await a.locator('#command-input').fill('新建空白导图');
  await a.locator('#command-input').press('Enter');
  await a.locator('#prompt-input').fill('host-check');
  await a.locator('#modal-actions button.primary').click();
  for(const page of [a,b]) {
    await page.waitForFunction(()=>Zhijian.getDocument().maps.some(m=>m.title==='host-check'));
  }
  const saved=JSON.parse((await b.evaluate(()=>window.__qisiHostV2.documents.read())).libraryText);
  const created=saved.maps.find(m=>m.title==='host-check');
  assert.equal(created.layout,'right');
  assert.equal(created.appearance.nodeShape,'ellipse');
  assert.equal(Object.keys(created.nodes).length,1);
  assert.equal(saved.maps[0].nodes['organize-2'].note.length,100001);
  assert.deepEqual(saved.maps[0].appearance,legacy.maps[0].appearance);
  // Save the actual original canvas as another template, without changing
  // the default. Then choose it and check the other window after reload.
  if (await b.evaluate(()=>Zhijian.getState().inspectorCollapsed)) await b.locator('#canvas').press('B');
  await b.locator('[data-inspector-tab="diagram"]').click();
  await b.locator('[data-qisi-style="save"]').click();
  await b.waitForFunction(async()=> (await __qisiHostV2.styles.read()).state.items.length===2);
  assert.equal((await b.evaluate(()=>__qisiHostV2.styles.read())).state.defaultId,'example');
  await b.locator('[data-qisi-style="default"]').click();
  await b.waitForFunction(async()=> (await __qisiHostV2.styles.read()).state.defaultId!=='example');
  await a.reload();
  const chosen=await a.evaluate(()=>QisiStyleDefaults.forNewMap());
  assert.deepEqual(chosen.appearance,legacy.maps[0].appearance);
  assert.deepEqual(errors,[]);
  console.log('PASS: two contexts, local documents + styles, SSE, receipts, replay, conflict');
} finally {
  for (const context of browser?.contexts()||[]) await context.close();
  await browser?.close();
  if(browserServer){
    const child=browserServer.process();
    let timer;
    const closed=browserServer.close().catch(()=>{});
    await Promise.race([closed,new Promise(resolve=>{timer=setTimeout(()=>{child?.kill();resolve();},5000);})]);
    clearTimeout(timer);
  }
  await app?.close();
  assert.equal(path.dirname(root),tmp);
  await fs.rm(root,{recursive:true,force:true});
}
