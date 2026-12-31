// End-to-end regression against the built editor. Only the first PUT response
// is held in the delayed case. The host still verifies and writes every request.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {Library} from '../local/library.mjs';
import {start} from '../local/server.mjs';
import R from '../src/reuse.js';
import model from '../local/model.cjs';
import editor from './d-s2-editor.cjs';

const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH||'playwright');
const root=fileURLToPath(new URL('../.tmp',import.meta.url));
let browser;
before(async()=>{
 assert.ok(editor()===await fs.readFile(new URL('../qisi.html',import.meta.url),'utf8'),'Build the isolated candidate first');
 await fs.mkdir(root,{recursive:true});
 browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH,args:['--disable-background-networking']});
});
after(async()=>{await browser?.close();});
const button=(p,key)=>p.locator('[data-qisi-style="'+key+'"]');
async function open(server,errors){
 const p=await browser.newPage({viewport:{width:1360,height:860},serviceWorkers:'block'});
 p.setDefaultTimeout(12000);
 p.on('pageerror',e=>errors.push(e.message));
 await p.route('**/*',route=>{
  const u=new URL(route.request().url());
  return u.origin===server.origin&&u.pathname!=='/api/qisi/open-maps-folder'?route.continue():route.abort();
 });
 await p.goto(server.origin+'/');
 await p.waitForFunction(()=>window.Zhijian&&window.QisiApp);
 if(await p.evaluate(()=>Zhijian.getState().inspectorCollapsed))await p.locator('#canvas').press('B');
 await p.locator('[data-inspector-tab="diagram"]').click();
 await button(p,'save').waitFor();
 await p.evaluate(()=>QisiStyleDefaults.forNewMap());
 return p;
}
async function run(mode,reverse=false){
 const dir=await fs.mkdtemp(path.join(root,'d-style-race-'));
 const store=new Library(path.join(dir,'maps'));
 const map=model.Core.newMap('合成导图');
 map.layout='left';map.appearance={nodeShape:'ellipse'};
 map.levelStyles={first:{fontSize:23,fontItalic:false}};
 const library=R.library(map);library.revision='initial';
 const initial=await store.init(library);
 let server,p,other,release,reply;
 const requests=[],errors=[];
 try{
  server=await start({dataDir:dir,port:0,updates:false});
  p=await open(server,errors);
  const url=server.origin+'/api/qisi/styles';
  p.on('request',req=>{if(req.url()===url&&req.method()==='PUT')requests.push(req.postDataJSON());});
  if(mode==='delayed'){
   const gate=new Promise(ok=>{release=ok;});
   let received;
   reply=new Promise(ok=>{received=ok;});
   let held=false;
   await p.route(url,async route=>{
    if(held||route.request().method()!=='PUT')return route.continue();
    held=true;
    const response=await route.fetch();
    received(response.status());
    await gate;
    await route.fulfill({response});
   });
  }
  const [first,second]=reverse?['default','save']:['save','default'];
  await button(p,first).click();
  if(reply){
   assert.equal(await reply,200);
   assert.equal((await store.styles(library.libraryId)).state.items.length,1);
   assert.equal(await p.locator('#qisi-style-template-select option').count(),1,'the first save is on disk but not yet visible');
  }
  if(mode==='confirmed')await p.waitForFunction(()=>document.querySelector('#qisi-style-template-select').options.length===2&&
   !document.querySelector('.qisi-style-writes'));
  await button(p,second).click();
  release?.();
  await p.evaluate(()=>QisiStyleDefaults.forNewMap());
  await p.waitForFunction(()=>document.querySelector('#qisi-style-template-select').options.length>=2&&
   !document.querySelector('.qisi-style-writes'));
  const saved=await store.styles(library.libraryId),s=saved.state;
  const firstId=requests[0].state.items[0].id;
  const expected=reverse&&mode==='confirmed'?2:1;
  console.log(mode,first+'→'+second,'items='+s.items.length,'defaultIsFirst='+(s.defaultId===firstId),'puts='+requests.length);
  assert.equal(s.items.length,expected,'Unexpected number of persisted themes');
  assert.equal(s.defaultId,firstId,'The click must target the original save ID');
  assert.equal(await button(p,'default').getAttribute('aria-pressed'),String(expected===1));
  if(expected===2){
   assert.notEqual(s.items[1].id,firstId);
   assert.equal(await p.locator('#qisi-style-template-select').inputValue(),s.items[1].id);
  }
  assert.equal(s.defaultResolved,true);
  assert.equal(s.items[0].id,firstId);
  assert.deepEqual(s.items[0].levelStyles,map.levelStyles);
  assert.equal((await store.read()).diskVersion,initial.diskVersion);
  other=await open(server,errors);
  const result=await other.evaluate(()=>QisiStyleDefaults.forNewMap());
  assert.deepEqual(result,{layout:'left',appearance:s.items[0].appearance,levelStyles:map.levelStyles});
  assert.deepEqual(await store.styles(library.libraryId),saved);
  assert.deepEqual(errors,[]);
 }finally{
  release?.();await other?.close();await p?.close();await server?.close();
  assert.equal(path.dirname(dir),root);await fs.rm(dir,{recursive:true,force:true});
 }
}
for(const mode of ['delayed','normal','confirmed']){
 test('save then default / '+mode,{timeout:60000},()=>run(mode));
}
test('default then save while implicit save is pending',{timeout:60000},()=>run('delayed',true));
test('explicit copy after confirmed default stays separate',{timeout:60000},()=>run('confirmed',true));
