// Reproduce the shipping neutral editor, no inherited UI preferences. Record
// intersections in CSS pixels instead of inferring geometry from a screenshot.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import fs from 'node:fs/promises';
import {start} from '../local/server.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH||'playwright');
const tmp=fileURLToPath(new URL('../.tmp',import.meta.url));
await fs.mkdir(tmp,{recursive:true});
let server;
const shots=process.env.QISI_DOCK_EVIDENCE?await fs.mkdtemp(path.join(tmp,'dock-shots-')):null;
const errors=[],failures=[];
let browser;
const settle=p=>p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))));
async function measure(p,label) {
  const info=await p.evaluate(()=>{
    const el=s=>document.querySelector(s);
    const rect=n=>n.getBoundingClientRect();
    const editor=el('#inline-editor'),bar=el('#qisi-run-toolbar'),menu=el('#qisi-run-popover');
    if (!bar||editor.hidden||bar.hidden) return {lost:true};
    const dock=rect(el('#inspector-dock')),area=rect(el('#canvas-area'));
    const a=rect(editor),b=rect(bar),m=menu.hidden?null:rect(menu);
    const intersects=(x,y)=>!!(x&&y&&x.left<y.right&&x.right>y.left&&x.top<y.bottom&&x.bottom>y.top);
    const hits=x=>Array.from(document.querySelectorAll('#nodes .map-node')).filter(n=>
      n.dataset.id!=='editor-1' && intersects(x,rect(n))).map(n=>n.dataset.id);
    const ceiling=Math.max(area.top,rect(el('.topbar')).bottom);
    const overflow=x=>x?Math.round(Math.max(x.right-dock.left,area.left-x.left,ceiling-x.top,x.bottom-area.bottom)):null;
    return {editorGap:Math.round(dock.left-a.right),barGap:Math.round(dock.left-b.right),menuGap:m?Math.round(dock.left-m.right):null,barOverflow:overflow(b),menuOverflow:overflow(m),
      barHits:hits(b),menuHits:hits(m),barEditor:intersects(b,a),menuEditor:intersects(m,a),
      menuBar:intersects(m,b),focused:document.activeElement===editor,text:editor.textContent,
      menuScroll:m?menu.scrollHeight-menu.clientHeight:null};
  });
  if(label.endsWith('-type')||label.endsWith('-family'))console.log(label,JSON.stringify(info));
  if (shots) await p.screenshot({path:path.join(shots,label+'.png')});
  if(info.lost||info.barOverflow>0||info.menuOverflow>0||info.barEditor||info.menuEditor||
      info.menuBar||info.barHits.length||info.menuHits.length||info.editorGap<8||!info.focused||info.text!=='未落笔b'){console.error('FAIL',label,info);failures.push(label);}
  return info;
}
async function run(width,height){
  const ctx=await browser.newContext({viewport:{width,height},serviceWorkers:'block'});
  try {
    const p=await ctx.newPage();
    p.on('pageerror',e=>errors.push(e.message));
    p.setDefaultTimeout(9000);
    await ctx.route(u=>u.origin!==server.origin||u.pathname.includes('open-maps-folder'),r=>r.abort());
    await p.goto(server.origin+'/');
    await exerciseEditingSpace(p,server.origin,width);
  } finally {await ctx.close();}
}
export async function exerciseEditingSpace(p,origin,width){
    const input=p.locator('#inline-editor');
    await p.locator('.map-node[data-id="editor-1"]').dblclick();
    await input.fill('未落笔b');
    await input.press('F4');
    await p.waitForFunction(()=>!Zhijian.getState().inspectorCollapsed);
    await p.waitForTimeout(300);
    const original=await p.evaluate(()=>Zhijian.getDocument());
    const editorId='editor-1';
    const initial=original.maps[0].nodes[editorId].title;
    const view=()=>p.evaluate(()=>Zhijian.getState().view);
    const before=await view();
    const bar=p.locator('#qisi-run-toolbar'),menu=p.locator('#qisi-run-popover');
    const show=async key=>{
      await bar.locator('[data-rich="'+key+'"]').click();
      await menu.waitFor();await settle(p);
    };
    const drag=async delta=>{
      const h=await p.locator('#inspector-resizer').boundingBox();
      await p.mouse.move(h.x+h.width/2,h.y+h.height/2);await p.mouse.down();
      await p.mouse.move(h.x+h.width/2-delta,h.y+h.height/2,{steps:10});
      await p.mouse.up();await settle(p);
    };
    const pick=async value=>{
      const option=menu.locator('[data-rich-value="'+value+'"]');
      await option.scrollIntoViewIfNeeded();
      assert(await option.evaluate(el=>{
        const r=el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
      }),'option obscured: '+value);
      await option.click();await menu.waitFor({state:'hidden'});await settle(p);
    };
    const noCommit=async()=>{
      assert.equal(await input.innerText(),'未落笔b');
      assert(await input.evaluate(el=>el===document.activeElement));
      assert.equal(await p.evaluate(id=>Zhijian.getDocument().maps[0].nodes[id].title,editorId),initial);
      const current=await (await fetch(origin+'/api/qisi/library')).json();
      assert.equal(current.library.maps[0].nodes[editorId].title,initial);
    };
    await input.press('Control+a');
    await settle(p);
    await measure(p,width+'-type');
    await show('family');
    const family=await measure(p,width+'-family');
    assert(family.menuScroll>0);
    const box=await menu.boundingBox();
    assert(await menu.locator('[role=option]').first().evaluate(el=>{
      const r=el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
    }),'first font is blocked by a native or web overlay');
    await p.mouse.move(box.x+16,box.y+18);await p.mouse.wheel(0,1000);
    await p.waitForFunction(()=>document.getElementById('qisi-run-popover').scrollTop>0);
    assert.deepEqual(await view(),before);
    assert.equal(await p.evaluate(()=>getSelection().toString()),'未落笔b');
    await drag(100);
    await measure(p,width+'-drag');
    await pick('consolas');await noCommit();
    await show('size');await measure(p,width+'-size');await pick('24');
    await show('color');await measure(p,width+'-color');
    assert(await menu.evaluate(el=>el.scrollWidth<=el.clientWidth),'palette clipped horizontally');
    await pick('#7a5fb0');
    const selected=await p.evaluate(()=>QisiRichEditor.state().style);
    assert.equal(selected.fontFamily,'consolas');
    assert.equal(selected.fontSize,24);assert.equal(selected.textColor,'#7a5fb0');
    assert.deepEqual(await view(),before);
    await noCommit();
    await input.press('F4');await settle(p);await measure(p,width+'-closed');
    await input.press('F4');await settle(p);await measure(p,width+'-again');
    await noCommit();assert.deepEqual(await view(),before);
    const wheelTarget=await p.evaluate(()=>{
      const canvas=document.getElementById('canvas'),r=canvas.getBoundingClientRect();
      for(let y=r.top+28;y<r.bottom-10;y+=22)for(let x=60;x<innerWidth-350;x+=35){
        if(canvas.contains(document.elementFromPoint(x,y)))return {x,y};
      }
    });
    assert(wheelTarget);
    await p.mouse.move(wheelTarget.x,wheelTarget.y);await p.mouse.wheel(0,-45);
    await p.waitForFunction(k=>Zhijian.getState().view.k!==k,before.k);
    await settle(p);await noCommit();await measure(p,width+'-zoom');
    const zoom=await view();
    await show('family');await measure(p,width+'-zoom-menu');
    await input.press('Escape');
    await menu.waitFor({state:'hidden'});await noCommit();
    await input.press('F4');await settle(p);
    assert.deepEqual(await view(),zoom);
    await input.press('Escape');await input.waitFor({state:'hidden'});
    const after=await p.evaluate(()=>Zhijian.getDocument().maps[0]);
    assert.deepEqual(after.nodes,original.maps[0].nodes);
    await p.locator('#canvas').press('Control+0');await settle(p);
    const fit=await p.evaluate(()=>{
      const canvas=document.getElementById('canvas');
      const first=document.querySelector('.map-node[data-id="organize-1"]').getBoundingClientRect();
      return {offset:canvas.style.translate,left:first.left,view:Zhijian.getState().view};
    });
    assert.equal(fit.offset,'','fit retained a panel offset');
    assert(fit.left>=0,'left branch outside the restored viewport');
    await p.locator('#canvas').press('1');await settle(p);
    assert.deepEqual(await view(),fit.view,'keyboard fit commands must agree');
    console.log('PASS input, selection, real menu scrolling, 3 choices, resize, zoom and cancellation',width);
    assert.deepEqual(failures,[]);
}
if(process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
 const dir=await fs.mkdtemp(path.join(tmp,'rich-dock-'));
 server=await start({port:0,dataDir:dir,updates:false});
 assert(![4380,4393,47831].includes(+new URL(server.origin).port));
 try {
  if(shots)console.log('evidence',shots);
  browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH||undefined,
    args:['--disable-background-networking','--proxy-server=http://127.0.0.1:0']});
  for(const [w,h] of [[960,690],[1360,768],[1152,690],[820,522],[760,520],[639,429]])await run(w,h);
  assert.deepEqual(errors,[]);assert.deepEqual(failures,[]);
} finally {
  await browser?.close();
  await server.close();
  assert.equal(path.dirname(dir),tmp);
  await fs.rm(dir,{recursive:true,force:true});
 }
}
