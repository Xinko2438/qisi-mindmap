// Public UI only. Save the real browser downloads, relocate them, open the
// page offline in a clean profile, then import the edited file into a peer.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtemp,realpath,mkdir,readFile,copyFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {start} from '../local/server.mjs';
import {Library} from '../local/library.mjs';
import model from '../local/model.cjs';
import P from '../src/portable-map.js';
import {fixture,inventory,content,title,dataURL} from './s3-fixture.mjs';
import {decodeTransfer,restoreLibrary} from '../tools/migrate-library.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH||'playwright');
const root=await realpath(tmpdir()),temp=await mkdtemp(path.join(root,'qisi-move-'));
const src=path.join(temp,'source'),copy=path.join(temp,'new machine');
const f=await fixture(src);
let browser,host,other;
const issues=[],writes=[];
async function page(url,allowed){
 const ctx=await browser.newContext({viewport:{width:1360,height:850},serviceWorkers:'block',acceptDownloads:true});
 await ctx.route(/^https?:/,r=>{
  if(allowed && new URL(r.request().url()).origin===allowed)return r.continue();
  issues.push('unexpected network request');return r.abort();
 });
 const p=await ctx.newPage();
 p.setDefaultTimeout(15000);
 p.on('pageerror',e=>issues.push(e.message));
 p.on('dialog',d=>{issues.push(d.type());d.dismiss()});
 p.on('request',req=>{if(req.url().endsWith('/library')&&req.method()==='PUT')writes.push(req.postDataJSON());});
 await p.goto(url);
 await p.locator('.map-node').first().waitFor();
 return p;
}
const command=async(p,text)=>{
 await p.locator('#app-menu-button').click();
 await p.locator('#popup-menu [role=menuitem]').filter({hasText:text}).first().click();
};
const item=(p,text)=>p.locator('#popup-menu [role=menuitem]').filter({hasText:text}).first();
const confirm=(p,name)=>p.locator('#modal-actions').getByRole('button',{name,exact:true});
async function download(p,button,name){
 const [d]=await Promise.all([p.waitForEvent('download'),button.click()]);
 const from=path.join(temp,name),to=path.join(copy,name);
 await d.saveAs(from);await copyFile(from,to);
 assert.deepEqual(await readFile(from),await readFile(to));
 return {file:to,text:await readFile(to,'utf8'),name:d.suggestedFilename()};
}
async function share(p,format,name){
 await command(p,'导出与备份');
 await item(p,'只导出当前导图').click();
 await p.locator('#modal-body').getByText(/可能含个人元信息/).waitFor();
 const d=await download(p,confirm(p,format==='html'?'独立网页 HTML':'单图文件 JSON'),name);
 assert(d.name.includes('单图'));assert(!d.text.includes('PRIVATE_MARKER'));
 assert(!d.text.includes(f.libraryId));assert(!d.text.includes('id="qisi-disk-state"'));
 return d;
}
async function active(p){
 return p.evaluate(()=>{const l=Zhijian.getDocument();return l.maps.find(m=>m.id===l.activeId);});
}
async function edit(p,value){
 const node=p.locator('.map-node[data-id="'+f.first+'"]');
 await node.locator('.node-title').first().click();
 await p.locator('#canvas').press('F2');
 const ed=p.locator('#inline-editor');await ed.fill(value);await ed.press('Enter');
 await node.locator('.node-title').filter({hasText:value}).first().waitFor();
 assert.equal((await active(p)).nodes[f.first].title,value);
}
async function saved(p){
 await p.waitForFunction(()=>!Zhijian.getState().dirty && document.querySelector('#qisi-disk-pill[aria-busy="false"]')?.textContent.includes('硬盘直存'));
}
async function importFile(p,file){
 await command(p,'导入');
 await p.locator('#import-input').setInputFiles(file);
 await confirm(p,'合并导入').waitFor();
 assert.equal(await confirm(p,'恢复整个资料库').count(),0);
}
try{
 await mkdir(copy);
 host=await start({port:0,dataDir:src,updates:false});
 assert(![4380,4393,47831].includes(+new URL(host.origin).port));
 browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH||undefined,
  args:['--disable-background-networking','--proxy-server=http://127.0.0.1:0']});
 const a=await page(host.origin+'/',host.origin);
 await saved(a);
 const plain=await share(a,'json','relocated.qisi.json');
 assert.deepEqual(content(P.parse(plain.text)),content(f.map));
 const html=await share(a,'html','editable.html');
 const embedded=JSON.parse(html.text.match(/<script id="seed" type="application\/json">([\s\S]*?)<\/script>/)[1]);
 assert.equal(embedded.maps.length,1);
 assert.deepEqual([embedded.docs,embedded.templates,embedded.snapshots],[[],[],[]]);
 assert.equal(Object.keys(embedded.imageAssets).length,1);
 assert.deepEqual(content(model.Content.unpack(embedded).maps[0]),content(f.map));
 assert.deepEqual(await inventory(f.dir),f.files);
 console.log('PASS real JSON and HTML downloads carry only the requested map, no peer markers or host state');
 const offline=await page(pathToFileURL(html.file).href);
 assert.deepEqual(content(await active(offline)),content(f.map));
 assert.equal(await offline.evaluate(()=>typeof window.__qisiHostV2),'undefined');
 assert(await offline.evaluate(async url=>{const i=new Image();i.src=url;await i.decode();return i.naturalWidth===1},dataURL));
 await edit(offline,'来自独立网页');
 await offline.waitForFunction(()=>!Zhijian.getState().dirty);
 await offline.reload();await offline.locator('.map-node').first().waitFor();
 const portable=await share(offline,'json','modified.qisi.json');
 const edited=P.parse(portable.text);
 assert.equal(edited.nodes[f.first].title,'来自独立网页');
 assert.equal(edited.nodes[f.first].note,f.map.nodes[f.first].note);
 assert.equal(edited.title,title);assert.equal(edited.title.length,320);
 assert.deepEqual(edited.levelStyles,f.map.levelStyles);
 assert.deepEqual(edited.nodes[f.next],f.map.nodes[f.next]);
 assert.deepEqual(edited.relations,f.map.relations);
 console.log('PASS offline editing, reopen and second export keep rich content, image, note, table, relation and 320-unit title');
 // Earlier exports and normal JSON imports can carry expanded level
 // styles without a native file envelope. Native .qisi.json stays strict.
 const bare=JSON.parse(plain.text).map;
 assert(bare?.levelStyles);
 const input=raw=>({name:'legacy.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(raw))});
 await importFile(a,input(bare));await confirm(a,'取消').click();
 for(const file of [{...input(bare),name:'missing-header.qisi.json'},input({...bare,futurePrivate:'PRIVATE_MARKER_DATA'})]){
  await a.locator('#import-input').setInputFiles(file);
  await a.locator('.toast').filter({hasText:'导入失败'}).last().waitFor();
  assert.equal(await confirm(a,'合并导入').count(),0);
  await a.locator('.toast').filter({hasText:'导入失败'}).last().waitFor({state:'detached'});
 }
 console.log('PASS old JSON preview preserves levels, missing native header and unsupported fields rejected');
 await importFile(a,plain.file);await confirm(a,'取消').click();
 assert.equal(writes.length,0);
 await importFile(a,portable.file);await confirm(a,'合并导入').click();
 await a.waitForFunction(()=>Zhijian.getDocument().maps.length===8);
 await saved(a);
 const disk=async()=>model.Content.unpack((await f.store.read()).library);
 const after=await disk(),added=after.maps.at(-1);
 assert.equal(after.maps.length,8);assert.notEqual(added.id,f.map.id);
 assert.deepEqual(content(added),content(edited));assert.equal(added.title,title);
 const now=await inventory(f.dir);
 for(const [n,v] of Object.entries(f.files))assert.equal(now[n],v);
 assert.equal((await f.store.sections(f.libraryId)).state.membership[added.id],undefined);
 console.log('PASS cancel writes nothing, same title imported with new ID, seven originals unchanged');
 const peer=await page(host.origin+'/',host.origin);
 await peer.waitForFunction(()=>Zhijian.getDocument().maps.length===8);
 await saved(peer);
 await edit(peer,'修改主图第一笔');await saved(peer);
 const wire=writes.at(-1),part=JSON.parse(wire.libraryText);
 assert.deepEqual(wire.putIds,[f.map.id]);assert.deepEqual(part.maps.map(m=>m.id),[f.map.id]);
 assert.equal(part.docs,undefined);assert.equal(part.templates,undefined);
 assert(!wire.libraryText.includes('PRIVATE_MARKER'));
 assert(!JSON.stringify(wire).includes(added.id));
 assert.deepEqual(Object.values(part.imageAssets),[dataURL]);
 assert.deepEqual(wire.snapshotOrder?.slice(0,1),['old']);
 const updated=await disk();
 assert.equal(updated.maps[0].nodes[f.first].title,'修改主图第一笔');
 assert.deepEqual(updated.maps.slice(1),after.maps.slice(1));
 assert.deepEqual(updated.snapshots[0],after.snapshots[0]);
 const later=await inventory(f.dir);
 assert.equal(Object.keys(later).filter(k=>later[k]!==now[k]).length,1);
 await peer.reload();await saved(peer);
 await peer.waitForFunction(()=>Zhijian.getDocument().maps[0].nodes[Zhijian.getDocument().maps[0].rootId].title.length===320);
 console.log('PASS one-map wire request with a shared image and prior snapshot, one disk file changed');
 // Hold a normal focus recheck after it has finished on disk. A concurrent
 // read of the same revision must not be mistaken for an unsaved change.
 const endpoint=host.origin+'/api/qisi/version';
 let blocked=false,signal,release,finished;
 const fulfilled=new Promise(r=>finished=r);
 const started=new Promise(r=>signal=r),unblock=new Promise(r=>release=r);
 await peer.route(endpoint,async route=>{
  if(blocked||route.request().method()!=='GET')return route.continue();
  blocked=true;const response=await route.fetch();
  const snapshot=await response.json();
  assert.equal(snapshot.diskVersion,(await f.store.read()).diskVersion);
  assert.equal(snapshot.mapCount,8);
  assert(!Object.hasOwn(snapshot,'library'));
  signal();await unblock;
  await route.fulfill({response});finished();
 });
 let migration;
 try{
  await peer.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await Promise.race([started,new Promise((_,no)=>setTimeout(()=>no(Error('focus read missing')),8000).unref())]);
  await command(peer,'导出与备份');
  const button=item(peer,'下载整库迁移包');
  migration=await download(peer,button,'all.qisi-library.json');
  const warning=await peer.locator('.toast').allTextContents();
  assert(!warning.some(t=>/等待改动保存|恢复整个资料库/.test(t)),JSON.stringify(warning));
 }finally{release();}
 await Promise.race([fulfilled,new Promise((_,no)=>setTimeout(()=>no(Error('focus response not delivered')),5000).unref())]);
 await peer.unroute(endpoint);
 console.log('PASS migration downloaded during an outstanding focus read at the same version');
 const body=decodeTransfer(await readFile(migration.file));
 assert.deepEqual(model.Content.unpack(body.library),updated);
 const dest=path.join(temp,'fresh');
 assert.equal(await restoreLibrary(migration.file,dest),8);
 other=await start({port:0,dataDir:dest,updates:false});
 const reopened=await page(other.origin+'/',other.origin);
 const [d,s,c]=await reopened.evaluate(async()=>Promise.all(['documents','styles','sections'].map(k=>__qisiHostV2[k].read())));
 assert.deepEqual(model.Content.unpack(JSON.parse(d.libraryText)),updated);
 assert.deepEqual(s.state,body.styles);assert.deepEqual(c.state,body.sections);
 assert.equal(c.state.membership[f.map.id],'sec');assert.equal(s.state.defaultId,'style1');
 assert.equal((await reopened.evaluate(()=>QisiStyleDefaults.forNewMap())).appearance.nodeShape,'hexagon');
 assert.deepEqual(await inventory(f.dir),later);
 assert.deepEqual((await new Library(path.join(dest,'maps')).read()).library,body.library);
 console.log('PASS downloaded migration opened from a fresh disk host with sections, default, templates, photos, notes and history');
 const styleEndpoint=host.origin+'/api/qisi/styles';
 let swapped=false,extra=0;
 peer.on('download',()=>extra++);
 await peer.route(styleEndpoint,async route=>{
  if(swapped||route.request().method()!=='GET')return route.continue();
  swapped=true;
  const response=await route.fetch(),old=await response.json();
  const ack=await f.store.commit('styles',{libraryId:f.libraryId,opId:'switchDefault',
   baseVersion:old.version,state:{...old.state,defaultId:null}});
  assert.equal(ack.status,'applied');
  await route.fulfill({response});
 });
 await command(peer,'导出与备份');
 await item(peer,'下载整库迁移包').click();
 await peer.locator('.toast').filter({hasText:'暂未生成迁移包'}).waitFor();
 assert(swapped);assert.equal(extra,0);
 assert.deepEqual(await inventory(f.dir),later);
 console.log('PASS a concurrent catalog change during export blocks the inconsistent transfer');
 assert.deepEqual(issues,[]);
}finally{
 await browser?.close();await other?.close();await host?.close();
 assert.equal(path.dirname(await realpath(temp)),root);
 await rm(temp,{recursive:true,force:true,maxRetries:3});
}
