// Use the real loopback host and its checked-in editor without substituting HTML.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {start} from '../local/server.mjs';
import {Library} from '../local/library.mjs';
import model from '../local/model.cjs';
import R from '../src/reuse.js';
import editor from './d-s2-editor.cjs';
const C=model.Core,{chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH||'playwright');
const tmp=fileURLToPath(new URL('../.tmp',import.meta.url));
await fs.mkdir(tmp,{recursive:true});
const dataDir=await fs.mkdtemp(path.join(tmp,'d-s2-'));
const evidence=process.env.D_STYLE_EVIDENCE?await fs.mkdtemp(path.join(tmp,'d-shots-')):null;
assert(editor()===await fs.readFile(new URL('../qisi.html',import.meta.url),'utf8'));
const errors=[],results=[];
const map=C.newMap('独立工作台'),root=map.rootId;
map.layout='right';
const first=C.addNode(map,root,'思路整理'),tip=C.addNode(map,first,'右侧正在编辑的文字');
const manual=C.addNode(map,root,'手工格式');
C.addNode(map,manual,'下一步行动');
Object.assign(map.nodes[manual],{fontItalic:false,fontWeight:400,textColor:'#b03021'});
map.nodes[tip].note='仅在主动选择内容后带入';
map.view={x:780,y:330,k:1};
const library=R.library(map);library.revision='initial';
library.templates=[R.saveTemplate(map,'保存的内容')];
const store=new Library(path.join(dataDir,'maps'));
let server,browser;
const frame=p=>p.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>ok())))));
const dock=p=>p.locator('#inspector-dock');
const width=async p=>Math.round((await dock(p).boundingBox())?.width||0);
const node=(p,id)=>p.locator('.map-node[data-id="'+id+'"]');
const active=p=>p.evaluate(()=>{const d=Zhijian.getDocument();return d.maps.find(m=>m.id===d.activeId);});
const draft=p=>p.evaluate(()=>({dirty:Zhijian.getState().dirty,keys:Object.keys(localStorage).filter(k=>k.includes(':draft:'))}));
const cat=()=>store.styles(library.libraryId).then(r=>r.state);
const action=(p,k)=>p.locator('[data-qisi-style="'+k+'"]').click();
async function shot(p,name){
 if(evidence)await p.screenshot({path:path.join(evidence,name+'.png'),animations:'disabled'});
}
async function eventually(check){
 const until=Date.now()+20000;
 do{
  try{if(await check())return;}catch(e){if(!/pending|unavailable|concurrent|check incomplete save/.test(e.message))throw e;}
  await new Promise(resolve=>setTimeout(resolve,100));
 }while(Date.now()<until);
 throw Error('Timed out: '+check);
}
async function page(w,stored){
 const p=await browser.newPage({viewport:{width:w,height:w<1250?780:900},serviceWorkers:'block'});
 p.setDefaultTimeout(12000);p.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
 if(stored)await p.addInitScript(({key,stored})=>{
  if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify(stored));
 },{key:'zhijian:v1:'+library.libraryId+':inspector',stored});
 await p.route('**/*',async route=>{
  const u=new URL(route.request().url());
  if(u.origin!==server.origin)return route.abort();
  if(u.pathname==='/api/qisi/open-maps-folder')return route.abort();
  return route.continue();
 });
 await p.goto(server.origin+'/');await p.waitForFunction(()=>window.Zhijian&&window.QisiApp);
 await p.evaluate(()=>document.fonts.ready);await frame(p);return p;
}
async function toggle(p,key='B'){
 const before=await p.evaluate(()=>Zhijian.getState().inspectorCollapsed);
 await p.keyboard.press(key);
 await p.waitForFunction(prev=>Zhijian.getState().inspectorCollapsed!==prev,before);
 await frame(p);
}
async function safe(p,target){
 const edge=(await dock(p).boundingBox()).x;
 const b=await target.boundingBox();
 assert.ok(b&&b.x>=0&&b.x+b.width<=edge-12,JSON.stringify({edge,b}));
 return Math.round(edge-b.x-b.width);
}
async function drag(p,delta){
 const handle=await p.locator('#inspector-resizer').boundingBox();
 const x=handle.x+handle.width/2,y=handle.y+handle.height/2;
 await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x-delta,y,{steps:8});await p.mouse.up();await frame(p);
}
async function panel(w,stored,expected){
 const p=await page(w,stored);
 const current=node(p,tip);
 const initial=await current.boundingBox();
 // Pan the rightmost node to just inside the window using actual canvas input.
 const distance=Math.round(w-48-initial.x-initial.width);
 await p.mouse.move(430,610);await p.mouse.down();
 await p.mouse.move(430+distance,610,{steps:5});await p.mouse.up();
 await p.waitForTimeout(1000);
 await current.click();await frame(p);
 await eventually(async()=>!(await draft(p)).dirty);
 const revision=(await store.read()).diskVersion;
 const before=await active(p),position=await current.boundingBox(),draftBefore=await draft(p);
 await toggle(p);
 assert.equal(await width(p),expected);
 const gap=await safe(p,current);await shot(p,w+'-properties');
 assert.deepEqual((await active(p)).view,before.view);
 await toggle(p);
 assert.ok(Math.abs((await current.boundingBox()).x-position.x)<2);
 assert.deepEqual(await draft(p),draftBefore);
 assert.equal((await store.read()).diskVersion,revision);
 await current.dblclick();const input=p.locator('#inline-editor');
 await input.waitFor();await p.keyboard.press('End');await p.keyboard.insertText('，尚未提交');
 const partial=await input.innerText();assert.ok(partial.includes('尚未提交'));
 await toggle(p,'F4');await safe(p,input);
 await input.evaluate(el=>el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'字'})));
 await drag(p,40);assert.equal(await width(p),expected+40);
 const editingGap=await safe(p,input);await shot(p,w+'-typing');
 assert.ok(await input.evaluate(el=>document.activeElement===el));
 assert.equal(await input.innerText(),partial);
 assert.equal((await active(p)).nodes[tip].title,before.nodes[tip].title);
 await p.locator('#inspector-toggle').click();await frame(p);
 assert.ok(await input.evaluate(el=>document.activeElement===el));
 assert.equal((await active(p)).nodes[tip].title,before.nodes[tip].title);
 await input.evaluate(el=>el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'字'})));
 await p.keyboard.press('b');
 await p.keyboard.insertText('，继续输入');
 assert.match(await input.innerText(),/b，继续输入/);
 await p.keyboard.press('Escape');await frame(p);
 assert.deepEqual((await active(p)).nodes,before.nodes);
 assert.deepEqual((await active(p)).view,before.view);
 await p.waitForTimeout(500);
 assert.equal((await store.read()).diskVersion,revision);
 await toggle(p);assert.equal(await width(p),expected+40);
 await p.locator('#inspector-resizer').dblclick();await frame(p);assert.equal(await width(p),w>=1250?280:260);
 await p.locator('[data-inspector-tab=diagram]').click();await frame(p);
 assert.equal(await p.locator('#appearance-content>details[open]').count(),0);
 assert.equal(await p.locator('.ql-controls').count(),0);
 await shot(p,w+'-canvas');
 await p.locator('[data-level=first]').first().click();
 await p.locator('[data-fill="#dff2e9"]').click();await frame(p);
 await shot(p,w+'-levels');
 assert.equal((await active(p)).levelStyles.first.fillColor,'#dff2e9');
 await p.locator('[data-revert]').click();await frame(p);assert.equal((await active(p)).levelStyles,undefined);
 await p.locator('[data-close]').click();
 const summaries=p.locator('#appearance-content>details>summary');
 assert.equal(await summaries.count(),3);
 for(const i of [0,1,2]){await summaries.nth(i).click();await frame(p);await summaries.nth(i).click();}
 const result={width:w,stored:stored?.width,expected,gap,editingGap,zoom:before.view.k};
 results.push(result);console.log('PASS panel',result);
 return p;
}
async function gestures(){
 const p=await page(1200,{width:320,manualWidth:true});
 const current=node(p,tip);
 await current.click();await frame(p);await toggle(p);
 assert.equal(await width(p),320);
 await safe(p,current);
 const firstBox=await current.boundingBox();
 await p.mouse.move(490,568);await p.mouse.wheel(0,40);
 await p.waitForFunction(()=>Zhijian.getDocument().maps[0].view.k!==1);
 const zoom=(await active(p)).view,zoomed=await current.boundingBox();
 await toggle(p);
 const closed=await current.boundingBox();
 assert.deepEqual((await active(p)).view,zoom);
 assert.ok(Math.abs(zoomed.x-closed.x)<2,JSON.stringify({firstBox,zoomed,closed}));
 await toggle(p);
 await p.mouse.move(420,585);await p.mouse.down();await p.mouse.move(386,565,{steps:6});await p.mouse.up();await frame(p);
 const moved=await current.boundingBox(),view=(await active(p)).view;
 await toggle(p);
 assert.deepEqual((await active(p)).view,view);
 assert.ok(Math.abs(moved.x-(await current.boundingBox()).x)<2);
 await p.close();
 console.log('PASS explicit 320, zoom and pan retained across close');
}
async function legacyWidth(saved,windowWidth,opening){
 const p=await page(windowWidth,{width:saved});
 const handle=p.locator('#inspector-resizer');
 const prefs=()=>p.evaluate(k=>JSON.parse(localStorage.getItem(k)),'zhijian:v1:'+library.libraryId+':inspector');
 await toggle(p);assert.equal(await width(p),opening);
 assert.equal((await prefs()).width,saved);
 await drag(p,43);assert.equal(await width(p),opening+43);
 await p.reload();await p.waitForFunction(()=>window.Zhijian&&window.QisiApp);
 await toggle(p);assert.equal(await width(p),opening+43);
 await handle.dblclick();assert.equal(await width(p),windowWidth>=1250?280:260);
 assert.match(await handle.getAttribute('title'),new RegExp(saved+' px'));
 await handle.click({button:'right'});await frame(p);
 assert.equal(await width(p),saved);assert.equal((await prefs()).manualWidth,true);
 await p.reload();await p.waitForFunction(()=>window.Zhijian&&window.QisiApp);
 await toggle(p);assert.equal(await width(p),saved);
 await handle.press('Home');assert.equal(await width(p),windowWidth>=1250?280:260);
 await handle.press('End');assert.equal(await width(p),saved);
 results.push({legacy:saved,windowWidth,opening,restored:await width(p)});
 await p.close();
 console.log('PASS legacy width through drag, auto reset, right-click restore, reload and Home/End',saved,windowWidth);
}
async function styles(p){
 const before=await active(p);
 await p.locator('[data-level=first]').first().click();
 await p.locator('[data-step="1"]').click();await frame(p);
 await p.locator('[data-toggle=fontWeight]').click();await frame(p);
 await p.locator('[data-more]').click();
 await p.locator('[data-toggle=fontItalic]').click();await frame(p);
 await p.locator('[data-fill="#dff2e9"]').click();await frame(p);
 const rule=(await active(p)).levelStyles;
 assert.deepEqual(rule.first,{fontSize:17,fontWeight:600,fontItalic:true,fillColor:'#dff2e9'});
 const font=id=>node(p,id).locator('.node-title').first().evaluate(el=>{const s=getComputedStyle(el);return [s.fontSize,s.fontWeight,s.fontStyle];});
 assert.deepEqual(await font(first),['17px','600','italic']);
 assert.deepEqual(await font(manual),['17px','400','normal']);
 assert.deepEqual((await active(p)).nodes,before.nodes);
 await eventually(async()=>!!(await store.read()).library.maps[0].levelStyles);
 await p.locator('[data-save-levels]').click();
 await eventually(async()=> (await cat()).items.length===1);
 const only=(await cat()).items[0];assert.equal(only.kind,'levels');assert.equal((await cat()).defaultId,null);
 assert.deepEqual(Object.keys(only).sort(),['id','kind','levelStyles','name']);
 await action(p,'default');
 await eventually(async()=>!!(await cat()).defaultId);
 const theme=(await cat()).items[1];assert.equal(theme.kind,'theme');assert.deepEqual(theme.levelStyles,rule);
 assert.equal((await cat()).defaultId,theme.id);
 assert.ok(!JSON.stringify(theme).includes('仅在主动选择'));
 const second=await page(1200);
 const blank=await second.evaluate(async()=>{
  const next=Object.assign(ZCore.newMap('空白新图'),await QisiStyleDefaults.forNewMap());
  const child=ZCore.addNode(next,next.rootId,'新主分支');
  const title=ZVisual.style(next,next.nodes[child],1);
  const template=ZReuse.instantiate(Zhijian.getDocument().templates[0]);
  return {title,count:Object.keys(next.nodes).length,template:template.levelStyles,templateId:template.id};
 });
 assert.equal(blank.count,2);assert.equal(blank.title.size,17);assert.equal(blank.title.italic,true);
 assert.equal(blank.template,undefined);assert.notEqual(blank.templateId,before.id);
 await second.close();
 await p.locator('[data-reset]').click();await frame(p);
 assert.equal((await active(p)).levelStyles,undefined);
 async function apply(t){
  await p.locator('#qisi-style-template-trigger').click();
  const option=p.locator('[data-template-id="'+t.id+'"]');
  const prior=await active(p);await option.hover();assert.deepEqual(await active(p),prior);
  await option.click();await frame(p);assert.deepEqual((await active(p)).levelStyles,rule);
  assert.deepEqual((await active(p)).nodes,before.nodes);
 }
 await apply(only);assert.deepEqual((await active(p)).appearance,before.appearance);
 await p.locator('#undo-btn').click();await frame(p);assert.equal((await active(p)).levelStyles,undefined);
 await apply(theme);await p.locator('#undo-btn').click();await frame(p);assert.equal((await active(p)).levelStyles,undefined);
 await p.locator('#redo-btn').click();await frame(p);
 await eventually(async()=>JSON.stringify((await store.read()).library.maps[0].levelStyles)===JSON.stringify(rule));
 await p.locator('#qisi-style-template-trigger').click();await p.locator('.ql-content').click();
 await p.locator('[data-template-use]').first().waitFor();await p.keyboard.press('Escape');
 assert.equal((await cat()).defaultId,theme.id);
 console.log('PASS actual host, sparse edits, manual precedence, level save, direct default, content isolation, apply and undo');
 return {rule,theme};
}
async function exportsAndContent(p,theme){
 async function download(label,asImage=false){
  await p.locator('#app-menu-button').click();
  const options=p.locator('#popup-menu [role=menuitem]');
  await options.filter({hasText:'导出与备份'}).first().click();
  if(asImage)await options.filter({hasText:'导出图片'}).click();
  const ready=p.waitForEvent('download');
  if(asImage)await p.locator('#modal-actions').getByRole('button',{name:label,exact:true}).click();
  else await options.filter({hasText:label}).first().click();
  const chunks=[];for await(const chunk of await (await ready).createReadStream())chunks.push(chunk);
  await p.keyboard.press('Escape');return Buffer.concat(chunks).toString();
 }
 const svg=await download('SVG 矢量图',true);
 const attrs=await p.evaluate(({svg,first,manual})=>{
  const doc=new DOMParser().parseFromString(svg,'image/svg+xml');
  return [first,manual].map(id=>{
   const text=doc.querySelector('[data-id="'+id+'"] text');
   return ['font-size','font-weight','font-style'].map(k=>text.getAttribute(k));
  });
 },{svg,first,manual});
 assert.deepEqual(attrs,[['17','600','italic'],['17','400','normal']]);
 const json=await download('下载资料库备份');
 assert.deepEqual(JSON.parse(json).maps[0].levelStyles,theme.levelStyles);
 const portable=await download('下载便携工作台');
 assert.ok(!json.includes(theme.id)&&!portable.includes(theme.id));
 await toggle(p);await p.locator('[data-inspector-tab=diagram]').click();
 await p.locator('#qisi-style-template-trigger').click();await p.locator('.ql-content').click();
 await p.locator('[data-template-use="'+library.templates[0].id+'"]').click();
 await p.locator('#modal-actions .primary').click();
 await p.waitForFunction(()=>Zhijian.getDocument().maps.length===2);
 const content=await active(p);
 assert.notEqual(content.id,map.id);assert.equal(content.levelStyles,undefined);
 assert.ok(Object.values(content.nodes).some(n=>n.note==='仅在主动选择内容后带入'));
 assert.ok(!content.nodes[tip]);
 assert.equal((await cat()).defaultId,theme.id);
 console.log('PASS actual SVG, JSON and portable isolation, content template with fresh IDs and no blank-map default');
 await eventually(async()=> (await store.read()).library.maps.length===2);
 // Remove the default in an independent window. Wait for the explicit
 // template application to reach disk before comparing document revisions.
 const other=await page(1200);
 await other.evaluate(()=>QisiStyleDefaults.forNewMap());
 await toggle(other);await other.locator('[data-inspector-tab=diagram]').click();
 await other.locator('#qisi-style-template-trigger').click();
 await other.locator('[data-template-id="'+theme.id+'"]').click();
 const applied=await active(other);
 let saved;
 await eventually(async()=>{
  saved=await store.read();
  const disk=saved.library.maps.find(m=>m.id===applied.id);
  return disk.updatedAt===applied.updatedAt&&!!disk.levelStyles&&!(await draft(other)).dirty;
 });
 other.once('dialog',d=>d.accept());
 await action(other,'delete');
 await eventually(async()=> (await cat()).defaultId===null);
 assert.equal(await p.evaluate(()=>QisiStyleDefaults.forNewMap()),null);
 let after;await eventually(async()=>{after=await store.read();return true;});
 assert.equal(after.diskVersion,saved.diskVersion);assert.deepEqual(after.library.maps,saved.library.maps);
 await other.close();
 console.log('PASS deleting the default returns null and leaves both stored maps untouched');
}
try{
 await store.init(library);server=await start({dataDir,port:0,updates:false});
 browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH,args:['--disable-background-networking']});
 if(evidence)console.log('Evidence',evidence);
 await gestures();
 const narrow=await panel(1200,{width:320},260);await narrow.close();
 await legacyWidth(320,1360,280);
 await legacyWidth(367,1200,367);
 const p=await panel(1600,null,280);
 const {rule,theme}=await styles(p);await p.close();
 await server.close();server=await start({dataDir,port:0,updates:false});
 const next=await page(1200);
 assert.deepEqual((await active(next)).levelStyles,rule);
 assert.deepEqual((await next.evaluate(()=>QisiStyleDefaults.forNewMap())).levelStyles,rule);
 assert.equal((await cat()).defaultId,theme.id);assert.deepEqual(errors,[]);
 console.log('PASS server restart and fresh browser context');
 await exportsAndContent(next,theme);assert.deepEqual(errors,[]);
 if(evidence)await fs.writeFile(path.join(evidence,'geometry.json'),JSON.stringify(results,null,2));
}finally{
 await browser?.close();await server?.close();
 assert.equal(path.dirname(dataDir),tmp);await fs.rm(dataDir,{recursive:true,force:true});
}
