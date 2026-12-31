// Arguments are unzipped, locally built app directories. The test creates its
// own non-activating WebView2 profile, data folder, and browser context.
'use strict';
const fs=require('node:fs'),path=require('node:path'),net=require('node:net');
const assert=require('node:assert/strict');
const {spawn,execFileSync}=require('node:child_process');
const {chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const tmp=path.resolve(__dirname,'..','.tmp');
fs.mkdirSync(tmp,{recursive:true});
const home=fs.mkdtempSync(path.join(tmp,'qisi-cross-version-'));
const current=path.resolve(process.argv[2]),old=path.join(home,'offline-old');
const pkg=dir=>JSON.parse(fs.readFileSync(path.join(dir,'package.json'))).version;
const withRules=process.argv.includes('--levels');
const prior=withRules?'1.5.0-rc.4':'1.4.2';
assert.equal(pkg(process.argv[3]),prior);
assert.equal(pkg(current),pkg(path.resolve(__dirname,'..')));
assert.match(pkg(current),/-rc\.[0-9]+$/);
// Only the test copy of the old launcher uses an offline release feed.
// The historical executable, embedded editor, model and disk store are intact.
fs.cpSync(path.resolve(process.argv[3]),old,{recursive:true});
const script=path.join(old,'local','start.mjs');
const launchSource=fs.readFileSync(script,'utf8');
const offline=launchSource.replace('updates:verify?{storage:',"updates:verify?{feed:{release:async()=>{throw Error('offline')}},storage:");
assert.notEqual(launchSource,offline);
fs.writeFileSync(script,offline);
fs.writeFileSync(path.join(home,'client.json'),JSON.stringify({keepInTray:false}));
const nextPort=()=>new Promise((resolve,reject)=>{
  const server=net.createServer();
  server.on('error',reject);
  server.listen(0,'127.0.0.1',()=>{
    const port=server.address().port;
    server.close(()=>{assert(![4380,4393,47831].includes(port));resolve(port);});
  });
});
let child,desk,d,page,browser,origin,port;
const errors=[];
const get=async route=>{
  const r=await fetch(origin+'/api/qisi/'+route,{signal:AbortSignal.timeout(3000),redirect:'error'});
  assert.equal(r.status,200);
  return r.json();
};
const maps=async()=>(await get('library')).library.maps;
const ready=async p=>{
  p.setDefaultTimeout(16000);
  p.on('pageerror',e=>errors.push(e.message));
  await p.waitForURL(origin+'/',{waitUntil:'domcontentloaded',timeout:40000});
  await p.locator('#qisi-disk-pill').waitFor({state:'attached'});
};
async function until(fn,msg,ms=30000){
  const end=Date.now()+ms;
  while(Date.now()<end){if(await fn())return;await pause(160)}
  throw Error('timeout: '+msg);
}
async function launch(dir,dataDir=path.join(home,'data')){
  const dbg=await nextPort();
  assert.notEqual(port,dbg);
  const env={...process.env,QISI_NO_OPEN:'1',QISI_VERIFY_HOME:home,
    QISI_DATA_DIR:dataDir,QISI_PORT:String(port),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-address=127.0.0.1 --remote-debugging-port='+dbg+
      ' --disable-background-networking --proxy-server=http://127.0.0.1:0 --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows'};
  child=spawn(path.join(dir,'栖思.exe'),[],{env,cwd:dir,windowsHide:true,stdio:'ignore'});
  const url='http://127.0.0.1:'+dbg;
  await until(async()=>{
    assert.equal(child.exitCode,null);
    return fetch(url+'/json/version',{signal:AbortSignal.timeout(1500)}).then(r=>r.ok,()=>false);
  },'CDP',45000);
  desk=await chromium.connectOverCDP(url,{timeout:15000});
  const ctx=desk.contexts()[0];
  d=ctx.pages()[0]||await ctx.waitForEvent('page');
  await ready(d);
  await d.locator('#qisi-win-controls').waitFor();
  assert.equal((await get('health')).version,pkg(dir));
}
async function close(){
  if(page && page.url()!=='about:blank')await page.goto('about:blank');
  await d.locator('.qisi-win-btn.is-close').evaluate(button=>button.click());
  await until(()=>child.exitCode!==null,'desktop close');
  assert.equal(child.exitCode,0);
  await until(async()=>fetch(origin+'/api/qisi/health',{signal:AbortSignal.timeout(1000)}).then(()=>false,()=>true),'service release');
}
async function openBrowser(){
  await page.goto(origin+'/');
  await ready(page);
}
const edit=async(p,n,value)=>{
  await p.locator('.map-node[data-id="organize-'+n+'"]').dblclick();
  const editor=p.locator('#inline-editor');
  await editor.fill(value);await editor.press('Enter');
  await until(async()=>(await maps())[0].nodes['organize-'+n].title===value,'disk edit');
};
async function seedStyles(p,shape){
  return p.evaluate(shape=>{
    const items=Array.from({length:30},(_,i)=>({id:'t'+i,name:'模板 '+(i+1),layout:'left',appearance:{nodeShape:shape}}));
    const key=Zhijian.getState().storageKey+':style-templates-v2';
    const raw=JSON.stringify({items,defaultId:items[0].id});
    localStorage.setItem(key,raw);return {key,raw};
  },shape);
}
const styles=()=>d.evaluate(async()=> (await __qisiHostV2.styles.read()).state);
const prompt=async(p,title)=>{
  await p.locator('#canvas').press('Control+k');
  await p.locator('#command-input').fill('新建空白导图');
  await p.locator('#command-input').press('Enter');
  await p.locator('#prompt-input').fill(title);
};
async function create(p,title,shape){
  await p.locator('#modal-actions .primary').click();
  await until(async()=>(await maps()).some(m=>m.title===title && m.appearance.nodeShape===shape),'new blank map '+title);
}
async function upgradeRules(migrated) {
  // Exercise the shipped WebView controls, then the other profile's real
  // blank-map command. The fifth map is the empty map made by the desktop.
  const source=migrated.at(-1);
  assert.equal(await d.evaluate(()=>Zhijian.getDocument().activeId),source.id);
  if(await d.evaluate(()=>Zhijian.getState().inspectorCollapsed))await d.locator('#canvas').press('F4');
  await d.locator('[data-inspector-tab="diagram"]').click();
  assert.equal(await d.locator('#appearance-content>details[open]').count(),0);
  await d.locator('[data-level="first"]').first().click();
  await d.locator('[data-toggle="fontWeight"]').click();
  await d.locator('[data-more]').click();
  await d.locator('[data-toggle="fontItalic"]').click();
  await d.locator('[data-toggle="fontUnderline"]').click();
  const rule={fontWeight:600,fontItalic:true,fontUnderline:true};
  await until(async()=> (await maps()).at(-1).levelStyles?.first?.fontUnderline,'write level rules');
  assert.deepEqual((await maps()).at(-1).levelStyles.first,rule);
  await d.locator('[data-qisi-style="default"]').click();
  await until(async()=>{
    const state=await styles();
    return state.items.find(t=>t.id===state.defaultId)?.levelStyles?.first?.fontUnderline;
  },'desktop default');
  await prompt(page,'browser-levels');
  await create(page,'browser-levels','diamond');
  const entered=(await maps()).at(-1);
  assert.deepEqual(entered.levelStyles.first,rule);
  assert.equal(Object.keys(entered.nodes).length,1);
  const canvas=page.locator('#canvas');
  await page.locator('.map-node[data-id="'+entered.rootId+'"]').click();
  await canvas.press('Tab');
  const editor=page.locator('#inline-editor');
  await editor.fill('inherited');
  await editor.press('Enter');
  const id=await page.evaluate(()=>Zhijian.getState().selectedId);
  const label=page.locator('.map-node[data-id="'+id+'"] .node-title');
  const emphasis=()=>label.evaluate(el=>{
    const s=getComputedStyle(el);return [s.fontWeight,s.fontStyle,s.textDecorationLine];
  });
  assert.deepEqual(await emphasis(),['600','italic','underline']);
  for(const key of ['b','i','u'])await canvas.press('Control+'+key);
  assert.deepEqual(await emphasis(),['400','normal','none']);
  await until(async()=> (await maps()).at(-1).nodes[id]?.fontUnderline===false,'manual overrides');
  await d.waitForFunction(id=>Zhijian.getDocument().maps.at(-1).nodes[id]?.fontItalic===false,id);
  const saved=(await maps()).at(-1).nodes[id];
  assert.deepEqual([saved.fontWeight,saved.fontItalic,saved.fontUnderline],[400,false,false]);
  assert(!Object.hasOwn(saved,'fontSize'));
  assert.deepEqual((await maps()).slice(0,4),migrated.slice(0,4));
  console.log('PASS WebView theme -> browser new map -> inherited child -> manual switches -> peer');

  // Keep live native text and the camera while opening and dragging the panel.
  await d.locator('.map-node[data-id="'+source.rootId+'"]').dblclick();
  const nativeEditor=d.locator('#inline-editor');
  await nativeEditor.fill('unsent native check');
  const view=await d.evaluate(()=>Zhijian.getState().view);
  await nativeEditor.press('F4');
  if(await d.evaluate(()=>Zhijian.getState().inspectorCollapsed))await nativeEditor.press('F4');
  const handle=d.locator('#inspector-resizer');
  const box=await handle.boundingBox();
  const oldWidth=(await d.locator('#inspector-dock').boundingBox()).width;
  const viewport=await d.evaluate(()=>innerWidth);
  const maximum=Number(await handle.getAttribute('aria-valuemax'));
  assert.equal(maximum,Math.min(560,Math.max(252,viewport-460)));
  await d.mouse.move(box.x+box.width/2,box.y+box.height/2);
  await d.mouse.down();await d.mouse.move(box.x-32,box.y+box.height/2,{steps:6});await d.mouse.up();
  const newWidth=(await d.locator('#inspector-dock').boundingBox()).width;
  // At high DPI there may be no room to enlarge the dock without losing the canvas.
  if(viewport<=712)assert.deepEqual([oldWidth,newWidth],[252,252]);
  else assert(newWidth>oldWidth && newWidth<=maximum);
  assert.equal(Number(await handle.getAttribute('aria-valuenow')),newWidth);
  console.log('WebView resize',JSON.stringify({viewport,oldWidth,newWidth,maximum}));
  assert.equal(await nativeEditor.innerText(),'unsent native check');
  assert(await nativeEditor.evaluate(el=>document.activeElement===el));
  assert.deepEqual(await d.evaluate(()=>Zhijian.getState().view),view);
  assert.equal((await maps())[4].title,source.title);
  await nativeEditor.press('Escape');
  console.log('PASS WebView resize preserves focus, live text, stored title and view');

  const before=await get('library');
  if(!await page.locator('#sidebar').isVisible())await page.locator('.brand-toggle').click();
  await page.locator('[data-v2-nav="library"]').click();
  await page.locator('#section-menu:enabled').click();
  await page.getByRole('menuitem',{name:'新建分区…',exact:true}).click();
  await page.locator('#prompt-input').fill('package-section');
  await page.locator('#modal-actions').getByRole('button',{name:'创建',exact:true}).click();
  const catalog=()=>d.evaluate(async()=> (await __qisiHostV2.sections.read()).state);
  await until(async()=>(await catalog()).sections.length===1,'section cross-window');
  const section=(await catalog()).sections[0].id;
  await page.locator('#section-filter').selectOption('');
  await page.locator('[data-map-menu="'+entered.id+'"]').click();
  await page.getByRole('menuitem',{name:'移动到分区…',exact:true}).click();
  await page.locator('#section-target').selectOption(section);
  await page.locator('#modal-actions').getByRole('button',{name:'移动',exact:true}).click();
  await until(async()=>(await catalog()).membership[entered.id]===section,'section assignment');
  assert.deepEqual(await get('library'),before);
  await close();await launch(current);await openBrowser();
  assert.equal((await catalog()).membership[entered.id],section);
  assert.deepEqual(await get('library'),before);
  assert.deepEqual((await d.evaluate(()=>QisiStyleDefaults.forNewMap())).levelStyles.first,rule);
  assert.equal((await maps()).at(-1).nodes[id].fontItalic,false);
  console.log('PASS section membership and styles survive packaged restart without a document write');
  await close();

  // Do not point an old program at a new-format primary. The built-in CLI
  // creates a separate verified copy; the old WebView opens only that copy.
  const directory=path.join(home,'data','maps','_meta','compat-rc4');
  const shots=fs.readdirSync(directory).filter(x=>x.startsWith('documents-'));
  assert.equal(shots.length,1);
  const src=path.join(directory,shots[0]),to=path.join(home,'rollback-copy');
  const cli=(...args)=>JSON.parse(execFileSync(path.join(current,'runtime','node.exe'),
    ['local/compat.mjs',...args],{cwd:current,encoding:'utf8',windowsHide:true}));
  assert.equal(cli('verify',src).maps,migrated.length);
  assert.equal(cli('restore',src,to).maps,migrated.length);
  await launch(old,to);
  return before;
}
async function run(){
  port=await nextPort();origin='http://127.0.0.1:'+port;
  fs.writeFileSync(path.join(home,'settings.json'),JSON.stringify({port}));
  browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH||undefined,
    args:['--disable-background-networking','--proxy-server=http://127.0.0.1:0']});
  page=await browser.newPage({serviceWorkers:'block',viewport:{width:1340,height:850}});
  await page.route(u=>u.origin!==origin,r=>r.abort());
  await launch(old);await openBrowser();
  await edit(d,1,'legacy-original');
  const a=await seedStyles(d,'ellipse'),b=await seedStyles(page,'diamond');
  const edited=(await maps())[0];
  await close();
  // The 1.4.2 browser may flush its own fit() on pagehide. Freeze the actual
  // final v1 bytes after the old service exits, before v2 can touch this file.
  const original=path.join(home,'data','maps','map-'+edited.id+'.qisi.json');
  const bytes=fs.readFileSync(original);
  const before=JSON.parse(bytes);
  assert.deepEqual(before,{...edited,view:before.view});
  console.log('PASS original',prior,'WebView edit persisted and closed');
  await launch(current);
  await until(async()=>(await styles()).items.length===30,'first legacy profile');
  await openBrowser();
  await until(async()=>(await styles()).items.length===60,'second legacy profile');
  assert.deepEqual((await maps())[0],before);
  assert(fs.readFileSync(original).equals(bytes),'migration changed the old map bytes');
  assert.equal((await styles()).defaultCandidates.length,2);
  await prompt(page,'skip');
  const options=page.locator('#modal-body [data-default-candidate]');
  await options.nth(1).waitFor();
  await create(page,'skip','ellipse');
  assert.equal((await styles()).defaultCandidates.length,2);
  await prompt(page,'resolved');await options.nth(1).waitFor();
  await page.route(origin+'/api/qisi/styles',route=>route.request().method()==='PUT'?route.abort():route.continue());
  await options.nth(1).click();
  const retry=page.locator('#modal-body [data-style-retry="resolve"]');
  await retry.waitFor();
  assert.equal((await styles()).defaultResolved,false);
  await page.unroute(origin+'/api/qisi/styles');await retry.click();
  await options.first().waitFor({state:'detached'});
  await create(page,'resolved','diamond');
  assert.equal((await maps()).find(m=>m.title==='skip').appearance.nodeShape,'ellipse');
  assert.equal((await styles()).defaultResolved,true);
  console.log('PASS 30+30, skipped default, failed PUT, explicit retry, preserved both styles');
  await edit(d,2,'candidate-edit');
  const chosen=await styles();
  for(let i=0;i<2;i++) {
    await close();await launch(current);await openBrowser();
    assert.deepEqual(await styles(),chosen);
    for(const [p,src] of [[d,a],[page,b]]) {
      assert.equal(await p.evaluate(k=>localStorage.getItem(k),src.key),src.raw);
      assert.equal((await p.evaluate(()=>QisiStyleDefaults.forNewMap())).appearance.nodeShape,'diamond');
    }
    await prompt(d,'native-'+i);
    assert.equal(await d.locator('#modal-body [data-default-candidate]').count(),0);
    await create(d,'native-'+i,'diamond');
  }
  const migrated=await maps();
  assert.equal(migrated.length,5);
  assert.equal(migrated[0].nodes['organize-1'].title,'legacy-original');
  assert.equal(migrated[0].nodes['organize-2'].title,'candidate-edit');
  console.log('PASS two native restarts, unchanged originals, no repeated decisions');
  let modern;
  if(withRules)modern=await upgradeRules(migrated);
  else {await close();await launch(old);}
  assert.deepEqual(await maps(),migrated);
  const shown=await d.evaluate(()=>Zhijian.getDocument().maps);
  assert.deepEqual(shown.map(m=>m.id),migrated.map(m=>m.id));
  assert.equal(shown[0].nodes['organize-2'].title,'candidate-edit');
  assert.equal(shown[0].nodes['organize-1'].title,'legacy-original');
  assert.equal(await d.evaluate(k=>localStorage.getItem(k),a.key),a.raw);
  if(withRules)await edit(d,2,'rollback copy only');
  await close();
  if(withRules){
    await launch(current);
    assert.deepEqual(await get('library'),modern);
    await close();
    console.log('PASS old WebView edited only its restored copy, newer library unchanged');
  }
  assert.deepEqual(errors,[]);
  console.log('PASS rollback to',prior,'WebView, five maps, edits and legacy style store intact');
}
run().catch(err=>{console.error(err);process.exitCode=1}).finally(async()=>{
  if(child && child.exitCode===null)child.kill();
  await browser?.close();
});
