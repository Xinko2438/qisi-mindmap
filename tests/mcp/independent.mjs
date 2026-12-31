// Real same-origin UI and service, no model, other profile, or external site.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import path from 'node:path';
import {readdir} from 'node:fs/promises';
import {setupMcp} from './fixture.mjs';
import {closeHeadlessBrowser} from './browser-close.mjs';
import P from '../../src/portable-map.js';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH||'playwright');
const t={after(fn){this.cleanup=fn;}};
const fx=await setupMcp(t);
let host,browser;
const errors=[],requests=[];
const ok=x=>{assert.equal(x.value.ok,true,x.value.code);return x.value.value;};
async function screen(){
 const c=await browser.newContext({serviceWorkers:'block',acceptDownloads:true,viewport:{width:1152,height:810}});
 await c.route(u=>u.origin!==fx.origin,r=>r.abort());
 const p=await c.newPage();p.setDefaultTimeout(16000);
 p.on('pageerror',e=>errors.push(e.message));
 p.on('request',r=>{if(r.url().includes('/mcp/'))requests.push(r.url())});
 p.on('response',async r=>{
  if(!r.url().includes('/mcp/ui/'))return;
  const action=r.url().split('/').pop();
  const payload=await r.json().catch(()=>null);
  if(action==='window'){
   const {dirty,editing,busy}=r.request().postDataJSON();
   console.log('editor',Date.now(),dirty,editing,busy);
  }else if(action!=='state')console.log('settings',Date.now(),action,payload?.ok,payload?.code);
 });
 await p.goto(fx.origin+'/');await p.locator('#qisi-settings').waitFor();return p;
}
const open=async p=>{await p.locator('#qisi-settings').click();await p.locator('#qisi-mcp-open').click();await p.locator('#qisi-mcp-dialog').waitFor();};
try{
 host=await chromium.launchServer({headless:true,executablePath:process.env.BROWSER_PATH,args:['--disable-background-networking','--proxy-server=http://127.0.0.1:0']});
 browser=await chromium.connect(host.wsEndpoint());
 const p=await screen(),other=await screen();
 await p.waitForTimeout(1900);
 assert.equal(requests.length,0,'disabled MCP must not emit idle or focus writes');
 assert(!(await readdir(fx.metaDir)).includes('mcp-windows'));
 console.log('PASS disabled: two new windows, no MCP writes');
 await open(p);
 await p.selectOption('#qisi-mcp-map','map-a');await p.selectOption('#qisi-mcp-branch','branch-a');
 assert.equal(await p.locator('#qisi-mcp-dialog input:checked').count(),0);
 await p.locator('[data-action="rename"]').check();
 await p.locator('#qisi-mcp-grant').click();
 const grantId=(await p.locator('[data-qisi-grant-id]').innerText()).trim();
 const original=await fx.bytes();
 const prepare=()=>fx.tool('qisi_prepare_branch',{grantId});
 const v=ok(await prepare());
 const changes=[{type:'rename',nodeId:'task-a',title:'new title'},{type:'rename',nodeId:'second-a',title:'second title'}];
 const cmd={grantId,operationId:'title-batch',baseVersion:v.version,changes};
 const review=ok(await fx.tool('qisi_apply_branch_changes',cmd));
 assert.equal(review.status,'pending_human_review');
 assert.deepEqual(await fx.bytes(),original);
 await p.locator('[data-qisi-review-preview]').first().click();
 const diff=await p.locator('.qisi-mcp-diff').innerText();
 assert(diff.includes('准备事项')&&diff.includes('new title')&&diff.includes('second title'));
 await p.locator('[data-qisi-review-approve]').click();
 await other.locator('.map-node[data-id="task-a"]').filter({hasText:'new title'}).waitFor();
 assert.equal(ok(await fx.tool('qisi_apply_branch_changes',cmd)).status,'duplicate');
 const node=other.locator('.map-node[data-id="task-a"]');
 await node.dblclick();
 const editor=other.locator('#inline-editor');await editor.fill('human retained');await other.waitForTimeout(260);
 const denied=await prepare();
 assert(!denied.value.ok && denied.value.code==='input_active','editing peer must block tools');
 await editor.press('Enter');
 await other.waitForFunction(()=>!Zhijian.getState().dirty&&document.querySelector('#qisi-disk-pill[aria-busy="false"]')?.textContent.includes('硬盘直存'));
 assert.equal((await fx.get()).library.maps[0].nodes['task-a'].title,'human retained');
 // Editor reconciliation resumes after an open modal closes. Reopen
 // settings on the verified new version before inspecting the undo.
 await p.locator('#qisi-mcp-dialog').getByRole('button',{name:'关闭',exact:true}).click();
 await p.waitForFunction(()=>Zhijian.getDocument().maps[0].nodes['task-a'].title==='human retained');
 await open(p);
 await p.locator('[data-qisi-undo-preview="title-batch"]').click();
 await p.locator('.qisi-mcp-recovery').waitFor();
 const [download]=await Promise.all([p.waitForEvent('download'),p.locator('.qisi-mcp-recovery').click()]);
 const file=Buffer.concat(await (await download.createReadStream()).toArray());
 const copy=P.parse(file);
 assert.equal(copy.nodes['task-a'].title,'准备事项');
 assert.equal(copy.nodes['second-a'].title,'执行事项');
 assert(!file.toString().includes('OUTSIDE_ONLY')&&!file.toString().includes('human retained'));
 assert.equal(copy.nodes['task-a'].note,'TASK_NOTE_a');
 assert.equal((await fx.get()).library.maps[0].nodes['task-a'].title,'human retained');
 assert.deepEqual((await fx.bytes()).get('map-b.qisi.json'),original.get('map-b.qisi.json'));
 assert.deepEqual(errors,[]);
 console.log('PASS two-profile input protection, human preview, retry, native single-map recovery and untouched peer');
}finally{
 for(const ctx of browser?.contexts()||[])await ctx.close().catch(()=>{});
 if(host){let timer;await Promise.race([host.close().catch(()=>{}),new Promise(r=>{timer=setTimeout(()=>{host.process()?.kill();r()},6000)})]);clearTimeout(timer);}
 await browser?.close().catch(()=>{});await t.cleanup();
}
