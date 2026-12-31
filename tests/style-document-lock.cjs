// Start two profiles before B is committed. The second Library writes B
// without delivering an SSE invalidation to the two open pages. Hold a real
// document install until both actual blank-map commands request the catalog.
'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict'),{syncBuiltinESMExports}=require('node:module');
const {chromium}=require(process.env.PLAYWRIGHT_PATH),sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function probe(){
 const {start}=await import('../local/server.mjs'),{Library}=await import('../local/library.mjs');
 const tmp=path.resolve(__dirname,'..','.tmp');
 await fs.mkdir(tmp,{recursive:true});
 const dataDir=await fs.mkdtemp(path.join(tmp,'race-newmap-'));
 let browser,app,release;
 const original=fs.link;
 try {
  const store=new Library(path.join(dataDir,'maps')),initial=await store.init(),{libraryId}=initial.library;
  app=await start({port:0,updates:false,dataDir});
  assert(![4380,4393,47831].includes(+new URL(app.origin).port));
  browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH,args:['--disable-background-networking','--proxy-server=http://127.0.0.1:0']});
  const style=async(id,shape)=>{
    const {state,version}=await store.styles(libraryId);
    state.items.push({id,kind:'theme',name:id,layout:'left',appearance:{nodeShape:shape}});state.defaultId=id;state.defaultResolved=true;
    const done=await store.commit('styles',{libraryId,state,baseVersion:version,opId:'set-'+id});
    assert.equal(done.status,'applied');
  };
  const open=async(name,expected)=>{
    const page=await browser.newPage({serviceWorkers:'block',viewport:{width:1360,height:810}});
    await page.route(u=>u.origin!==app.origin||u.pathname.includes('open-maps-folder'),r=>r.abort());
    await page.goto(app.origin+'/');page.setDefaultTimeout(12000);
    await page.waitForFunction(()=>window.QisiApp&&window.QisiStyleDefaults);
    assert.equal(await page.evaluate(async()=> (await QisiStyleDefaults.forNewMap())?.appearance.nodeShape??null),expected);
    await page.locator('#canvas').press('Control+k');await page.locator('#command-input').fill('新建空白导图');
    await page.locator('#command-input').press('Enter');await page.locator('#prompt-input').fill(name);
    return page;
  };
  const cold=await open('cold',null);
  await style('A','ellipse');
  const warm=await open('warm','ellipse');
  await style('B','diamond');
  const first=initial.library.maps[0],file=path.join(dataDir,'maps',initial.files.get(first.id).name);
  first.nodes['organize-1'].title='forced autosave';
  let hit;const startWrite=new Promise(r=>hit=r),resume=new Promise(r=>release=r);
  fs.link=async(from,to)=>{if(to===file){hit();await resume}return original(from,to)};
  syncBuiltinESMExports();
  const gate=store.commit('documents',{libraryId,baseVersion:initial.diskVersion,libraryText:JSON.stringify(initial.library),opId:'autosave',shared:[],deleteIds:[],putIds:[first.id]});
  await Promise.race([startWrite,gate.then(()=>{throw Error('no hold')})]);
  const clients=[cold,warm],route=app.origin+'/api/qisi/styles';
  const pending=clients.map(p=>p.waitForRequest(route,{timeout:3500}));
  const reads=clients.map(p=>p.waitForResponse(route,{timeout:5000}));
  const clicks=clients.map(p=>p.locator('#modal-actions .primary').click());
  await Promise.all(pending);
  await sleep(70);
  release();assert.equal((await gate).status,'applied');
  const replies=await Promise.all(reads);await Promise.all(clicks);
  assert.deepEqual(replies.map(r=>r.status()),[200,200]);
  for(const r of replies)assert.equal((await r.json()).state.defaultId,'B');
  for(const [idx,p] of clients.entries()){
   const title=['cold','warm'][idx];
   await p.waitForFunction(t=>Zhijian.getDocument().maps.some(m=>m.title===t),title);
   const result=await p.evaluate(t=>Zhijian.getDocument().maps.find(m=>m.title===t).appearance.nodeShape,title);
   assert.equal(result,'diamond');
  }
  const deadline=Date.now()+12000;
  while(Date.now()<deadline){
    const lib=(await (await fetch(app.origin+'/api/qisi/library')).json()).library;
    if(['cold','warm'].every(t=>lib.maps.some(m=>m.title===t&&m.appearance.nodeShape==='diamond')))break;
    await sleep(100);
  }
  for(const p of clients){
    await p.reload();
    const persisted=await p.evaluate(()=>Zhijian.getDocument().maps.filter(m=>['warm','cold'].includes(m.title)).map(m=>m.appearance.nodeShape));
    assert.deepEqual(persisted,['diamond','diamond']);
  }
  console.log('PASS two independent profiled blank-map commands, previously none/A, actual B while write held, HTTP 200+200, both B on reload');
 } finally {
  release?.();fs.link=original;syncBuiltinESMExports();
  for(const ctx of browser?.contexts()||[])await ctx.close();
  await browser?.close();await app?.close();
  assert.equal(path.dirname(dataDir),tmp);await fs.rm(dataDir,{recursive:true,force:true});
 }
}
probe().catch(e=>{console.error(e.stack);process.exitCode=1})
