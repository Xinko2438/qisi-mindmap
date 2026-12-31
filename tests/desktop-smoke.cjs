const fs=require('fs'),path=require('path'),net=require('net'),assert=require('node:assert/strict'),{spawn}=require('child_process');
const {chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const dir=path.resolve(process.argv[2]),exe=path.join(dir,'栖思.exe');
const home=fs.mkdtempSync(path.join(require('os').tmpdir(),'qisi-desktop-'));
fs.writeFileSync(path.join(home,'client.json'),JSON.stringify({keepInTray:false}));
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const nextPort=()=>new Promise(resolve=>{const s=net.createServer().listen(0,'127.0.0.1',()=>{const port=s.address().port;assert(![4380,4393,47831].includes(port));s.close(()=>resolve(port))})});
let child,browser,desk,d;
const pick=(p,n)=>p.locator('.map-node[data-id="organize-'+n+'"]');
const edit=async(p,n,t,finish=true)=>{await pick(p,n).dblclick();const ed=p.locator('#inline-editor');await ed.fill(t);if(finish)await ed.press('Enter')};
const expect=(p,n,t)=>pick(p,n).filter({hasText:t}).waitFor({timeout:7000});
async function launch(port,from){
 const dbg=await nextPort();
 fs.writeFileSync(path.join(home,'settings.json'),JSON.stringify({port,importPort:from}));
 const env={...process.env,QISI_NO_OPEN:'1',QISI_VERIFY_HOME:home,QISI_DATA_DIR:path.join(home,'data'),QISI_PORT:String(port),WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port='+dbg+' --remote-debugging-address=127.0.0.1 --disable-background-networking --proxy-server=http://127.0.0.1:0 --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling'};
 child=spawn(exe,[],{env,cwd:dir,windowsHide:true,stdio:'ignore'});
 const target='http://127.0.0.1:'+dbg;
 const origin='http://127.0.0.1:'+port;
 for(let i=0;i<140;i++){
   if(child.exitCode!==null)throw Error('early exit '+child.exitCode);
   if(await fetch(target+'/json/version').then(r=>r.ok,()=>false))break;
   await wait(150);
 }
 desk=await chromium.connectOverCDP(target,{timeout:15000});
 const ctx=desk.contexts()[0];
 d=ctx.pages()[0]||await ctx.waitForEvent('page');
 d.setDefaultTimeout(12000);
 d.on('pageerror',e=>console.log('page error',e.message));
 try{await d.waitForURL(origin+'/',{waitUntil:'domcontentloaded',timeout:30000});await d.locator('#qisi-win-controls').waitFor();await d.locator('#qisi-disk-pill').waitFor({state:'attached'})}
 catch(e){console.log('startup',d.url(),(await d.locator('body').innerText()).slice(0,120));throw e}
 assert.equal(await d.locator('[title="在浏览器打开"]').count(),1);
 assert.equal(await d.locator('#qisi-disk-pill').getAttribute('title'),'点击打开本地导图文件夹');
 assert.equal(await d.locator('.topbar #format-painter-btn,.topbar #qisi-update').count(),0);
 await d.locator('#qisi-settings').click();
 await d.locator('#qisi-settings-panel #qisi-update').waitFor();
 assert.equal(await d.locator('.topbar .qisi-disk-pill').count(),0);
 await d.locator('#qisi-settings-panel #qisi-folder').waitFor();
 await d.locator('#qisi-save-status').waitFor();
 await d.keyboard.press('Escape');
 await d.locator('#qisi-settings-panel').waitFor({state:'hidden'});
 console.log('native ready',port);
 return origin;
}
async function close(){
 await d.locator('.qisi-win-btn.is-close').evaluate(e=>e.click()).catch(()=>{});
 for(let i=0;i<120&&child.exitCode===null;i++)await wait(120);
 assert.equal(child.exitCode,0);
 await wait(900);
}
(async()=>{
 const first=await nextPort(), second=await nextPort();
 const origin=await launch(first);
 const {exerciseEditingSpace}=await import('./s2-editing-space.mjs');
 const size=await d.evaluate(()=>[innerWidth,innerHeight]);
 await exerciseEditingSpace(d,origin,'WebView2-'+size.join('x'));
 // Capture only the final Blob boundary in the embedded browser. Do not
 // invoke the system download UI or create a file in a real profile.
 await d.evaluate(()=>{
   const link=HTMLAnchorElement.prototype;
   // The application allows connections to its own service only. Inspect
   // the exact Blob registered by the app without a separate blob: fetch.
   const click=link.click,create=URL.createObjectURL,blobs=new Map();
   URL.createObjectURL=function(blob){
     const url=create.call(URL,blob);
     blobs.set(url,blob);
     return url;
   };
   link.click=function(){
     if(!this.download)return click.call(this);
     window.testTransfer={name:this.download};
     const output=window.testTransfer;
     blobs.get(this.href).text().then(text=>{output.text=text;});
   };
   window.restoreTransfer=()=>{link.click=click;URL.createObjectURL=create;blobs.clear();};
 });
 const menu=async()=>{
   await d.locator('#app-menu-button').click();
   await d.locator('#popup-menu [role=menuitem]').filter({hasText:'导出与备份'}).click();
 };
 await menu();
 await d.locator('#popup-menu [role=menuitem]').filter({hasText:'只导出当前导图'}).click();
 await d.getByRole('button',{name:'单图文件 JSON',exact:true}).click();
 await d.waitForFunction(()=>window.testTransfer?.text);
 assert((await d.evaluate(()=>testTransfer.name)).endsWith('.qisi.json'));
 assert(await d.evaluate(()=>ZPortableMap.parse(testTransfer.text).id===Zhijian.getDocument().activeId));
 await d.evaluate(()=>{window.testTransfer=null;});
 await menu();
 await d.locator('#popup-menu [role=menuitem]').filter({hasText:'下载整库迁移包'}).click();
 await d.waitForFunction(()=>window.testTransfer?.text);
 const {decodeTransfer}=await import('../tools/migrate-library.mjs');
 assert((await d.evaluate(()=>testTransfer.name)).endsWith('.qisi-library.json'));
 const body=decodeTransfer(Buffer.from(await d.evaluate(()=>testTransfer.text)));
 assert.equal(body.library.maps.length,1);
 await d.evaluate(()=>{window.restoreTransfer();delete window.restoreTransfer;delete window.testTransfer;});
 console.log('PASS WebView real menu, portable map and library export through Blob boundary');
 browser=await chromium.launch({executablePath:process.env.BROWSER_PATH,headless:true});
 const b=await browser.newPage({viewport:{width:1340,height:800}});
 await b.goto(origin+'/');
 await b.locator('#qisi-disk-pill').waitFor({state:'attached'});
 const before=await b.evaluate(()=>Zhijian.getState().view);
 await edit(d,1,'from native');await expect(b,1,'from native');
 await edit(b,2,'from browser');await expect(d,2,'from browser');
 assert.deepEqual(await b.evaluate(()=>Zhijian.getState().view),before);
 console.log('bidirectional sync OK');
 await edit(d,1,'parallel native',false);await edit(b,2,'parallel browser');await expect(d,2,'parallel browser');
 await d.locator('#inline-editor').press('Enter');
 await expect(b,1,'parallel native');await expect(d,2,'parallel browser');
 console.log('parallel OK');
 await d.evaluate(async()=>{
   const base=Zhijian.getState().storageKey;
   localStorage.setItem(base+':full-layouts','true');
   const key=base+':draft:v1:large';
   const lib=Zhijian.getDocument();lib.maps[0].nodes['organize-2'].title='large protected';
   const req=indexedDB.open('qisi-recovery-v1',1);
   await new Promise((resolve,reject)=>{req.onsuccess=()=>{
      const tx=req.result.transaction('drafts','readwrite');
      tx.objectStore('drafts').put({key,ids:[lib.activeId],text:JSON.stringify(lib),seq:1,at:Date.now(),padding:'x'.repeat(5300000)});
      tx.oncomplete=()=>{req.result.close();resolve()};tx.onabort=reject;
   }});
 });
 await edit(d,1,'last unsent',false);
 await close();
 await edit(b,2,'after desktop closed');await b.waitForTimeout(750);
 const disk=async url=>(await (await fetch(url+'/api/qisi/library')).json()).library.maps[0].nodes;
 assert.equal((await disk(origin))['organize-2'].title,'after desktop closed');
 console.log('browser survives desktop closure');
 await launch(first);
 await expect(d,2,'after desktop closed');
 await d.locator('#qisi-drafts-btn').waitFor();
 await d.locator('#qisi-drafts-btn').click();
 await d.locator('#qisi-drafts-dialog section').first().waitFor();const preview=await d.locator('#qisi-drafts-dialog').textContent();
 assert(preview.includes('last unsent') || (await disk(origin))['organize-1'].title==='last unsent');
 await d.keyboard.press('Escape');await close();
 console.log('native reopen and last input OK');
 await browser.close();browser=null;
 await wait(5200);
 assert(!(await fetch(origin+'/api/qisi/health').then(r=>r.ok,()=>false)),'idle did not exit');
 const newOrigin=await launch(second,first);
 await d.locator('#qisi-drafts-btn').waitFor();
 await d.locator('#qisi-drafts-btn').click();
 await d.locator('#qisi-drafts-dialog section').first().waitFor();const migrated=await d.locator('#qisi-drafts-dialog').textContent();
 assert(migrated.includes('large protected'));
 assert(migrated.includes('last unsent') || (await disk(newOrigin))['organize-1'].title==='last unsent');
 assert.equal(await d.evaluate(()=>localStorage.getItem(Zhijian.getState().storageKey+':full-layouts')),'true');
 await d.keyboard.press('Escape');await close();
 console.log('offline WebView origin transfer including IndexedDB and preference OK');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{await browser?.close().catch(()=>{});if(child?.pid&&child.exitCode===null)child.kill();setTimeout(()=>process.exit(process.exitCode||0),800)});
