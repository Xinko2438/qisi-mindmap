// npm run test:drafts [case] — fresh, temporary library and headless Chromium.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import os from 'node:os';
import {start} from '../local/server.mjs';
import {Library} from '../local/library.mjs';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {setTimeout as pause} from 'node:timers/promises';
function deferred() {
 let resolve, reject;
 const promise=new Promise((yes,no)=>{resolve=yes;reject=no});
 return {promise,resolve,reject};
}
const plans = ['race','lost-queued','conflict','input','offline','offline-close','native-reload','undo','background','add','view','blocked','quota','same-revision','large','view-draft','preview'];
const require = createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_PATH || 'playwright');
const selected=process.argv.length>2?process.argv.slice(2):plans;
const browserServer=await chromium.launchServer({executablePath:process.env.BROWSER_PATH || undefined,headless:true,
  args:['--disable-background-networking','--proxy-server=http://127.0.0.1:0']});
const browser=await chromium.connect(browserServer.wsEndpoint());
try {
  for(const plan of selected) {
    assert(plans.includes(plan));
    console.log('CASE',plan);
    await runPlan(plan);
  }
} finally {
  await browser.close().catch(()=>{});
  const child=browserServer.process();
  let timer;
  const closed=browserServer.close().catch(()=>{});
  await Promise.race([closed,new Promise(resolve=>{timer=setTimeout(()=>{child?.kill();resolve();},5000);})]);
  clearTimeout(timer);
}
async function runPlan(plan) {
const {library,fromSpec}=require('../src/reuse.js');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'qisi-isolated-'));
const sha=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const data=library(fromSpec({title:'synthetic',children:['base']}));
if (plan==='large') {
  const large=fromSpec({title:'large companion',children:Array.from({length:60},(_,i)=>'note-'+i)});
  for(const child of large.nodes[large.rootId].children) large.nodes[child].note='x'.repeat(95000);
  data.maps.push(large);
}
Object.assign(data,{libraryId:'qisi-tests',revision:'rev1',writer:'fixture'});
const m=data.maps[0],id=m.id,n=m.nodes[m.rootId].children[0];
m.view={x:760,y:370,k:1};
const maps=path.join(root,'maps');
// Bootstrap in an empty isolated directory. The old anonymous whole-library PUT is forbidden.
await new Library(maps).init(data);
const app=await start({port:0,dataDir:root});
const mapFile=path.join(maps,'map-'+id+'.qisi.json');
let port,ctx,origin,url,version;
const results=[],errors=[];
const log=(label,obj)=>{results.push({label,...obj});console.log(label,JSON.stringify(obj));};
const limit=(p,msg)=>{let timer;return Promise.race([p,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('timeout '+msg)),16000)})]).finally(()=>clearTimeout(timer))};
const get=async u=>{const res=await fetch(u,{redirect:'error',signal:AbortSignal.timeout(7500)});assert.equal(res.status,200);return res.json()};
const title=lib=>lib.maps.find(x=>x.id===id).nodes[n].title;
const current=async()=>{let s=await get(url);assert.equal(title(s.library),JSON.parse(fs.readFileSync(mapFile)).nodes[n].title);return s};
const node='.map-node[data-id="'+n+'"]';
const pill=p=>p.locator('#qisi-disk-pill');
const status=p=>pill(p).textContent();
const edit=async(p,t,submit=true)=>{await p.locator(node).dblclick();await p.locator('#inline-editor').fill(t);if(submit){await p.locator('#inline-editor').press('Enter');await p.locator(node).filter({hasText:t}).waitFor()}};
const doc=p=>p.evaluate(()=>window.Zhijian.getDocument());
const ready=async p=>{await p.locator('#qisi-disk-pill').waitFor({state:'attached'});await p.locator(node).waitFor();await p.waitForFunction(()=>!!window.QisiApp)};
const open=async()=>{const p=await ctx.newPage();await p.goto(origin+'/qisi');await ready(p);assert.equal(title(await doc(p)),title((await current()).library));return p};
const isPut=r=>r.url()===url&&r.method()==='PUT';
const save=p=>p.waitForResponse(r=>isPut(r.request()));
async function nextPut(p,handle) {
 let intercepted=false;
 await p.route(url,async route=>{
   if(intercepted || !isPut(route.request()))return route.fallback();
   intercepted=true;
   await handle(route);
 });
}
const commit=async(p,t)=>{const [res]=await Promise.all([save(p),edit(p,t)]);assert.equal(res.status(),200);const s=await res.json();await pill(p).filter({hasText:'\u786c\u76d8\u76f4\u5b58'}).waitFor({state:'attached'});assert.equal(title((await current()).library),t);return s};
const poll=async p=>{
 // v2 serializes reads with pending writes. Ask the actual editor to reconcile
 // and read the server's advertised version independently, even during an ACK.
 await p.evaluate(()=>window.dispatchEvent(new Event('focus')));
 const v=(await get(version)).diskVersion;await pause(120);return v;
};
const dirtyDone=p=>p.waitForFunction(()=>!window.Zhijian.getState().dirty);
const conflict=p=>p.locator('#qisi-disk-pill.is-conflict').waitFor();
const counts=new WeakMap();
const refresh=async(p,accept,key='Control+r')=>{
 const dialogs=[];const handle=async d=>{dialogs.push([d.type(),d.message().slice(0,74)]);await(accept?d.accept():d.dismiss())};
 p.on('dialog',handle);
 try{
 const before=counts.get(p).nav;
 if(accept){await Promise.all([p.waitForEvent('load'),p.keyboard.press(key)]);await ready(p)}
 else{await p.keyboard.press(key);await pause(120)}
 assert.equal(counts.get(p).nav-before,accept?1:0);
 return dialogs
 }finally{p.off('dialog',handle)}
};
const add=async key=>{const extra=fromSpec({title:key,children:['other-node']});extra.view={x:760,y:370,k:1};const file=path.join(maps,key+'__'+extra.id+'.qisi.json');fs.writeFileSync(file,JSON.stringify(extra),{flag:'wx'});const hash=sha(file);const s=await current();assert(s.library.maps.some(x=>x.id===extra.id));return{file,hash,extra,version:s.diskVersion}};
try{
 origin=app.origin;port=Number(new URL(origin).port);
 url=origin+'/api/qisi/library';version=origin+'/api/qisi/version';
 const base=await get(url);
 assert.equal(base.libraryId,data.libraryId);
 assert.deepEqual(base.library.maps,data.maps);
 ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:1440,height:900}});ctx.setDefaultTimeout(18000);ctx.setDefaultNavigationTimeout(15000);
 ctx.on('page',p=>{const x={nav:0,put:0,beacon:0};counts.set(p,x);p.on('pageerror',e=>errors.push(e.message));p.on('request',r=>{if(r.isNavigationRequest())x.nav++;if(isPut(r))x.put++;if(r.url().includes('library-beacon'))x.beacon++})});
 await ctx.route(u=>u.origin!==origin,r=>{errors.push('blocked foreign request');return r.abort()});

 const idle=p=>p.waitForFunction(()=>document.querySelector('#qisi-disk-pill').textContent.includes('\u786c\u76d8\u76f4\u5b58'));
 const recover=async (p,expected,original)=>{
  await ready(p);const button=p.locator('#qisi-drafts-btn');await button.waitFor();
  const diskBefore=await current();assert.equal(title(diskBefore.library),original);
  const hashes=new Map(fs.readdirSync(maps).filter(f=>f.endsWith('.qisi.json')).map(f=>[f,sha(path.join(maps,f))]));
  await button.click();const copy=p.locator('[data-restore-draft]').first();
  await copy.click();
  await p.locator(node).filter({hasText:expected}).waitFor();await idle(p);
  const diskAfter=await current();
  const copyId=(await doc(p)).activeId;
  assert.notEqual(copyId,id);
  assert.equal(diskAfter.library.maps.find(x=>x.id===copyId).nodes[n].title,expected);
  assert.equal(title(diskAfter.library),original);
  assert.equal(diskAfter.mapCount,diskBefore.mapCount+1);
  for(const [name,hash] of hashes)assert.equal(sha(path.join(maps,name)),hash,name);
  await button.waitFor({state:'hidden'});
  await p.reload();await ready(p);await p.locator(node).filter({hasText:expected}).waitFor();
  assert.equal((await doc(p)).activeId,copyId);
  log('restored and reopened',{expected,original,count:diskAfter.mapCount,baseUnchanged:true});
 };
async function runCase(){
 if (plan==='view-draft' || plan==='preview') {
   const p=await open();
   const prefix='zhijian:v1:'+data.libraryId+':draft:v1:';
   const original=await current();
   const previewNote='note <img src=x onerror=alert(1)>';
   const legacy=structuredClone(original.library);
   legacy.maps[0].view={x:33,y:398,k:0.48};
   legacy.writer='older-window';legacy.revision='old';legacy.updatedAt=new Date().toISOString();
   const seedRow=async (key,lib)=>p.evaluate(({key,lib})=>{
     localStorage.setItem(key,JSON.stringify({key,text:JSON.stringify(lib),at:Date.now(),seq:16,ids:[lib.activeId],extras:''}));
   },{key:prefix+key,lib});
   await seedRow('view-only',legacy);
   if (plan==='preview') {
     const edited=structuredClone(legacy);
     edited.maps[0].nodes[n].title='draft title';
     edited.maps[0].nodes[n].note=previewNote;
     await seedRow('real',edited);
   }
   await p.reload();await ready(p);
   const chip=p.locator('#qisi-drafts-btn');
   await p.waitForFunction(()=>document.getElementById('qisi-drafts-btn').textContent.length>0);
   assert.equal(await p.evaluate(key=>!!localStorage.getItem(key),prefix+'view-only'),true);
   if (plan==='view-draft') {
     assert.equal(await chip.isVisible(),false,'a view-only old record is not an edit');
     const before=counts.get(p).put;
     await p.locator('#canvas').press('1');
     await pause(950);
     assert.equal(counts.get(p).put,before,'camera changes stay in this window');
     const keys=await p.evaluate(pre=>Object.keys(localStorage).filter(k=>k.startsWith(pre)),prefix);
     assert.deepEqual(keys,[prefix+'view-only'],'pending zoom must not make a draft');
     await idle(p);await p.reload();await ready(p);await pause(300);
     assert.equal(await chip.isVisible(),false);
     assert.equal(title((await current()).library),'base');
     await commit(p,'real change after zoom');
     await p.reload();await ready(p);
     await p.waitForFunction(()=>document.getElementById('qisi-drafts-btn').textContent.length>0);
     assert.equal(await chip.isVisible(),false,'a later edit must not revive a matched view');
     log('view only',{preserved:true,visibleDrafts:0});
   } else {
     assert.match(await chip.textContent(),/1$/);
     await chip.click();
     const diff=p.locator('.qisi-draft-comparison');
     await diff.waitFor();
     for (const value of ['base','draft title','note <img','硬盘','草稿','备注']) assert((await diff.innerText()).includes(value),value);
     assert.equal(await diff.locator('img').count(),0);
     assert.equal(counts.get(p).put,0);
     assert.equal((await current()).diskVersion,original.diskVersion);
     await p.keyboard.press('Escape');
     await recover(p,'draft title','base');
     assert.equal((await current()).library.maps[1].nodes[n].note,previewNote);
   }
   return;
 }
 if(plan==='same-revision') {
  // Direct disk updates can retain writer/revision/updatedAt. Never confuse
  // this with a lost response to our own write.
  const p=await open();
  let injected=false;
  const intercept=async route=>{
    if(injected || !isPut(route.request()))return route.continue();
    injected=true;
    const res=await route.fetch({maxRedirects:0});
    assert.equal(res.status(),200);
    const changed=JSON.parse(fs.readFileSync(mapFile,'utf8'));
    changed.nodes[n].title='external';
    fs.writeFileSync(mapFile,JSON.stringify(changed,null,2)+'\n');
    await route.abort('failed');
  };
  await p.route(url,intercept);
  await edit(p,'my-copy');
  await conflict(p);
  assert(injected);
  assert.equal(title((await current()).library),'external');
  assert.equal(title(await doc(p)),'my-copy');
  await refresh(p,true);
  await recover(p,'my-copy','external');
  return;
 }
 if(plan==='race') {
 const a=await open();
 const before=await current();
 const held=deferred(),go=deferred();
  // A delayed lightweight version response must not block a versioned write.
 await a.route(version,async r=>{const response=await r.fetch({maxRedirects:0});held.resolve((await response.json()).diskVersion);await limit(go.promise,'release version check');return r.fulfill({response})},{times:1});
 await a.evaluate(()=>window.dispatchEvent(new Event('focus')));
  try{const old=await limit(held.promise,'hold version check');assert.equal(old,before.diskVersion);const write=save(a);
 await edit(a,'own-write-1');await dirtyDone(a);
  const response=await write;assert.equal(response.status(),200);
  assert.equal(await response.request().headerValue('x-qisi-base-version'),before.diskVersion);
  const saved=await response.json();
 assert.equal(title((await current()).library),'own-write-1');await idle(a);
  go.resolve();
  log('delayed version check does not block or overwrite the CAS write',{old,ack:saved.diskVersion,pill:await status(a),disk:title((await current()).library),...counts.get(a)});assert.equal(await a.locator('.is-conflict#qisi-disk-pill').count(),0)
 }finally{go.resolve()}
 const waitAck=deferred(),allowAck=deferred();
 await nextPut(a,async r=>{assert(isPut(r.request()));const response=await r.fetch({maxRedirects:0});waitAck.resolve((await response.json()).diskVersion);await limit(allowAck.promise,'release put');return r.fulfill({response})});
 try{
 await edit(a,'own-write-2');const newVer=await limit(waitAck.promise,'hold ack');assert.equal(title((await current()).library),'own-write-2');
 const read=await poll(a);assert.equal(read,newVer);const during=await status(a);await edit(a,'own-write-3');await dirtyDone(a);
 const second=a.waitForResponse(r=>isPut(r.request())&&title(JSON.parse(r.request().postDataJSON().libraryText))==='own-write-3');allowAck.resolve();
 const res=await second;assert.equal(res.status(),200);assert.equal(await res.request().headerValue('x-qisi-base-version'),newVer);
 await pill(a).filter({hasText:'\u786c\u76d8\u76f4\u5b58'}).waitFor({state:'attached'});
 const final=await current();assert.equal(title(final.library),'own-write-3');assert.equal(final.diskVersion,await poll(a));
 log('poll reads own write before ACK + queued',{during,after:await status(a),disk:title(final.library),...counts.get(a)});
 }finally{allowAck.resolve()}
 const lost=deferred();
 await nextPut(a,async r=>{const res=await r.fetch({maxRedirects:0});lost.resolve([res.status(),(await res.json()).diskVersion]);await r.abort('failed')});
 await edit(a,'own-ack-lost');const [serverCode,ver]=await limit(lost.promise,'no ACK');await a.waitForFunction(()=>document.querySelector('#qisi-disk-pill').textContent.includes('\u786c\u76d8\u76f4\u5b58'));
 assert.equal(ver,await poll(a));const stateBefore=await status(a);const [reject]=await Promise.all([save(a),edit(a,'post-lost-ack')]);assert.equal(reject.status(),200);assert.equal(title((await current()).library),'post-lost-ack');
 log('only one window, PUT applied but response lost',{serverCode,stateBefore,retryStatus:reject.status(),disk:title((await current()).library),editor:title(await doc(a)),after:await status(a),...counts.get(a)});
 await idle(a);await a.reload();await ready(a);assert.equal(title(await doc(a)),'post-lost-ack');
 return;
 }
 if(plan==='lost-queued') {
 const a=await open();
 const held=deferred(),go=deferred();
 let count=0;
 await a.route(url,async r=>{
   if(!isPut(r.request()) || count++>0)return r.continue();
   const response=await r.fetch({maxRedirects:0});
   held.resolve(await response.json());await limit(go.promise,'release ACK');
   return r.abort('failed');
 });
 try{
  await edit(a,'initial-write');
  const first=await limit(held.promise,'write');
  await edit(a,'last');await dirtyDone(a);
  assert.equal(title((await current()).library),'initial-write');
  const next=save(a);go.resolve();
  const res=await next;assert.equal(res.status(),200);
  assert.equal(await res.request().headerValue('x-qisi-base-version'),first.diskVersion);
  await idle(a);await a.reload();await ready(a);
  assert.equal(title(await doc(a)),'last');assert.equal(title((await current()).library),'last');
  log('queued work after lost ACK',{disk:'last',count});
 }finally{go.resolve()}
 return;
 }
 if(plan==='conflict') {
 const a=await open(), b=await open();
 const draft='UNSAVED-B';
 await edit(b,draft,false);const aSave=await commit(a,'SAVED-A');const firstPoll=await poll(b);assert.equal(firstPoll,aSave.diskVersion);
 const typed=await b.locator('#inline-editor').textContent();assert.equal(typed,draft);
 log('poll while typing',{typed,pill:await status(b),disk:title((await current()).library),...counts.get(b)});
 const attempts=[];
 b.on('response',r=>{if(isPut(r.request()))attempts.push(r.status())});
 await b.locator('#inline-editor').press('Enter');
 // When the peer invalidation is already known, no stale PUT is needed.
 await conflict(b);assert(attempts.every(status=>status===409));assert.equal(title(await doc(b)),draft);
 const before=await current();assert.equal(before.diskVersion,aSave.diskVersion);
 const cancel=await refresh(b,false);log('conflict + cancel',{cancel,editor:title(await doc(b)),disk:title(before.library),pill:await status(b),...counts.get(b)});
 const yes=await refresh(b,true,'F5');assert.equal(yes[0][0],'confirm');log('conflict + confirm F5',{yes,...counts.get(b)});
await recover(b,draft,'SAVED-A');
 return;
 }
 if(plan==='undo') {
 const p=await open();await commit(p,'SAVED-BEFORE-UNDO');
 await pause(1900);const before=counts.get(p).put;const dialogs=[];
 p.on('dialog',async d=>{dialogs.push(d.type());await d.accept()});
 await p.locator('#canvas').focus();
 const loaded=p.waitForEvent('load');await p.keyboard.press('Control+z');
 const snapshot=await p.evaluate(([id,n])=>({dirty:Zhijian.getState().dirty,afterUndo:Zhijian.getDocument().maps.find(x=>x.id===id).nodes[n].title,saveStatus:document.getElementById('save-status').textContent}),[id,n]);
 await p.keyboard.press('F5');await loaded;await ready(p);
 log('immediate F5 after undo',{snapshot,dialogs,putChange:counts.get(p).put-before,editor:title(await doc(p)),disk:title((await current()).library),...counts.get(p)});
assert.equal(dialogs.length,1);await recover(p,'base','SAVED-BEFORE-UNDO');
 return;
 }
 if(plan==='add') {
 const p=await open();
 const token='LOCAL-BEFORE-ADD';
 await edit(p,token,false);
 const ext=await add('extra-one');
 const v=await poll(p);assert.equal(v,ext.version);assert.equal(await p.locator('#inline-editor').textContent(),token);
 log('directly add map while typing',{editor:await p.locator('#inline-editor').textContent(),pill:await status(p),count:(await current()).mapCount,...counts.get(p)});
 const [bad]=await Promise.all([save(p),p.locator('#inline-editor').press('Enter')]);
 // A 200 is only valid after the editor has adopted the externally added map.
 if(bad.status()===200)assert.equal(await bad.request().headerValue('x-qisi-base-version'),ext.version);
 else assert.equal(bad.status(),409);
 await pill(p).filter({hasText:'\u786c\u76d8\u76f4\u5b58'}).waitFor({state:'attached'});
 assert.equal(title((await current()).library),token);await commit(p,'second-edit');
 assert.equal(sha(ext.file),ext.hash);assert.equal((await doc(p)).maps.length,2);
 const ext2=await add('extra-two');await poll(p);
 await p.waitForFunction(()=>window.Zhijian.getDocument().maps.length===3);
 await commit(p,'third-edit');assert.equal(sha(ext2.file),ext2.hash);assert.equal(sha(ext.file),ext.hash);
 await p.reload();await ready(p);const live=await doc(p);assert.equal(title(live),'third-edit');assert.equal(live.maps.length,3);assert.equal((await current()).mapCount,3);
 log('external add dirty + clean, three saves and reopen',{reopened:title(live),maps:live.maps.length,pill:await status(p),...counts.get(p)});
 return;
 }
 if(plan==='background') {
 let beaconOnServer=null;
 const p=await open();
 const held=deferred(),go=deferred();let bStatus=null;
 p.on('response',r=>{if(r.url().includes('library-beacon'))bStatus=r.status()});
 await p.evaluate(()=>{window.vis=[];document.addEventListener('visibilitychange',()=>window.vis.push(document.visibilityState))});
 await nextPut(p,async route=>{const r=await route.fetch({maxRedirects:0});held.resolve(r.status());await limit(go.promise,'release ack');return route.fulfill({response:r})});
 try{
 await edit(p,'WRITTEN-1');assert.equal(await limit(held.promise,'hold first'),200);
 await edit(p,'QUEUED-2');await dirtyDone(p);assert.equal(title(await doc(p)),'QUEUED-2');
 assert.equal(title((await current()).library),'WRITTEN-1');
 const before=await status(p);
 await p.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true})));await pause(1000);
 await pause(400);const vis=await p.evaluate(()=>window.vis);
 go.resolve();await p.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));await pause(1000);await poll(p);await pause(4200);
 const after=await current();
 log('synthetic pagehide while ACK in flight + queued',{vis,before,beaconOnServer,bStatus,after:await status(p),disk:title(after.library),editor:title(await doc(p)),...counts.get(p)});
 }finally{go.resolve()}

 assert.equal(title((await current()).library),'QUEUED-2');
 await p.reload();await ready(p);assert.equal(title(await doc(p)),'QUEUED-2');
 return;
 }
 if(plan==='view') {
  const a=await open();
  const s=await current();const changed=s.library.maps[0];changed.view.y+=35;
  // Only external files can change the stored camera in host v2.
  fs.writeFileSync(mapFile,JSON.stringify(changed));
  await poll(a);await idle(a);
  await commit(a,'edited-after-view');await a.reload();await ready(a);
  assert.equal(title(await doc(a)),'edited-after-view');
  assert.equal((await current()).library.maps[0].view.y,changed.view.y);
  log('view-only changes',{disk:'edited-after-view',view:changed.view});
 return;
 }

  const p=await open();
  const text='temporary-' + plan;
  const offline=plan.startsWith('offline');
  const blocked=plan==='blocked';
  if (blocked || plan==='quota') {
    await ctx.addInitScript(block=>{
      const prev=Storage.prototype.setItem;
      Storage.prototype.setItem=function(k,v){if(k.includes(':draft:'))throw Error('quota');return prev.call(this,k,v)};
      if (block) Object.defineProperty(window,'indexedDB',{value:undefined});
    },blocked);
    await p.reload();await ready(p);
  }
  if(offline) await p.route(url,route=>isPut(route.request())?route.abort('internetdisconnected'):route.continue());
  await edit(p,text,offline);
  if(offline)await p.locator('#qisi-disk-pill.is-error').waitFor();
  if(blocked) {
    await p.locator('#qisi-disk-pill.is-error').waitFor();
    const nav=counts.get(p).nav;
    p.on('dialog',d=>d.accept());
    await p.keyboard.press('F5');await pause(550);
    assert.equal(counts.get(p).nav,nav);
    assert.equal(await p.locator('#inline-editor').textContent(),text);
    assert.equal(title((await current()).library),'base');
    log('storage blocked: retained in editor',{state:await status(p)});
    return;
  }
  if(plan==='offline-close'){
    await p.close();
    const q=await open();await recover(q,text,'base');
  } else {
    if(plan==='native-reload') {
      await p.reload();await ready(p);
      const onDisk=title((await current()).library);
      if(onDisk===text) {
        // A reload GET may finish before the outgoing window's final commit.
        await p.locator(node).filter({hasText:text}).waitFor();
        assert.equal(title(await doc(p)),text);
        await idle(p);
        log('native reload finished save before navigation',{onDisk});
        return;
      }
      assert.equal(onDisk,'base');
    }else{
      const dialogs=await refresh(p,true);
      assert.equal(dialogs[0][0],'confirm');
    }
    await p.unroute(url);
    await recover(p,text,'base');
  }
}
await runCase();

 assert.deepEqual(errors,[]);log('complete',{errors});
}catch(e){console.error('FAIL',e.stack,errors);process.exitCode=1}
finally {
 try { await ctx?.close(); }
 finally { await app.close(); }
 fs.rmSync(root,{recursive:true,force:true});
}
}
