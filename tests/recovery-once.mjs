// Real v2 HTTP/SSE, independent browser profiles, no desktop controls.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import path from 'node:path';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {Library} from '../local/library.mjs';
import {start} from '../local/server.mjs';
import build from '../v2/build.cjs';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH||'playwright');
const dataDir=await mkdtemp(path.join(tmpdir(),'qisi-first-click-'));
const seed=build.data();
seed.libraryId='first-click';
seed.revision='v1';
const first=seed.maps[0].id,second='other';
seed.maps.push({...structuredClone(seed.maps[0]),id:second});
const maps=path.join(dataDir,'maps');
await new Library(maps).init(seed);
const app=await start({port:0,updates:false,dataDir});
let browser;
const errors=[];
const file=id=>readFile(path.join(maps,'map-'+id+'.qisi.json'),'utf8');
const disk=async()=> (await (await fetch(app.origin+'/api/qisi/library')).json()).library.maps;
const title=(m,n=1)=>m.nodes['organize-'+n].title;
async function open(ctx) {
  const p=await ctx.newPage();
  p.setDefaultTimeout(13000);
  p.on('pageerror',e=>errors.push(e.message));
  await p.goto(app.origin+'/');
  await p.locator('#qisi-disk-pill').waitFor({state:'attached'});
  return p;
}
async function edit(p,n,value,finish=true) {
  await p.locator('.map-node[data-id="organize-'+n+'"]').dblclick();
  const input=p.locator('#inline-editor');
  await input.fill(value);
  if(finish)await input.press('Enter');
}
async function saved(id,value) {
  const deadline=Date.now()+15000;
  while(Date.now()<deadline) {
    const rows=await disk();
    if(title(rows.find(m=>m.id===id))===value && title(JSON.parse(await file(id)))===value)return;
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  throw Error('disk did not confirm '+value);
}
try {
  browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH||undefined,
    args:['--disable-background-networking','--proxy-server=http://127.0.0.1:0']});
  const ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:1380,height:840}});
  const peer=await browser.newContext({serviceWorkers:'block',viewport:{width:1380,height:840}});
  let a=await open(ctx);
  const b=await open(peer);
  await edit(a,1,'not submitted',false);
  await edit(b,1,'peer final');await saved(first,'peer final');
  assert.equal(await a.locator('#inline-editor').textContent(),'not submitted');
  await a.close();
  const original=await file(first);
  assert.equal(title(JSON.parse(original)),'peer final');
  a=await open(ctx);
  // Schedule a fresh fit even if this machine already finished the initial one.
  await a.locator('#canvas').press('1');
  await a.locator('#qisi-drafts-btn').click();
  const copy=a.locator('[data-restore-draft]').first();
  await copy.waitFor();
  const diff=await a.locator('.qisi-draft-comparison').first().innerText();
  assert(diff.includes('not submitted') && diff.includes('peer final'));
  // Hit the short interval between fit() scheduling and its local save.
  // No content is being edited. Only one click, without retries or sleeps.
  await copy.evaluate(button=>{
    window.recoveryClicks=[];
    button.addEventListener('click',()=>window.recoveryClicks.push(Zhijian.getState().dirty),true);
  });
  await a.waitForFunction(()=>Zhijian.getState().dirty,null,{polling:10,timeout:2000});
  await copy.click();
  const hit=await a.evaluate(()=>({
    clicks:window.recoveryClicks,
    open:document.getElementById('qisi-drafts-dialog')?.open,
    toast:document.getElementById('toasts').innerText
  }));
  console.log('first click',hit);
  assert.deepEqual(hit.clicks,[true]);
  assert(!hit.open && !hit.toast.includes('请先处理当前编辑'));
  await b.waitForFunction(()=>Zhijian.getDocument().maps.length===3);
  const after=await disk();
  assert.equal(title(after[2]),'not submitted');
  assert((await file(first))===original);
  await a.reload();
  await a.waitForFunction(id=>Zhijian.getDocument().activeId===id,after[2].id);
  console.log('PASS one click, recovered copy, original unchanged, active copy on reload');

  const switchMap=id=>a.evaluate(id=>{
    const button=document.createElement('button');button.dataset.map=id;document.body.append(button);
    button.click();button.remove();
  },id);
  await switchMap(first);
  await edit(a,1,'conflict-local',false);
  await edit(b,1,'conflict-peer');await saved(first,'conflict-peer');
  await a.locator('#inline-editor').press('Enter');
  await a.locator('#qisi-disk-pill.is-conflict').waitFor();
  const peerBytes=await file(first);
  await switchMap(second);
  await edit(a,1,'legal second');
  await edit(a,2,'unsubmitted second',false);
  await saved(second,'legal second');
  assert.equal(await a.locator('#inline-editor').textContent(),'unsubmitted second');
  assert.equal(await file(first),peerBytes);
  assert.equal(title((await disk())[1],2),title(seed.maps[1],2));
  assert(await a.evaluate(()=>Object.values(localStorage).some(s=>s.includes('conflict-local'))));
  assert.deepEqual(errors,[]);
  console.log('PASS another map saves while conflict and live text stay local');
} finally {
  for (const ctx of browser?.contexts()||[])await ctx.close();
  await browser?.close();
  await app.close();
  await rm(dataDir,{recursive:true,force:true});
}
