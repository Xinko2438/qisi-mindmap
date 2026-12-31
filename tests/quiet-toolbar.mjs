import assert from 'node:assert/strict';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {start} from '../local/server.mjs';
import {writeFile} from 'node:fs/promises';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH||'playwright');
const dataDir=await mkdtemp(path.join(tmpdir(),'quiet-test-'));
const app=await start({port:0,dataDir,updates:{storage:path.join(dataDir,'up'),feed:{release:async()=>({version:'1.4.2'})}}});
const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH||undefined});
try{
const p=await browser.newPage({viewport:{width:1360,height:760}});
p.setDefaultTimeout(7000);
let writes=0;
p.on('request',r=>{if(r.method()==='PUT')writes++});
await p.goto(app.origin+'/');await p.waitForTimeout(1900);
const status=p.locator('#qisi-disk-pill');
await status.evaluate(el=>{window.log=[];new MutationObserver(()=>log.push(el.textContent)).observe(el,{childList:true,subtree:true})});
const read=async()=>await(await fetch(app.origin+'/api/qisi/library')).json();
writes=0;
for(let i=0;i<4;i++){
 const {diskVersion,library}=await read();const map=library.maps[0];map.view.x+=3;
 // Simulate a peer changing the on-disk view without turning a local zoom into a write.
 await writeFile(path.join(dataDir,'maps','map-'+map.id+'.qisi.json'),JSON.stringify(map));
 assert.notEqual((await read()).diskVersion,diskVersion);
 await p.evaluate(()=>window.dispatchEvent(new Event('focus')));await p.waitForTimeout(300)

}
await p.waitForTimeout(450);
console.log('peer-only',await p.evaluate(()=>log),writes);
assert.equal(writes,0);
assert.deepEqual(await p.evaluate(()=>log),[]);
assert.equal(await p.locator('.topbar #format-painter-btn,.topbar #qisi-update').count(),0);
assert.equal(await p.locator('.topbar .qisi-disk-pill').count(),0);
assert.equal(await status.isVisible(),false);
await p.locator('#qisi-settings').click();
await p.locator('#qisi-folder').waitFor();
await p.locator('#qisi-save-status').filter({hasText:'硬盘直存'}).waitFor();
await p.locator('#qisi-update').click();
await p.locator('#qisi-update-dialog').waitFor();await p.keyboard.press('Escape');
await p.mouse.move(600,400);await p.mouse.wheel(0,90);await p.waitForTimeout(1300);
console.log('zoom',await p.evaluate(()=>log),writes);assert.equal(writes,0);assert.deepEqual(await p.evaluate(()=>log),[]);
const file=app.origin+'/api/qisi/library';
await p.route(file,async r=>{if(r.request().method()==='PUT')await new Promise(ok=>setTimeout(ok,1300));await r.continue()});
// The delayed write must contain a real edit. Zoom no longer sends data.
await p.locator('.map-node[data-id="organize-1"]').dblclick();
await p.locator('#inline-editor').fill('slow edit');
await p.locator('#inline-editor').press('Enter');await status.filter({hasText:'正在落盘'}).waitFor({state:'attached'});
assert.equal(await status.isVisible(),false);
assert.equal(await p.locator('.topbar .qisi-disk-pill').count(),0);
await status.filter({hasText:'硬盘直存'}).waitFor({state:'attached'});
assert.equal((await read()).library.maps[0].nodes['organize-1'].title,'slow edit');
console.log('PASS save state stays out of toolbar even on slow write');
await p.locator('#app-menu-button').click();
await p.getByRole('menuitem',{name:'连续格式刷',exact:true}).click();
assert.equal(await p.evaluate(()=>QisiFormatPainter.getState().mode),'locked');
await p.keyboard.press('Escape');
assert.equal(await p.evaluate(()=>QisiFormatPainter.getState().mode),null);
}finally{await browser.close();await app.close()}
