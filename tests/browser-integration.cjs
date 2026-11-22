'use strict';
const {chromium}=require(process.env.PLAYWRIGHT_PATH || 'playwright');
const {pathToFileURL}=require('node:url'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const file=path.resolve(__dirname,'../qisi.html'); const url=pathToFileURL(file).href;const results=[],network=[],errors=[];
const os=require('node:os');const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'qisi-browser-'));const downloadPath=path.join(tmp,'portable-check.html'); let browser;
function clean(){if(fs.existsSync(downloadPath))fs.unlinkSync(downloadPath);fs.rmdirSync(tmp);}
async function run(name,fn){let ctx=await browser.newContext({viewport:{width:1280,height:900},acceptDownloads:true});const page=await ctx.newPage();page.setDefaultTimeout(6000);page.on('pageerror',e=>errors.push({name,message:e.message}));await page.route(/^https?:/,r=>{network.push(r.request().url());r.abort();});try{await fn(page,ctx);results.push({name,status:'pass'});console.log('PASS '+name)}catch(e){results.push({name,status:'fail',error:e.message});console.log('FAIL '+name+': '+e.message)}finally{await ctx.close()}}
async function load(p){await p.goto(url);await p.waitForFunction(()=>window.QisiApp && window.Zhijian);}
async function openImport(p){
 await p.locator('#app-menu-button').click();
 await p.locator('#popup-menu').getByRole('menuitem',{name:'导入',exact:true}).click();
}
async function exportAs(p,label){await p.locator('#app-menu-button').click();await p.locator('#popup-menu [role=menuitem]').filter({hasText:'导出与备份'}).first().click();const d=p.waitForEvent('download');await p.locator('#popup-menu [role=menuitem]').filter({hasText:label}).first().click();return await d;}
async function edit(p,text){await p.locator('.map-node[data-id="organize-1"]').click();await p.locator('#canvas').press('F2');await p.locator('#inline-editor').fill(text);await p.locator('#inline-editor').press('Enter');await p.waitForFunction(t=>Object.values(Zhijian.getDocument().maps[0].nodes).some(n=>n.title===t),text);}
(async()=>{browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH || undefined});
await run('存储隔离与刷新恢复',async(p)=>{await p.goto(url);await p.evaluate(()=>localStorage.setItem('zhijian:v1:qisi-v2-mint-independent',JSON.stringify({sentinel:'untouched'})));await p.reload();await p.waitForFunction(()=>window.Zhijian);assert.equal(await p.evaluate(()=>Zhijian.getState().storageKey),'zhijian:v1:qisi-public-demo');await edit(p,'隔离验证');await p.reload();await p.waitForFunction(()=>window.Zhijian);assert.equal((await p.evaluate(()=>Zhijian.getDocument())).maps[0].nodes['organize-1'].title,'隔离验证');assert.equal(await p.evaluate(()=>localStorage.getItem('zhijian:v1:qisi-v2-mint-independent')),JSON.stringify({sentinel:'untouched'}));});
await run('实际 JSON 下载、合并导入、无覆盖',async(p)=>{await load(p);await edit(p,'导入导出测试');let d=await exportAs(p,'下载资料库备份');let buf=await (await d.createReadStream()).toArray().then(parts=>Buffer.concat(parts));let exported=JSON.parse(buf);assert.equal(exported.maps[0].nodes['organize-1'].title,'导入导出测试');const old=(await p.evaluate(()=>Zhijian.getDocument())).maps.length;await p.locator('#import-input').setInputFiles({name:'roundtrip.json',mimeType:'application/json',buffer:buf});await p.locator('#modal-actions').getByRole('button',{name:'合并导入',exact:true}).click();await p.waitForFunction(n=>Zhijian.getDocument().maps.length===n+1,old);let data=await p.evaluate(()=>Zhijian.getDocument());assert(data.maps.some(x=>x.nodes['organize-1']?.title==='导入导出测试'));assert.equal(data.maps.length,old+1);});
await run('便携 HTML 下载并在新上下文重开编辑',async(p,ctx)=>{await load(p);await edit(p,'便携测试');let d=await exportAs(p,'下载便携工作台');await d.saveAs(downloadPath);let c=await browser.newContext();let q=await c.newPage();q.on('pageerror',e=>errors.push({name:'portable',message:e.message}));await q.route(/^https?:/,r=>{network.push(r.request().url());r.abort();});await q.goto(pathToFileURL(downloadPath).href);await q.waitForFunction(()=>window.Zhijian);assert.equal((await q.evaluate(()=>Zhijian.getDocument())).maps[0].nodes['organize-1'].title,'便携测试');await edit(q,'便携再次编辑');await q.reload();await q.waitForFunction(()=>window.Zhijian);assert.equal((await q.evaluate(()=>Zhijian.getDocument())).maps[0].nodes['organize-1'].title,'便携再次编辑');await c.close();});
await run('SVG 真实下载',async(p)=>{await load(p);await p.locator('#app-menu-button').click();await p.locator('#popup-menu [role=menuitem]').filter({hasText:'导出与备份'}).first().click();await p.locator('#popup-menu [role=menuitem]').filter({hasText:'导出图片'}).click();const d=p.waitForEvent('download');await p.locator('#modal-actions').getByRole('button',{name:'SVG 矢量图',exact:true}).click();const b=Buffer.concat(await (await (await d).createReadStream()).toArray());assert(b.toString().includes('思路整理'));assert(b.toString().includes('<svg'));});
await run('未提交节点可一次撤销',async(p)=>{await load(p);const initial=await p.evaluate(()=>Object.keys(Zhijian.getDocument().maps[0].nodes).length);await p.locator('.map-node[data-id="organize-1"]').click();await p.locator('#canvas').press('Tab');await p.locator('#inline-editor').press('Control+z');await p.waitForFunction(n=>Object.keys(Zhijian.getDocument().maps[0].nodes).length===n,initial);});
await run('已提交文字与新建节点分别撤销重做',async(p)=>{await load(p);const initial=await p.evaluate(()=>Object.keys(Zhijian.getDocument().maps[0].nodes).length);await p.locator('.map-node[data-id="organize-1"]').click();await p.locator('#canvas').press('Tab');await p.locator('#inline-editor').fill('撤销测试');await p.locator('#inline-editor').press('Enter');assert.equal(await p.evaluate(()=>Object.keys(Zhijian.getDocument().maps[0].nodes).length),initial+1);await p.locator('#canvas').press('Control+z');await p.waitForFunction(()=>!Object.values(Zhijian.getDocument().maps[0].nodes).some(n=>n.title==='撤销测试'));assert.equal(await p.evaluate(()=>Object.keys(Zhijian.getDocument().maps[0].nodes).length),initial+1);await p.locator('#canvas').press('Control+z');await p.waitForFunction(n=>Object.keys(Zhijian.getDocument().maps[0].nodes).length===n,initial);await p.locator('#canvas').press('Control+Shift+z');await p.waitForFunction(n=>Object.keys(Zhijian.getDocument().maps[0].nodes).length===n+1,initial);await p.locator('#canvas').press('Control+Shift+z');await p.waitForFunction(()=>Object.values(Zhijian.getDocument().maps[0].nodes).some(n=>n.title==='撤销测试'));});
await run('畸形导入不会替换当前数据',async(p)=>{await load(p);let before=await p.evaluate(()=>JSON.stringify(Zhijian.getDocument()));await p.locator('#import-input').setInputFiles({name:'invalid.json',mimeType:'application/json',buffer:Buffer.from('{not valid json')});await p.waitForFunction(()=>document.body.innerText.includes('导入失败'));assert.equal(await p.evaluate(()=>JSON.stringify(Zhijian.getDocument())),before);});
await run('PNG 真实下载',async(p)=>{await load(p);await p.locator('#app-menu-button').click();await p.locator('#popup-menu [role=menuitem]').filter({hasText:'导出与备份'}).first().click();await p.locator('#popup-menu [role=menuitem]').filter({hasText:'导出图片'}).click();const d=p.waitForEvent('download');await p.locator('#modal-actions').getByRole('button',{name:'PNG 图片',exact:true}).click();const b=Buffer.concat(await (await (await d).createReadStream()).toArray());assert.equal(b.subarray(0,8).toString('hex'),'89504e470d0a1a0a');assert(b.length>1024);});
await run('概要菜单排版与其他菜单一致',async p=>{
 await load(p);
 await p.locator('#app-menu-button').click();
 const summary=p.locator('[data-qisi-menu-added]');
 await summary.waitFor({state:'visible'});
 assert.equal(await summary.getAttribute('class'),'menu-item');
 assert.equal(await summary.locator('span').innerText(),'创建概要');
 assert.equal(await summary.locator('kbd').innerText(),'Ctrl G');
 const styles=await p.evaluate(()=>{
  const menu=document.querySelector('#popup-menu');
  const keys=['display','fontSize','padding','justifyContent'];
  return [...menu.querySelectorAll('.menu-item')].map(button=>Object.fromEntries(keys.map(key=>[key,getComputedStyle(button)[key]])));
 });
 assert.deepEqual(styles.at(-1),styles[0]);
 await p.keyboard.press('Escape');
});
await run('导入入口支持粘贴、校验、预览与取消',async p=>{
 await load(p);
 const before=await p.evaluate(()=>JSON.stringify(Zhijian.getDocument()));
 await p.locator('#app-menu-button').click();
 await p.locator('#popup-menu').getByRole('menuitem',{name:'导入',exact:true}).click();
 await p.locator('#modal-actions').getByRole('button',{name:'预览导入'}).click();
 assert.equal(await p.locator('#import-text-error').isVisible(),true);
 await p.locator('#import-text').fill('{bad json');
 await p.locator('#modal-actions').getByRole('button',{name:'预览导入'}).click();
 await p.waitForFunction(()=>document.body.innerText.includes('导入失败'));
 assert.equal(await p.evaluate(()=>JSON.stringify(Zhijian.getDocument())),before);
 await p.locator('#import-text').fill('# 粘贴测试\n- 第一项\n  - 子项');
 await p.locator('#modal-actions').getByRole('button',{name:'预览导入'}).click();
 await p.waitForFunction(()=>document.querySelector('#modal-title')?.textContent==='导入预览');
 assert.equal(await p.locator('#modal-title').innerText(),'导入预览');
 assert.equal(await p.evaluate(()=>JSON.stringify(Zhijian.getDocument())),before);
 await p.locator('#modal-actions').getByRole('button',{name:'取消',exact:true}).click();
 assert.equal(await p.evaluate(()=>JSON.stringify(Zhijian.getDocument())),before);
 await openImport(p);
 await p.locator('#import-text').fill('# 粘贴测试\n- 第一项\n  - 子项');
 await p.locator('#modal-actions').getByRole('button',{name:'预览导入'}).click();
 await p.locator('#modal-actions').getByRole('button',{name:'合并导入',exact:true}).click();
 await p.waitForFunction(()=>Zhijian.getDocument().maps.some(m=>m.title==='粘贴测试'));
 const imported=await p.evaluate(()=>Zhijian.getDocument().maps.find(m=>m.title==='粘贴测试'));
 assert.ok(Object.values(imported.nodes).some(n=>n.title==='子项'));
});
await run('导入弹窗文件入口与粘贴 OPML、JSON',async p=>{
 await load(p);
 const count=await p.evaluate(()=>Zhijian.getDocument().maps.length);
 await openImport(p);
 const choosing=p.waitForEvent('filechooser');
 await p.locator('#import-file-button').click();
 await (await choosing).setFiles({name:'文件导入.md',mimeType:'text/markdown',buffer:Buffer.from('# 文件导入\n- 内容')});
 await p.locator('#modal-actions').getByRole('button',{name:'合并导入',exact:true}).click();
 await p.waitForFunction(n=>Zhijian.getDocument().maps.length===n+1,count);
 const json=await p.evaluate(()=>JSON.stringify(Zhijian.getDocument().maps[0]));
 for(const text of ['<opml version="2.0"><body><outline text="OPML 粘贴"><outline text="子节点"/></outline></body></opml>',json]){
  await openImport(p);
  await p.locator('#import-text').fill(text);
  await p.locator('#modal-actions').getByRole('button',{name:'预览导入'}).click();
  await p.locator('#modal-actions').getByRole('button',{name:'合并导入',exact:true}).click();
 }
 assert.equal(await p.evaluate(()=>Zhijian.getDocument().maps.length),count+3);
});
await run('Tab退出编辑后回到画布，继续Tab新建子节点',async p=>{
 await load(p);
 const parent=p.locator('.map-node[data-id="organize-1"]');
 await parent.click();await p.locator('#canvas').press('Tab');
 const editor=p.locator('#inline-editor');await editor.fill('可独立分支');
 await editor.press('Tab');
 assert.equal(await p.evaluate(()=>document.activeElement.id),'canvas');
 const independent=(await p.evaluate(()=>Zhijian.getState())).selectedId;
 assert.equal((await p.evaluate(id=>Zhijian.getDocument().maps[0].nodes[id].title,independent)),'可独立分支');
 await p.keyboard.press('Tab');
 const childEditor=p.locator('#inline-editor');await childEditor.fill('Tab生成的子节点');await childEditor.press('Enter');
 const child=(await p.evaluate(id=>Zhijian.getDocument().maps[0].nodes[id].children[0],independent));
 assert.equal((await p.evaluate(id=>Zhijian.getDocument().maps[0].nodes[id].title,child)),'Tab生成的子节点');
 const canvas=p.locator('#canvas');
 const openSpace=()=>canvas.evaluate(el=>{
  const r=el.getBoundingClientRect(),boxes=[...el.querySelectorAll('.map-node')].map(n=>n.getBoundingClientRect());
  for(let y=r.bottom-80;y>r.top+70;y-=45)for(let x=r.right-90;x>r.left+70;x-=45){
   const hit=document.elementFromPoint(x,y);
   if(!el.contains(hit)||boxes.some(b=>x>=b.left-60&&x<=b.right+60&&y>=b.top-60&&y<=b.bottom+60))continue;
   return{x,y};
  }throw Error('找不到远离节点的空白区域');
 });
 const center=async id=>{const b=await p.locator('.map-node[data-id="'+id+'"] .node-box').boundingBox();return{x:b.x+b.width/2,y:b.y+b.height/2};};
 const drag=async(id,to)=>{const from=await center(id);await p.mouse.move(from.x,from.y);await p.mouse.down();await p.mouse.move(to.x,to.y,{steps:8});};
 await canvas.press('1');await drag(independent,await openSpace());
 assert.equal(await p.locator('.root-drag-preview').count(),1);
 assert.ok((await p.locator('#drag-ghost').innerText()).includes('分离'));
 await p.mouse.up();assert.ok((await p.evaluate(()=>Zhijian.getState())).rootIds.includes(independent),'first blank drop should detach the branch');
 await p.keyboard.press('Control+z');assert.ok(!(await p.evaluate(()=>Zhijian.getState())).rootIds.includes(independent),'undo should restore previous tree nesting');
 await p.keyboard.press('Control+Shift+z');assert.ok((await p.evaluate(()=>Zhijian.getState())).rootIds.includes(independent),'undo or redo should restore independent branch');
 await canvas.press('1');await drag(independent,await center('organize-2'));
 assert.ok(await p.locator('.map-node[data-id="organize-2"]').evaluate(el=>el.classList.contains('drop-child')),'drop over node previews attachment');
 await p.mouse.up();
 assert.ok((await p.evaluate(id=>Zhijian.getDocument().maps[0].nodes['organize-2'].children.includes(id),independent)),'release should attach topic to target node');
 assert.ok(!(await p.evaluate(()=>Zhijian.getState())).rootIds.includes(independent),'branch should be attached after release or undo');
 await p.keyboard.press('Control+z');assert.ok((await p.evaluate(()=>Zhijian.getState())).rootIds.includes(independent));
 await p.keyboard.press('Control+z');assert.ok(!(await p.evaluate(()=>Zhijian.getState())).rootIds.includes(independent));
 await p.keyboard.press('Control+z');assert.equal((await p.evaluate(id=>Zhijian.getDocument().maps[0].nodes[id].title,independent)),'可独立分支');
 const locate=p.locator('.qisi-locate-button');
 await p.locator('#app-menu-button').focus();
 await p.keyboard.press('Tab');
 const canvasFocus=p.locator('#canvas');
 assert.equal(await canvasFocus.evaluate(el=>el.matches(':focus-visible')),true,'keyboard focus indicator should be visible on canvas');
 assert.equal(await canvasFocus.evaluate(el=>getComputedStyle(el).outlineOffset),'-2px','focus ring should sit inside the canvas');
 assert.ok((await p.locator('style#qisi-v2-theme').innerText()).includes(':focus-visible{outline:2px solid #666666;outline-offset:-2px}'));
});
await browser.close();let hash=crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');console.log(JSON.stringify({sha256:hash,results,network,errors},null,2));clean();if(results.some(x=>x.status==='fail')||network.length||errors.length)process.exitCode=1;})().catch(async e=>{console.error(e);if(browser)await browser.close();process.exitCode=1});
