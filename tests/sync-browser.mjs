import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import path from 'node:path';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {start} from '../local/server.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH||'playwright');
const dataDir=await mkdtemp(path.join(tmpdir(),'qisi-sync-'));
const app=await start({port:0,dataDir}),browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH||undefined});
const errors=[];
try{
 const pages=await Promise.all([1,2].map(async()=>{
  const page=await browser.newPage({viewport:{width:1390,height:840}});
  page.setDefaultTimeout(7500);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>{errors.push(d.type());d.dismiss()});
  await page.goto(app.origin+'/');await page.locator('#qisi-disk-pill').waitFor({state:'attached'});
  await page.evaluate(()=>window.token='unchanged');
  return page;
 }));
 const [a,b]=pages;
 const node=(p,n)=>p.locator('.map-node[data-id="organize-'+n+'"]');
 const startEdit=async(p,n,title)=>{await node(p,n).dblclick();await p.locator('#inline-editor').fill(title);};
 const finish=p=>p.locator('#inline-editor').press('Enter');
 const edit=async(p,n,title)=>{await startEdit(p,n,title);await finish(p)};
 const expect=async(p,n,title)=>{
  try{await node(p,n).filter({hasText:title}).waitFor()}
  catch(e){console.log('sync failure',await p.locator('#qisi-disk-pill').textContent(),errors);throw e}
 };
 const disk=async()=> (await (await fetch(app.origin+'/api/qisi/library')).json()).library.maps[0].nodes;
 const now=Date.now();
 await edit(a,1,'A-synced');await expect(b,1,'A-synced');
 console.log('A to B incl. double click and autosave',Date.now()-now);
 await edit(b,2,'B-synced');await expect(a,2,'B-synced');
 await a.locator('#canvas').press('Control+z');
 await node(b,1).filter({hasText:'A-synced'}).waitFor({state:'hidden'});
 assert.equal((await disk())['organize-2'].title,'B-synced');
 console.log('B to A and undo preserved peer');
 await startEdit(b,2,'B-parallel');
 await edit(a,1,'A-parallel');await expect(b,1,'A-parallel');
 assert.equal(await b.locator('#inline-editor').textContent(),'B-parallel');
 await finish(b);
 await expect(a,2,'B-parallel');await expect(b,1,'A-parallel');
 const saved=await disk();
 assert.equal(saved['organize-1'].title,'A-parallel');
 assert.equal(saved['organize-2'].title,'B-parallel');
 for(const p of pages)assert.equal(await p.evaluate(()=>window.token),'unchanged');
 console.log('simultaneous distinct nodes, no navigation');
 await startEdit(a,1,'A-local');await edit(b,1,'B-committed');await b.waitForTimeout(800);await finish(a);
 await a.locator('#qisi-disk-pill.is-conflict').waitFor();
 assert.equal((await disk())['organize-1'].title,'B-committed');
 assert(await a.evaluate(()=>Object.values(localStorage).some(v=>v.includes('A-local'))));
 assert.deepEqual(errors,[]);
 console.log('same node protected, no dialog');
}finally{await browser.close();await app.close()}
