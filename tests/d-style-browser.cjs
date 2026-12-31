'use strict';
// Exercise the shipped editor and the real picker, with two isolated profiles and a memory host.
const {test}=require('node:test'),assert=require('node:assert/strict');
const http=require('node:http');
const {once}=require('node:events');
const {chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const build=require('../v2/build.cjs'),R=require('../src/reuse.js'),Core=require('../v2/style-defaults-core.js');
const library=build.data(),id=library.libraryId;
const prefix='zhijian:v1:'+id+':style-templates-';
library.templates.push(R.saveTemplate(library.maps[0],'原有内容模板'));
const editor=seed=>require('./d-s2-editor.cjs')(seed);
function legacy(layout){
 const items=Array.from({length:30},(_,i)=>({
  id:'style-'+i,name:'模板 '+(i+1),layout,
  appearance:layout==='left'?{nodeShape:'diamond',layoutMode:'directory-left',pathMode:'orthogonal',fontFamily:'yahei'}:{nodeShape:'ellipse',lineStyle:'straight'}
 }));
 const v1=JSON.stringify({items:[{...items[0],name:'旧版已删',id:'retired'}],defaultId:'retired'});
 return {[prefix+'v1']:v1,[prefix+'v2']:JSON.stringify({items,defaultId:items[0].id})};
}
async function diagram(p){
 await p.waitForFunction(()=>window.QisiApp&&window.Zhijian);
 if(await p.evaluate(()=>Zhijian.getState().inspectorCollapsed))await p.locator('#canvas').press('B');
 await p.locator('[data-inspector-tab="diagram"]').click();
 await p.locator('#qisi-style-template-trigger').waitFor();
}
const count=(p,n)=>p.waitForFunction(n=>document.getElementById('qisi-style-template-select')?.options.length===n+1,n);
const current=p=>p.evaluate(()=>{const {maps,templates}=Zhijian.getDocument();return {layout:maps[0].layout,appearance:maps[0].appearance,nodes:maps[0].nodes,templates};});
const defaults=p=>p.evaluate(()=>window.QisiStyleDefaults.forNewMap());
const star=(p,value)=>p.locator('[data-qisi-style="default"][aria-pressed="'+value+'"]').waitFor();
const action=(p,name)=>p.locator('[data-qisi-style="'+name+'"]').click();
const pending=(p,n)=>p.waitForFunction(n=>document.querySelectorAll('[data-default-candidate]').length===n,n);
const original=p=>p.evaluate(prefix=>Object.fromEntries(['v1','v2'].map(s=>[prefix+s,localStorage.getItem(prefix+s)])),prefix);

async function setup(t,seed=library){
 const html=editor(seed),server=http.createServer((req,res)=>{
  if(req.url!=='/'){res.writeHead(204);res.end();return;}
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end(html);
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(()=>server.close());
 const url='http://127.0.0.1:'+server.address().port+'/';
 const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH});
 t.after(()=>browser.close());
 const peers=[],errors=[],dialogs=[];
 let state=Core.empty(),version=0,decisions=0;
 async function profile(layout,openPanel=true){
  const context=await browser.newContext({viewport:{width:1280,height:900},serviceWorkers:'block'});
  const p=await context.newPage(),peer={p,offline:false,attempts:[]};peers.push(peer);
  p.setDefaultTimeout(15000);
  await p.route('**/*',route=>route.request().url().startsWith(url)?route.continue():route.abort());
  p.on('pageerror',e=>errors.push(e.message));
  p.on('dialog',async dialog=>{dialogs.push(dialog.type());await dialog.accept();});
  await p.exposeFunction('readStyles',()=>{
   if(peer.offline)throw Error('offline');
   return {libraryId:id,state,version};
  });
  await p.exposeFunction('commitStyles',async req=>{
   assert.equal(req.libraryId,id);assert.ok(req.opId);
   if(peer.offline)throw Error('offline');
   peer.attempts.push(req);
   if(peer.beforeWrite){const pause=peer.beforeWrite;peer.beforeWrite=null;await pause(req);}
   if(peer.dropRequest){peer.dropRequest=false;throw Error('request lost');}
   if(peer.reject){peer.reject=false;return {status:'rejected'};}
   if(req.baseVersion!==version)return {status:'conflict',version};
   if(!state.defaultResolved&&req.state.defaultResolved)decisions++;
   state=req.state;version++;
   for(const other of peers)if(!other.offline&&other!==peer){
    other.p.evaluate(version=>window.sendVersion?.({version}),version).catch(e=>errors.push(e.message));
   }
   if(peer.loseReply){peer.loseReply=false;peer.offline=true;throw Error('reply lost');}
   return {status:'applied',version};
  });
  await p.addInitScript(data=>{
   if(!localStorage.getItem('fixture')){
    for(const [key,value] of Object.entries(data))localStorage.setItem(key,value);
    localStorage.setItem('fixture','1');
   }
   window.__qisiHostV2={styles:{
    read:()=>window.readStyles(),commit:req=>window.commitStyles(req),
    subscribe(fn){window.sendVersion=fn;return ()=>{delete window.sendVersion;};}
   }};
  },legacy(layout));
  await p.goto(url);await p.waitForFunction(()=>window.QisiApp&&window.Zhijian);
  if(openPanel)await diagram(p);
  return peer;
 }
 return {profile,errors,dialogs,get state(){return state;},get version(){return version;},get decisions(){return decisions;}};
}
test('two isolated contexts: migrate, choose in place once, save, swap, clear, remove, reconnect and reopen', {timeout:180000},async t=>{
 const live=await setup(t),{profile,errors,dialogs}=live;
 const desktop=await profile('right'),a=desktop.p;
 await count(a,30);const before=await current(a);
 assert.equal((await defaults(a)).layout,'right');
 const browserPeer=await profile('left'),b=browserPeer.p;
 await Promise.all([count(a,60),count(b,60),pending(a,2),pending(b,2)]);
 assert.equal(live.state.items.length,60);assert.equal(live.state.defaultId,'style-0');
 assert.equal(new Set(live.state.items.map(t=>t.id)).size,60);
 assert.deepEqual(await original(a),legacy('right'));assert.deepEqual(await original(b),legacy('left'));
 assert.deepEqual(await current(b),before);
 const candidate=b.locator('[data-default-candidate]').nth(1);
 assert.match(await candidate.innerText(),/目录树/);
 await candidate.hover();assert.deepEqual(await current(b),before);
 assert.equal(await candidate.evaluate(el=>el.scrollWidth<=el.clientWidth&&el.scrollHeight<=el.clientHeight),true);
 await candidate.click();await Promise.all([pending(a,0),pending(b,0)]);
 assert.equal(live.decisions,1);assert.equal((await defaults(a)).layout,'left');
 assert.deepEqual(await current(a),before);assert.deepEqual(await current(b),before);
 // C's command is not part of this branch. Use its documented consumer contract.
 const result=await a.evaluate(async()=>{
  const lib=Zhijian.getDocument();
  const m=Object.assign(ZCore.newMap('新图'),await QisiStyleDefaults.forNewMap());
  const created=ZCore.validateMap(m);m.appearance.nodeShape='square';
  const content=ZReuse.instantiate(lib.templates[0]),builtin=ZReuse.instantiate(ZReuse.BUILTINS[1]);
  return {created,next:await QisiStyleDefaults.forNewMap(),content:content.appearance,builtin:builtin.layout,raw:ZCore.newMap().layout};
 });
 assert.equal(result.created.layout,'left');assert.equal(result.created.appearance.layoutMode,'directory-left');
 assert.equal(result.created.appearance.pathMode,'orthogonal');assert.equal(result.created.appearance.fontFamily,'yahei');
 assert.equal(result.next.appearance.nodeShape,'diamond');assert.equal(Object.keys(result.created.nodes).length,1);
 assert.deepEqual(result.content,before.appearance);assert.equal(result.builtin,'both');assert.equal(result.raw,'both');
 const chosen=live.state.defaultId;
 await action(a,'save');await Promise.all([count(a,61),count(b,61)]);
 assert.equal(live.state.defaultId,chosen);assert.equal(live.state.items[60].name,'模板 31');
 await action(a,'default');await star(a,true);await star(b,true);
 assert.deepEqual((await defaults(b)).appearance,before.appearance);
 await action(b,'default');await star(b,false);await star(a,false);
 assert.equal(await defaults(a),null);
 await action(b,'default');await star(a,true);
 await action(a,'delete');await Promise.all([count(a,60),count(b,60)]);
 assert.equal(await defaults(b),null);assert.deepEqual(dialogs,['confirm']);
 // Select and apply an old template explicitly. Local node overrides survive.
 await a.locator('#qisi-style-template-trigger').click();
 const first=a.locator('#qisi-template-list [data-template-id="style-0"]');
 await first.hover();assert.deepEqual(await current(a),before);
 await first.click();
 assert.deepEqual((await current(a)).nodes,before.nodes);
 await action(a,'default');await star(a,true);
 assert.equal((await defaults(b)).layout,'right');
 browserPeer.offline=true;
 await b.reload();await diagram(b);await count(b,60);
 await assert.rejects(defaults(b),/无法确认最新默认样式/);
 assert.match(await b.locator('#qisi-style-template-select').textContent(),/模板 1 · 默认/);
 await action(a,'default');await star(a,false);
 await assert.rejects(defaults(b),/无法确认最新默认样式/);
 assert.match(await b.locator('#qisi-style-template-select').textContent(),/模板 1 · 默认/);
 browserPeer.offline=false;
 // A local service can come back without a network online event or a new notification.
 await b.waitForFunction(()=>!document.querySelector('#qisi-style-template-select')?.textContent.includes(' · 默认'));
 assert.equal(await defaults(b),null);
 const commits=live.version;
 for(const p of [a,b]){
  await p.reload();await diagram(p);await count(p,60);await pending(p,0);
  assert.equal(await defaults(p),null);
 }
 assert.equal(live.version,commits);assert.equal(live.decisions,1);
 assert.deepEqual(await original(a),legacy('right'));assert.deepEqual(await original(b),legacy('left'));
 assert.deepEqual(await current(b),before);assert.deepEqual(dialogs,['confirm']);assert.deepEqual(errors,[]);
});

async function newMapPrompt(p){
 await p.locator('#canvas').press('Control+k');
 await p.locator('#command-input').fill('新建空白导图');
 await p.locator('#command-input').press('Enter');
 await p.locator('#prompt-input[aria-label="新建导图"]').waitFor();
}
const maps=p=>p.evaluate(()=>Zhijian.getDocument().maps.map(({id,title,layout,appearance,nodes})=>({id,title,layout,appearance,nodes})));
const retry=(p,type,container='#qisi-style-templates')=>p.locator(container+' [data-style-retry="'+type+'"]');

test('closed inspector: identify both origins, skip, choose once, retry offline and keep the skipped map', {timeout:180000},async t=>{
 const live=await setup(t),a=await live.profile('right',false);
 await defaults(a.p);
 const b=await live.profile('left',false),p=b.p;
 await defaults(p);
 if(!await p.evaluate(()=>Zhijian.getState().inspectorCollapsed))await p.locator('#canvas').press('B');
 await p.waitForFunction(()=>Zhijian.getState().inspectorCollapsed);
 const options=p.locator('#modal-body [data-default-candidate]');
 await newMapPrompt(p);await options.nth(1).waitFor();
 const text=await p.locator('#modal-body .qisi-default-choice').innerText();
 for(const label of ['尚未选定','直接创建','只影响新图','其他模板仍保留','暂用','此端迁入','其他来源','菱形','椭圆'])assert.ok(text.includes(label),label);
 assert.doesNotMatch(text,/桌面端|浏览器端/);
 assert.match(await options.nth(1).innerText(),/此端迁入/);
 assert.equal(await options.locator('svg').count(),2);
 assert.ok(await p.evaluate(()=>document.activeElement.id==='prompt-input'&&Zhijian.getState().inspectorCollapsed));
 await p.locator('#prompt-input').fill('略过选择');await p.locator('#prompt-input').press('Enter');
 await p.waitForFunction(()=>Zhijian.getDocument().maps.length===2);
 assert.equal(live.decisions,0);assert.equal(live.state.defaultCandidates.length,2);
 const afterSkip=await maps(p);
 // The first profile also has an unconfirmed choice when the other resolves it.
 await defaults(a.p);await newMapPrompt(a.p);a.offline=true;
 await a.p.locator('#modal-body [data-default-candidate]').first().click();
 await retry(a.p,'resolve','#modal-body').waitFor();
 await newMapPrompt(p);await options.nth(1).waitFor();
 await p.locator('#prompt-input').fill('保留键入的图名');
 b.offline=true;await options.nth(1).click();
 const again=retry(p,'resolve','#modal-body');await again.waitFor();
 assert.match(await p.locator('#modal-body .qisi-style-writes').innerText(),/尚未确认/);
 assert.equal(live.decisions,0);assert.ok(await p.locator('#modal-actions .primary').isEnabled());
 b.offline=false;await again.click();
 await p.locator('#modal-body .qisi-default-result').waitFor();
 await options.first().waitFor({state:'detached'});
 assert.equal(await p.locator('#prompt-input').inputValue(),'保留键入的图名');
 assert.equal(live.decisions,1);assert.equal(live.state.items.length,60);
 a.offline=false;
 assert.equal((await defaults(a.p)).appearance.nodeShape,'diamond');
 await retry(a.p,'resolve','#modal-body').waitFor({state:'detached'});
 assert.equal(await a.p.locator('#modal-body [data-default-candidate]').count(),0);
 assert.equal(live.decisions,1);
 assert.deepEqual(await maps(p),afterSkip);
 await p.locator('#modal-actions .primary').click();
 await p.waitForFunction(()=>Zhijian.getDocument().maps.length===3);
 await p.reload();await defaults(p);await newMapPrompt(p);
 assert.equal(await options.count(),0);assert.equal(live.decisions,1);
 assert.deepEqual(live.dialogs,[]);assert.deepEqual(live.errors,[]);
});

test('inline retries: captured style, offline default, rejected write, dropped request and lost acknowledgement', {timeout:180000},async t=>{
 const live=await setup(t),peer=await live.profile('right'),p=peer.p;
 await count(p,30);
 const start=await current(p),panel=p.locator('#qisi-style-templates .qisi-style-writes');
 peer.offline=true;await action(p,'save');await retry(p,'save').waitFor();
 assert.match(await panel.innerText(),/保存样式.*尚未确认/);
 assert.equal(live.state.items.length,30);
 await newMapPrompt(p);await p.locator('#prompt-input').fill('另一张图');
 await p.locator('#modal-actions .primary').click();
 await p.locator('[data-new-map-style="builtin"]').click();
 await p.waitForFunction(()=>Zhijian.getDocument().maps.length===2);
 await diagram(p);await retry(p,'save').waitFor();
 const unchanged=await maps(p);
 peer.offline=false;
 await retry(p,'save').evaluate(b=>{b.click();b.click();});
 await count(p,31);await panel.waitFor({state:'detached'});
 assert.deepEqual(live.state.items[30].appearance,start.appearance);
 assert.equal(live.state.defaultId,'style-0');assert.deepEqual(await maps(p),unchanged);
 await action(p,'save');await count(p,32);
 const latest=live.state.items[31].id;
 peer.offline=true;await action(p,'default');await retry(p,'choose').waitFor();
 assert.match(await panel.innerText(),/设为默认尚未确认/);
 await star(p,false);assert.equal(live.state.defaultId,'style-0');
 peer.offline=false;await retry(p,'choose').click();await star(p,true);
 assert.equal(live.state.defaultId,latest);assert.deepEqual(await maps(p),unchanged);
 peer.reject=true;await action(p,'default');await retry(p,'clear').waitFor();await star(p,true);
 await retry(p,'clear').click();await star(p,false);
 assert.equal(live.state.defaultId,null);
 peer.loseReply=true;await action(p,'default');await retry(p,'choose').waitFor();
 const defaultSent=peer.attempts.length;peer.offline=false;
 await retry(p,'choose').click();await star(p,true);
 assert.equal(peer.attempts.length,defaultSent);assert.equal(live.state.defaultId,latest);
 await action(p,'default');await star(p,false);
 peer.dropRequest=true;await action(p,'save');await retry(p,'save').waitFor();
 const attempt=peer.attempts.at(-1);assert.equal(live.state.items.length,32);
 await retry(p,'save').click();await count(p,33);
 assert.deepEqual(peer.attempts.at(-1),attempt);
 peer.loseReply=true;await action(p,'save');await retry(p,'save').waitFor();
 const sent=peer.attempts.length;
 assert.equal(live.state.items.length,34);
 peer.offline=false;
 await retry(p,'save').click();await count(p,34);await panel.waitFor({state:'detached'});
 assert.equal(peer.attempts.length,sent);assert.equal(live.state.items.length,34);
 assert.equal(live.state.defaultId,null);assert.deepEqual(await maps(p),unchanged);
 assert.deepEqual(live.dialogs,[]);assert.deepEqual(live.errors,[]);
});

// Latch the next request before the host compares its version. Tests can
// deliberately interleave another choice without relying on a sleep.
function hold(peer){
 let release,arrive;
 const wait=new Promise(resolve=>{release=resolve;});
 const ready=new Promise(resolve=>{arrive=resolve;});
 peer.beforeWrite=req=>{arrive(req);return wait;};
 return {ready,release};
}
const pair=(p,reverse=false)=>p.evaluate(reverse=>{
 for(const key of (reverse?['default','save']:['save','default']))document.querySelector('[data-qisi-style="'+key+'"]').click();
},reverse);
const settled=p=>p.waitForFunction(()=>!document.querySelector('.qisi-style-writes'));

test('paired save keeps one ID across offline retry and lost replies to either step', {timeout:90000},async t=>{
 const live=await setup(t),peer=await live.profile('right'),p=peer.p;
 await count(p,30);
 const previous=live.state.defaultId,original=await maps(p);
 peer.offline=true;await pair(p);
 await retry(p,'save').waitFor();
 assert.equal(await p.locator('[data-style-retry]').count(),1);
 assert.equal(live.state.items.length,30);assert.equal(live.state.defaultId,previous);
 peer.offline=false;peer.loseReply=true;
 await retry(p,'save').click();await retry(p,'save').waitFor();
 assert.equal(live.state.items.length,31);assert.equal(live.state.defaultId,previous);
 const id=live.state.items[30].id;
 peer.offline=false;await defaults(p);await retry(p,'choose').waitFor();
 assert.equal(live.state.defaultId,previous,'a refresh cannot send the unconfirmed follow-up');
 peer.loseReply=true;
 await retry(p,'choose').evaluate(b=>{b.click();b.click();});
 await retry(p,'choose').waitFor();
 assert.equal(live.state.defaultId,id);
 const attempts=peer.attempts.length;
 peer.offline=false;await retry(p,'choose').click();await settled(p);await star(p,true);
 assert.equal(peer.attempts.length,attempts);assert.equal(live.state.items.length,31);
 assert.equal(live.state.defaultId,id);assert.deepEqual(await maps(p),original);
 assert.deepEqual(live.errors,[]);
});

for(const reverse of [false,true])test('peer keeps the provisional default during '+(reverse?'default then save':'save then default'),{timeout:90000},async t=>{
 const live=await setup(t),a=await live.profile('right'),b=await live.profile('left');
 await Promise.all([pending(a.p,2),pending(b.p,2)]);
 const prior=live.state.defaultId,gate=hold(a);
 await pair(a.p,reverse);
 const sent=await gate.ready;
 try{
  await b.p.locator('[data-default-candidate="'+prior+'"]').click();
  await pending(b.p,0);
  assert.equal(live.state.defaultId,prior);assert.equal(live.state.defaultResolved,true);
 }finally{gate.release();}
 await settled(a.p);await count(a.p,61);
 assert.equal(live.state.defaultId,prior,'a concurrent explicit choice wins even when the default ID did not change');
 assert.equal(live.state.items.length,61,'preserve the explicit save independently');
 assert.equal(live.state.items[60].id,sent.state.items[60].id);
 assert.deepEqual(live.state.defaultCandidates,[]);assert.equal(live.decisions,1);
 assert.deepEqual(live.errors,[]);
});

test('new copy wins over an identical saved theme unless the user explicitly selects another', {timeout:90000},async t=>{
 const live=await setup(t),peer=await live.profile('right'),p=peer.p;
 await count(p,30);
 await action(p,'save');await count(p,31);
 const original=live.state.items[30].id;
 await pair(p);await count(p,32);await star(p,true);
 assert.equal(live.state.defaultId,live.state.items[31].id);
 const gate=hold(peer);
 await action(p,'save');await gate.ready;
 try{
  await p.locator('#qisi-style-template-trigger').click();
  await p.locator('[data-template-id="'+original+'"]').click();
  await star(p,false);await action(p,'default');
 }finally{gate.release();}
 await count(p,33);await settled(p);
 assert.equal(live.state.items.length,33);assert.equal(live.state.defaultId,original);
 assert.equal(await p.locator('#qisi-style-template-select').inputValue(),original);
 assert.deepEqual(live.errors,[]);
});

test('a different level snapshot must not be folded into a pending save', {timeout:90000},async t=>{
 const live=await setup(t),peer=await live.profile('right'),p=peer.p;
 await count(p,30);
 const gate=hold(peer);
 await action(p,'save');await gate.ready;
 try{
  await p.locator('[data-level=first]').first().click();
  await p.locator('[data-step="1"]').click();
  await action(p,'default');
 }finally{gate.release();}
 await count(p,32);await settled(p);
 const [one,two]=live.state.items.slice(30);
 assert.equal(one.levelStyles,undefined);assert.equal(two.levelStyles.first.fontSize,17);
 assert.equal(live.state.defaultId,two.id);assert.equal((await defaults(p)).levelStyles.first.fontSize,17);
 assert.deepEqual(live.errors,[]);
});

test('a save from another map is not a retry even if both maps have the same appearance', {timeout:90000},async t=>{
 const seed=structuredClone(library);
 seed.maps.push({...structuredClone(seed.maps[0]),id:'second-map',title:'另一张图'});
 const live=await setup(t,seed),peer=await live.profile('right'),p=peer.p;
 await count(p,30);
 const gate=hold(peer);
 await action(p,'save');await gate.ready;
 try{
  if(!await p.locator('#sidebar').isVisible())await p.locator('.brand-toggle').click();
  await p.locator('[data-v2-nav=library]').click();
  await p.locator('#library-list [data-map="second-map"]').click();
  await p.waitForFunction(()=>Zhijian.getDocument().activeId==='second-map');
  await diagram(p);await pair(p);
 }finally{gate.release();}
 await count(p,32);await settled(p);
 const [one,two]=live.state.items.slice(30);
 assert.deepEqual(one.appearance,two.appearance);assert.notEqual(one.id,two.id);
 assert.equal(live.state.defaultId,two.id);assert.equal(live.state.items.length,32);
 assert.deepEqual(live.errors,[]);
});
