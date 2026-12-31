// First edit uses the render-time verified disk version and the server CAS.
// A preflight full-library GET must not delay a write; stale versions still conflict.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {start} from '../local/server.mjs';
import {Library} from '../local/library.mjs';
import {createHash,randomUUID} from 'node:crypto';
import build from '../v2/build.cjs';

const parent=path.resolve(process.env.QISI_TEST_TMP||os.tmpdir());
await fs.mkdir(parent,{recursive:true});
const root=await fs.mkdtemp(path.join(parent,'qisi-save-path-'));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
let app,browser,context,browserServer;
try {
  const seed=build.data();
  seed.libraryId='save-path-'+randomUUID().replaceAll('-','');
  seed.revision='save-path-seed';
  for(let i=1;i<4;i++)seed.maps.push({...structuredClone(seed.maps[0]),id:'save-path-map-'+i});
  const store=new Library(path.join(root,'maps'));
  const initial=await store.init(seed);
  const originals=new Map();
  for(const [id,row] of initial.files) originals.set(id,{name:row.name,hash:hash(await fs.readFile(path.join(root,'maps',row.name)))});
  const map=seed.maps[0],target='organize-1',expected='持久确认路径回归';
  app=await start({port:0,dataDir:root,updates:false});
  const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH||'playwright');
  browserServer=await chromium.launchServer({headless:true,executablePath:process.env.BROWSER_PATH||undefined,
    args:['--disable-background-networking','--proxy-server=http://127.0.0.1:0']});
  browser=await chromium.connect(browserServer.wsEndpoint());
  context=await browser.newContext({serviceWorkers:'block',viewport:{width:1360,height:840}});
  await context.route(url=>url.origin!==app.origin,url=>url.abort());
  await context.addInitScript(()=>{
    window.__libraryFetches=[];
    const original=window.fetch;
    window.fetch=function(input,options){
      if(String(input).endsWith('/api/qisi/library'))window.__libraryFetches.push({
        method:options?.method||'GET',stack:new Error().stack
      });
      return original.call(this,input,options);
    };
  });
  const page=await context.newPage();
  page.setDefaultTimeout(15000);
  const libraryRequests=[];
  let editingProbe=false,versionChecksDuringEdit=0;
  page.on('request',request=>{
    if(request.url()===app.origin+'/api/qisi/library')libraryRequests.push(request.method());
    if(editingProbe&&request.url()===app.origin+'/api/qisi/version')versionChecksDuringEdit++;
  });
  await page.goto(app.origin+'/');
  await page.waitForFunction(()=>!!window.QisiApp&&!!window.__qisiHostV2);
  await page.locator('.map-node[data-id="'+target+'"]').waitFor();
  await page.evaluate(()=>{
    window.__savePathEditorBudgetCalls=0;
    const budget=window.ZContent.budget;
    window.ZContent.budget=function(...args){
      if(new Error().stack.includes('commit'))window.__savePathEditorBudgetCalls++;
      return budget.apply(this,args);
    };
    window.__savePathValidationCalls=0;
    const validate=window.ZCore.validateLibrary;
    window.ZCore.validateLibrary=function(...args){
      window.__savePathValidationCalls++;
      return validate.apply(this,args);
    };
  });
  await page.evaluate(()=>{
    const mark=window.__savePath={started:false,busy:false,ack:false};
    const pill=document.getElementById('qisi-disk-pill');
    new MutationObserver(()=>{
      if(!mark.started||mark.ack)return;
      if(pill.getAttribute('aria-busy')==='true')mark.busy=true;
      else if(mark.busy&&pill.textContent.includes('硬盘直存'))mark.ack=true;
    }).observe(pill,{attributes:true,subtree:true,childList:true});
    document.addEventListener('keydown',event=>{
      if(event.target.id==='inline-editor'&&event.key==='Enter')mark.started=true;
    },true);
  });
  await page.locator('.map-node[data-id="'+target+'"]').dblclick();
  editingProbe=true;
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(80);
  assert.equal(versionChecksDuringEdit,0,'background version checks must yield while an editor is active');
  await page.locator('#inline-editor').fill(expected);
  await page.locator('#inline-editor').press('Enter');
  editingProbe=false;
  await page.waitForFunction(()=>window.__savePath.ack&&!Zhijian.getState().dirty);

  const fetches=await page.evaluate(()=>window.__libraryFetches);
  assert.equal(libraryRequests[0],'PUT','the verified version should go straight to the server CAS: '+
    libraryRequests.join(',')+' '+JSON.stringify(fetches));
  assert.equal(await page.evaluate(()=>window.__savePathEditorBudgetCalls),0,
    'a title-only edit must not rescan attachments in every map');
  const validationCalls=await page.evaluate(()=>window.__savePathValidationCalls);
  assert(validationCalls<=10,'repeated validation of an unchanged snapshot should be bounded: '+validationCalls);
  const current=await store.read();
  assert.equal(current.library.maps.length,4);
  assert.equal(current.library.maps[0].nodes[target].title,expected);
  for(const [id,original] of originals)if(id!==map.id){
    const saved=current.files.get(id);
    assert.equal(saved.name,original.name);
    assert.equal(hash(await fs.readFile(path.join(root,'maps',saved.name))),original.hash);
  }
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(root,'maps','_meta','before-save.zhijian.json'),'utf8')),
    initial.library,'full pre-save backup remains complete');
  await page.reload();
  await page.locator('.map-node[data-id="'+target+'"]').filter({hasText:expected}).waitFor();
  assert.deepEqual(await page.evaluate(()=>[Zhijian.getDocument().maps.length,
    Zhijian.getDocument().maps[0].nodes['organize-1'].title]),[4,expected]);
  const poll=await (await fetch(app.origin+'/api/qisi/version')).json();
  assert.deepEqual(poll,{libraryId:seed.libraryId,diskVersion:current.diskVersion,
    activeId:current.library.activeId,mapCount:4});
  // A misplaced recovery record must not become valid on its second lookup.
  const foreign=structuredClone(current.library);
  foreign.libraryId='unrelated-library';
  foreign.maps[0].nodes[target].title='unrelated-private-title';
  const key='zhijian:v1:'+seed.libraryId+':draft:v1:wrong-library';
  const record=JSON.stringify({v2:true,seq:1,at:Date.now(),key,ids:[map.id],shared:[],
    text:JSON.stringify(foreign),extras:'',removed:[]});
  await page.evaluate(([k,v])=>localStorage.setItem(k,v),[key,record]);
  await page.reload();
  for(let n=0;n<2;n++){
    await page.locator('#qisi-drafts-btn').click();
    const dialog=page.locator('#qisi-drafts-dialog');
    await dialog.locator('section').first().waitFor();
    assert.match(await dialog.innerText(),/无法核对/);
    assert(!(await dialog.innerText()).includes('unrelated-private-title'));
    assert.equal(await dialog.locator('[data-restore-draft]').count(),0);
    await dialog.getByRole('button',{name:'关闭',exact:true}).click();
    await dialog.waitFor({state:'detached'});
  }
  assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),record);
  assert.deepEqual((await store.read()).library,current.library);
  console.log('PASS: version fields and repeat verification of wrong-library recovery');
  console.log('PASS: direct versioned write, real receipt, full backup, unchanged files and reopen',libraryRequests);
} finally {
  await context?.close();
  if(browserServer){
    const process=browserServer.process();
    let timer;
    const closed=browserServer.close().catch(()=>{});
    await Promise.race([closed,new Promise(resolve=>{
      timer=setTimeout(()=>{process?.kill();resolve();},5000);
    })]);
    clearTimeout(timer);
  }
  await browser?.close().catch(()=>{});
  await app?.close();
  assert.equal(path.dirname(root),parent);
  await fs.rm(root,{recursive:true,force:true});
}
