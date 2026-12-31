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
 // Wait out the initial fit() camera timer (250 ms) and its save (350 ms)
 // before comparing the whole document, including revision and timestamps.
 await p.waitForTimeout(750);
 await p.waitForFunction(()=>!Zhijian.getState().dirty);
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
await run('默认字体原位编辑与画布字体及颜色一致',async p=>{
 await load(p);
 const captureEditing=()=>p.evaluate(()=>{
  const editor=document.getElementById('inline-editor');
  const span=editor.querySelector('.qisi-run');
  const cs=getComputedStyle(editor),scs=span?getComputedStyle(span):cs;
  return {
   id:Zhijian.getState().selectedId,
   editorFont:cs.fontFamily,
   spanFont:scs.fontFamily,
   editorColor:cs.color,
   spanColor:scs.color
  };
 });
 const captureRendered=id=>p.evaluate(nodeId=>{
  const text=document.querySelector('.map-node[data-id="'+nodeId+'"] .node-title');
  const cs=getComputedStyle(text);
  return {
   attrFamily:text.getAttribute('font-family'),
   attrFill:text.getAttribute('fill'),
   computedFont:cs.fontFamily,
   computedFill:cs.fill
  };
 },id);
 await p.locator('.map-node[data-id="qisi-root"]').click();
 await p.locator('#canvas').press('Tab');
 const inheritedRoot=await captureEditing();
 await p.locator('#inline-editor').press('Escape');
 assert.equal(inheritedRoot.editorFont,await p.evaluate(()=>getComputedStyle(document.querySelector('.map-node[data-id="qisi-root"] .node-title')).fontFamily));

 await p.locator('#canvas').press('Control+k');
 await p.locator('#command-input').fill('新建空白导图');
 await p.locator('#command-input').press('Enter');
 await p.locator('#prompt-input').fill('RD默认继承测试图');
 await p.locator('#modal-actions button.primary').click();

 const pickVisual=async(field,value)=>{
  const t=p.locator('[data-picker-field="'+field+'"]');
  if(await t.getAttribute('aria-expanded')!=='true')await t.click();
  await p.locator('.visual-choice[data-choice-field="'+field+'"][data-choice-value="'+value+'"]').click();
 };
 const hasTab=async sel=>await p.locator(sel).count()>0&&await p.locator(sel).isVisible();
 await p.locator('.map-node').first().click();
 await p.locator('#canvas').press('Tab');
 const l1Edit=await captureEditing();
 await p.locator('#inline-editor').fill('默认字体一级');
 await p.locator('#inline-editor').press('Enter');
 const l1Rendered=await captureRendered(l1Edit.id);
 assert.equal(l1Rendered.attrFamily,await p.evaluate(()=>ZVisual.FONTS.serif));
 assert.equal(l1Edit.editorFont,l1Rendered.computedFont);
 assert.equal(l1Edit.spanFont,l1Rendered.computedFont);
 assert.equal(l1Edit.editorColor,l1Rendered.computedFill);
 assert.equal(l1Edit.spanColor,l1Rendered.computedFill);

 await p.locator('#canvas').press('Tab');
 const l2Edit=await captureEditing();
 await p.locator('#inline-editor').fill('默认字体二级');
 await p.locator('#inline-editor').press('Enter');
 const l2Rendered=await captureRendered(l2Edit.id);
 assert.equal(l2Rendered.attrFamily,await p.evaluate(()=>ZVisual.FONTS.sans));
 assert.equal(l2Edit.editorFont,l2Rendered.computedFont);
 assert.equal(l2Edit.spanFont,l2Rendered.computedFont);
 assert.equal(l2Edit.editorColor,l2Rendered.computedFill);
 assert.equal(l2Edit.spanColor,l2Rendered.computedFill);

 // Ancestor system-font inheritance to child and grandchild.
 const insKey=await p.evaluate(()=>window.QisiApp?'b':'a');
 await p.locator('.map-node[data-id="'+l1Edit.id+'"]').click();
 await p.locator('#canvas').press(insKey);
 if(await hasTab('#appearance-node-tab'))await p.locator('#appearance-node-tab').click();
 else if(await hasTab('[data-inspector-tab="properties"]'))await p.locator('[data-inspector-tab="properties"]').click();
 if(await p.locator('[data-picker-field="node:fontFamily"]').count())await pickVisual('node:fontFamily','system');
 else await p.locator('select[data-appearance="node:fontFamily"]').selectOption('system');
 if(await p.locator('#inspector-toggle').isVisible())await p.locator('#inspector-toggle').click();
 else await p.locator('#appearance-close').click();
 await p.locator('.map-node[data-id="'+l1Edit.id+'"]').click();
 await p.locator('#canvas').press('Tab');
 const sysChild=await captureEditing();
 await p.locator('#inline-editor').fill('系统继承子');
 await p.locator('#inline-editor').press('Enter');
 assert.equal((await captureRendered(sysChild.id)).attrFamily,await p.evaluate(()=>ZVisual.FONTS.system));
 await p.locator('#canvas').press('Tab');
 const sysGrand=await captureEditing();
 await p.locator('#inline-editor').fill('系统继承孙');
 await p.locator('#inline-editor').press('Enter');
 assert.equal((await captureRendered(sysGrand.id)).attrFamily,await p.evaluate(()=>ZVisual.FONTS.system));

 // Map-scope font/shape inheritance to child, new root and summary.
 await p.locator('#canvas').press('1');
 await p.locator('.map-node').first().click();
 await p.locator('#canvas').press(insKey);
 if(await hasTab('#appearance-node-tab'))await p.locator('#appearance-node-tab').click();
 else if(await hasTab('[data-inspector-tab="properties"]'))await p.locator('[data-inspector-tab="properties"]').click();
 await p.locator('#appearance-scope').selectOption('map');
 if(await p.locator('[data-picker-field="node:fontFamily"]').count()){
  await pickVisual('node:fontFamily','mono');
  await pickVisual('node:shape','pill');
 }else{
  await p.locator('select[data-appearance="node:fontFamily"]').selectOption('mono');
  await p.locator('select[data-appearance="node:shape"]').selectOption('pill');
 }
 if(await p.locator('#inspector-toggle').isVisible())await p.locator('#inspector-toggle').click();
 else await p.locator('#appearance-close').click();
 await p.locator('.map-node').first().click();
 await p.locator('#canvas').press('Tab');
 await p.locator('#inline-editor').fill('全图子');
 await p.locator('#inline-editor').press('Enter');
 await p.locator('#canvas').press('Control+Enter');
 await p.locator('#inline-editor').fill('全图根');
 await p.locator('#inline-editor').press('Enter');
 await p.locator('#canvas').press('1');
 await p.locator('.map-node[data-id="'+l1Edit.id+'"]').click();
 await p.locator('#canvas').press('Control+g');
 await p.locator('#inline-editor').fill('全图概要');
 await p.locator('#inline-editor').press('Enter');
 const mapScopeRes=await p.evaluate(()=>{
  const doc=Zhijian.getDocument(),m=doc.maps.find(x=>x.id===doc.activeId),l=ZCore.layout(m);
  const pick=t=>{const n=Object.values(m.nodes).find(x=>x.title===t);return {style:ZVisual.style(m,n,l.byId[n.id].d,l.byId[n.id].color),shape:l.byId[n.id].shape};};
  return {a:m.appearance,c:pick('全图子'),r:pick('全图根'),s:pick('全图概要'),mono:ZVisual.FONTS.mono};
 });
 assert.equal(mapScopeRes.a.fontFamily,'mono');
 assert.equal(mapScopeRes.a.nodeShape,'pill');
 for(const x of [mapScopeRes.c,mapScopeRes.r,mapScopeRes.s]){assert.equal(x.style.stack,mapScopeRes.mono);assert.equal(x.shape,'pill');}

 // IME pending bold + non-overwrite caret & $& SVG export.
 await p.locator('#canvas').press('1');
 await p.locator('.map-node').first().click();
 await p.locator('#canvas').press('Tab');
 await p.locator('#inline-editor').fill('前');
 await p.evaluate(()=>{
  const ed=document.getElementById('inline-editor'),tn=document.createTreeWalker(ed,NodeFilter.SHOW_TEXT).nextNode();
  const r=document.createRange();r.setStart(tn,1);r.setEnd(tn,1);const s=getSelection();s.removeAllRanges();s.addRange(r);
 });
 await p.locator('#qisi-run-toolbar [data-rich="bold"]').click();
 await p.evaluate(()=>{
  const ed=document.getElementById('inline-editor');
  ed.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:''}));
  const tn=document.createTreeWalker(ed,NodeFilter.SHOW_TEXT).nextNode();
  tn.insertData(tn.length,'中');
  const r=document.createRange();r.setStart(tn,tn.length);r.setEnd(tn,tn.length);const s=getSelection();s.removeAllRanges();s.addRange(r);
  ed.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'中'}));
 });
 await p.waitForTimeout(60);
 await p.locator('#inline-editor').press('Enter');
 const imeId=await p.evaluate(()=>Zhijian.getState().selectedId);
 const imeCheck=await p.evaluate(id=>{const d=Zhijian.getDocument(),m=d.maps.find(x=>x.id===d.activeId);return m.nodes[id];},imeId);
 assert.equal(imeCheck.title,'前中');
 assert.ok(imeCheck.textRuns?.some(r=>r.start===1&&r.end===2&&r.style.fontWeight===600));

 await p.locator('#canvas').press('1');
 await p.locator('.map-node').first().click();
 await p.locator('#canvas').press('Tab');
 await p.locator('#inline-editor').fill('A $& $$ B');
 await p.locator('#inline-editor').press('Enter');
 const symId=await p.evaluate(()=>Zhijian.getState().selectedId);
 const svgCheck=await p.evaluate(id=>{
  const d=Zhijian.getDocument(),m=d.maps.find(x=>x.id===d.activeId),svg=ZGraphics.svgDocument(m,ZCore.layout(m),true);
  const parsed=new DOMParser().parseFromString(svg,'image/svg+xml');
  return {count:svg.split('data-id="'+id+'"').length-1,err:!!parsed.querySelector('parsererror'),ok:svg.includes('$&amp; $$')};
 },symId);
 assert.equal(svgCheck.count,1);assert.equal(svgCheck.err,false);assert.equal(svgCheck.ok,true);

 // Summary drag exact delta, Ctrl+K lowercase/arrow, inspector collapse, relation isolation & italic.
 await p.locator('#canvas').press('1');
 const sumDrag=await p.evaluate(()=>{const d=Zhijian.getDocument(),m=d.maps.find(x=>x.id===d.activeId);return Object.values(m.nodes).find(n=>n.title==='全图概要')?.id;});
 const sB=await p.locator('.map-node[data-id="'+sumDrag+'"]').boundingBox();
 await p.mouse.move(sB.x+sB.width/2,sB.y+sB.height/2);
 await p.mouse.down();
 await p.mouse.move(sB.x+sB.width/2+70,sB.y+sB.height/2+35,{steps:5});
 await p.mouse.up();
 const sA=await p.locator('.map-node[data-id="'+sumDrag+'"]').boundingBox();
 assert.ok(Math.abs((sA.x-sB.x)-70)<12&&Math.abs((sA.y-sB.y)-35)<12);

 await p.locator('#canvas').press('Control+k');
 await p.locator('#command-input').fill('json');
 assert.ok(await p.locator('#command-results [role="option"]').count()>=1);
 await p.locator('#command-input').fill('');
 const hIdx=await p.evaluate(()=>[...document.querySelectorAll('#command-results [role="option"] strong')].findIndex(el=>el.textContent==='使用帮助'));
 assert.ok(hIdx>=24);
 for(let i=0;i<hIdx;i++)await p.locator('#command-input').press('ArrowDown');
 await p.locator('#command-input').press('Enter');
 assert.equal(await p.locator('#modal-title').textContent(),'使用与数据安全');
 await p.locator('#modal-close').click();

 await p.locator('#canvas').press('1');
 await p.locator('.map-node').first().click();
 await p.locator('#canvas').press(insKey);
 if(await p.locator('[data-inspector-tab="notes"]').isVisible()){
  await p.locator('[data-inspector-tab="notes"]').click();
  await p.locator('#inspector-toggle').click();
  await p.waitForTimeout(220);
  assert.equal(await p.evaluate(()=>document.getElementById('detail-panel').hidden),true);
 }else await p.locator('#appearance-close').click();

 await p.locator('#canvas').press('1');
 await p.locator('.map-node[data-id="'+l1Edit.id+'"]').click();
 await p.locator('#canvas').press('r');
 await p.locator('.map-node').first().click();
 const relId=await p.evaluate(()=>Zhijian.getState().relationId);
 assert.ok(relId);
 const nBefore=await p.evaluate(()=>{const d=Zhijian.getDocument();return Object.keys(d.maps.find(x=>x.id===d.activeId).nodes).length;});
 await p.locator('#canvas').press('Tab');
 await p.locator('#canvas').press('Control+d');
 const nAfter=await p.evaluate(()=>{const d=Zhijian.getDocument();return Object.keys(d.maps.find(x=>x.id===d.activeId).nodes).length;});
 assert.equal(nAfter,nBefore);
 await p.locator('#canvas').press('F2');
 await p.locator('#relation-label-editor').fill('RD关系');
 await p.locator('#relation-label-editor').press('Control+i');
 await p.locator('#relation-label-editor').press('Control+u');
 await p.locator('#relation-label-editor').press('Enter');
 const relSvg=await p.evaluate(id=>{const d=Zhijian.getDocument(),m=d.maps.find(x=>x.id===d.activeId),g=ZGraphics.svgDocument(m,ZCore.layout(m),true);return {r:m.relations.find(x=>x.id===id),hasI:g.includes('font-style="italic"'),hasU:g.includes('text-decoration="underline"')};},relId);
 assert.equal(relSvg.r.style.labelItalic,true);
 assert.equal(relSvg.r.style.labelUnderline,true);
 assert.equal(relSvg.hasI,true);
 assert.equal(relSvg.hasU,true);
});
await browser.close();let hash=crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');console.log(JSON.stringify({sha256:hash,results,network,errors},null,2));clean();if(results.some(x=>x.status==='fail')||network.length||errors.length)process.exitCode=1;})().catch(async e=>{console.error(e);if(browser)await browser.close();process.exitCode=1});
