import {strict as assert} from 'node:assert';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fixture} from './update-fixture.mjs';

const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH||undefined});
async function run(name,fn) {
  const f=await fixture(), app=await f.launch();
  const ctx=await browser.newContext({viewport:{width:1360,height:840},serviceWorkers:'block'});
  const p=await ctx.newPage();
  const errors=[];p.on('pageerror',e=>errors.push(e.message));
  p.setDefaultTimeout(45000);
  await ctx.route(url=>url.origin!==app.origin,route=>route.abort());
  const read=async()=>(await (await fetch(app.origin+'/api/qisi/library')).json());
  const status=p.locator('#qisi-update');
  const node=p.locator('.map-node[data-id="organize-1"]');
  const open=async()=>{
    await p.goto(app.origin+'/');
    await node.waitFor();
    await status.waitFor({state:'attached'});
  };
  try {
    await fn({...f,app,p,open,read,status,node});
    assert.deepEqual(errors,[]);
    console.log('PASS',name);
  } finally {
    await ctx.close();await app.close();
    await fs.rm(f.dir,{recursive:true,force:true});
  }
}
try {
  await run('prompt, edit guard, one click, version change, files and preferences survive',async ({p,open,node,status,read,app,dataDir})=>{
    await open();
    await status.filter({hasText:'更新到 v20.0.0'}).waitFor({state:'attached'});
    await p.locator('#qisi-settings.has-update').waitFor();
    const key=await p.evaluate(()=>Zhijian.getState().storageKey);
    await p.evaluate(k=>localStorage.setItem(k+':test-preference','kept'),key);
    await node.dblclick();
    const edit=p.locator('#inline-editor');
    await edit.fill('升级前最后一笔');
    await p.locator('#qisi-settings').click();await status.click();
    await p.locator('#qisi-update-dialog').filter({hasText:'正在编辑'}).waitFor();
    await p.keyboard.press('Escape');
    if(await edit.isVisible())await edit.press('Enter');
    await p.waitForFunction(()=>!Zhijian.getState().dirty&&document.querySelector('#qisi-disk-pill').textContent.includes('硬盘直存'));
    const before=await read();
    assert.equal(before.library.maps[0].nodes['organize-1'].title,'升级前最后一笔');
    const meta=path.join(dataDir,'maps','_meta','library-meta.json');
    const raw=await fs.readFile(meta);
    await p.locator('#qisi-settings').click();await status.click();
    await p.locator('body[data-upgrade-proof="20"]:not([inert])').waitFor();
    await p.waitForURL(app.origin+'/');
    assert((await node.textContent()).includes('升级前最后一笔'));
    assert.equal(await p.evaluate(k=>localStorage.getItem(k+':test-preference'),key),'kept');
    assert.equal(await p.evaluate(()=>Zhijian.getState().storageKey),key);
    assert.deepEqual(await fs.readFile(meta),raw);
    assert.deepEqual(await read(),before);
    await p.reload();
    await p.locator('body[data-upgrade-proof="20"]').waitFor();
    await node.dblclick();await edit.fill('升级后修改');await edit.press('Enter');
    await p.waitForFunction(()=>!Zhijian.getState().dirty&&document.querySelector('#qisi-disk-pill').textContent.includes('硬盘直存'));
    assert.equal((await read()).library.maps[0].nodes['organize-1'].title,'升级后修改');
  });
  await run('edit during transfer cancels activation',async ({p,open,node,status,feed,read})=>{
    await open();
    await status.filter({hasText:'更新到 v20.0.0'}).waitFor({state:'attached'});
    let release;
    feed.gate=new Promise(resolve=>{release=resolve});
    try {
      await p.locator('#qisi-settings').click();await status.click();await node.dblclick();await p.locator('#inline-editor').fill('下载期间的新输入');
    } finally {release();}
    await p.locator('#qisi-update-dialog').filter({hasText:'暂停切换'}).waitFor();
    assert.equal(await p.locator('body').getAttribute('data-upgrade-proof'),null);
    const draft=await p.evaluate(()=>Object.keys(localStorage).some(k=>k.includes(':draft:v1:')&&localStorage[k].includes('下载期间的新输入')));
    // The dialog can blur the field. An already confirmed write clears its draft.
    if (!draft) assert.equal((await read()).library.maps[0].nodes['organize-1'].title,'下载期间的新输入');
  });
  await run('crashed trial returns to the prior editor',async ({p,open,read,status,issue,feed})=>{
    await issue('21.0.0',async dir=>{
      const file=path.join(dir,'qisi.html');
      const html=await fs.readFile(file,'utf8');
      await fs.writeFile(file,html.replace('window.QisiApp=Object.freeze','window.NoEditor=Object.freeze'));
    });
    feed.version='21.0.0';
    await open();
    await status.filter({hasText:'更新到 v21.0.0'}).waitFor({state:'attached'});
    const before=await read();
    await p.locator('#qisi-settings').click();await status.click();
    await p.locator('#qisi-update-dialog').filter({hasText:'已回到可用版本'}).waitFor();
    assert(await p.evaluate(()=>!!window.QisiApp));
    assert.deepEqual(before,await read());
  });
  await run('source edits protected, including unpublished higher local version',async ({p,open,root,status})=>{
    await fs.appendFile(path.join(root,'qisi.html'),'<!-- private change -->');
    await open();
    await status.filter({hasText:'已保护'}).waitFor({state:'attached'});
    await p.locator('#qisi-settings').click();await status.click();
    await p.locator('#qisi-update-dialog').filter({hasText:'已阻止覆盖'}).waitFor();
    assert.equal(await p.locator('#qisi-update-dialog .apply').count(),0);
  });
} finally {await browser.close();}
