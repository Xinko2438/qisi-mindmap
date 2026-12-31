// Screen space matters: the editor and SVG can jump together with a constant
// document camera. Compare both rectangles, the real selection and disk state.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {start} from '../local/server.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH||'playwright');
const tmp=fileURLToPath(new URL('../.tmp',import.meta.url));
await fs.mkdir(tmp,{recursive:true});
const work=await fs.mkdtemp(path.join(tmp,'wheel-edit-'));
const shots=process.env.QISI_DOCK_EVIDENCE?await fs.mkdtemp(path.join(tmp,'wheel-shots-')):null;
const server=await start({port:0,dataDir:work,updates:false});
assert(![4380,4393,47831].includes(+new URL(server.origin).port));
const endpoint=server.origin+'/api/qisi/library';
const disk=async()=> (await fetch(endpoint)).json();
const failures=[],errors=[];
const settle=async p=>{
  await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>r())))));
  await p.waitForTimeout(220);
};
async function at(p){
  return p.evaluate(()=>{
    const node=document.querySelector('.map-node[data-id="editor-1"]').getBoundingClientRect();
    const input=document.getElementById('inline-editor'),e=input.getBoundingClientRect();
    const dock=document.getElementById('inspector-dock').getBoundingClientRect();
    const bar=document.getElementById('qisi-run-toolbar')?.getBoundingClientRect();
    const state=Zhijian.getState(),doc=Zhijian.getDocument();
    const selection=window.getSelection();
    return {x:node.left,y:node.top,ex:e.left,ey:e.top,bx:bar?.left,by:bar?.top,gap:dock.left-e.right,
      closed:state.inspectorCollapsed,view:state.view,translate:document.getElementById('canvas').style.translate,
      input:input.hidden?null:input.innerText,focused:document.activeElement===input,
      selection:[selection.toString(),selection.anchorOffset,selection.focusOffset],
      active:doc.activeId,title:doc.maps.find(m=>m.id===doc.activeId).nodes['editor-1'].title};
  });
}
const draft='在写的最后一笔';
async function exercise(width){
  const ctx=await browser.newContext({viewport:{width,height:720},serviceWorkers:'block'});
  try{
    const p=await ctx.newPage(),writes=[];
    p.setDefaultTimeout(10000);
    p.on('pageerror',e=>errors.push(e.message));
    p.on('request',r=>{if(r.url()===endpoint&&r.method()==='PUT')writes.push(r);});
    await ctx.route(u=>u.origin!==server.origin||u.pathname.includes('open-maps-folder'),r=>r.abort());
    await p.goto(server.origin+'/');
    const start=await disk();
    const input=p.locator('#inline-editor'),target=p.locator('.map-node[data-id="editor-1"]');
    await target.dblclick();await input.fill(draft);
    await input.press('Home');await input.press('Shift+ArrowRight');await input.press('Shift+ArrowRight');
    const toggle=async()=>{
      const was=(await at(p)).closed;
      await p.keyboard.press('F4');await settle(p);
      const result=await at(p);assert.notEqual(result.closed,was);
      return result;
    };
    const base=await toggle();assert(!base.closed);
    await p.mouse.move(150,477);await p.mouse.wheel(0,-70);
    await p.waitForFunction(k=>Zhijian.getState().view.k>k,base.view.k);await settle(p);
    const zoomed=await at(p);
    if(shots)await p.screenshot({path:path.join(shots,width+'-before.png')});
    const end=await toggle();
    if(shots)await p.screenshot({path:path.join(shots,width+'-after.png')});
    console.log(width,JSON.stringify({before:zoomed.x,after:end.x,dx:end.x-zoomed.x,
      editorDelta:end.ex-zoomed.ex,toolbarDelta:end.bx-zoomed.bx,zoom:zoomed.view.k,offset:[base.translate,zoomed.translate,end.translate]}));
    assert.deepEqual(end.view,zoomed.view);
    for(const s of [base,zoomed,end]){
      assert(Number.isFinite(s.bx)&&Number.isFinite(s.by));
      assert.equal(s.input,draft);assert(s.focused);assert(s.ex>=0&&s.gap>=8);
      assert.equal(s.title,start.library.maps[0].nodes['editor-1'].title);
      assert.equal(s.selection[0],'在写');assert.deepEqual(s.selection,base.selection);
    }
    if(['x','y','ex','ey','bx','by'].some(k=>Math.abs(end[k]-zoomed[k])>1))failures.push(width);
    const stays=(from,to,keys=['x','y','ex','ey'])=>{
      assert.deepEqual(to.view,from.view);
      for(const k of keys)assert(Math.abs(to[k]-from[k])<=1,JSON.stringify({width,k,from,to}));
    };
    const reopened=await toggle();
    assert(reopened.gap>=8);assert.equal(reopened.input,draft);
    assert.deepEqual(reopened.selection,base.selection);
    stays(end,await toggle());
    await toggle();
    await input.press('Escape');await settle(p);
    const cancelled=await at(p);
    assert.equal(cancelled.input,null);assert.equal(cancelled.title,base.title);
    stays(cancelled,await toggle(),['x','y']);
    const canvas=p.locator('#canvas');
    await canvas.press('Control+0');await settle(p);
    const fit=await at(p);assert.equal(fit.translate,'');
    await target.dblclick();await input.fill(draft);await settle(p);
    const clean=await at(p);await toggle();
    const reverted=await toggle();stays(clean,reverted);
    assert.equal(reverted.translate,'','opening alone is reversible');
    await input.press('Escape');await settle(p);
    await canvas.press('1');await settle(p);
    stays(fit,await at(p),['x','y']);
    // Ordinary non-edit movement remains user-owned as well.
    await target.click();await toggle();
    await p.mouse.move(150,477);await p.mouse.wheel(0,-70);
    await p.waitForFunction(k=>Zhijian.getState().view.k>k,fit.view.k);await settle(p);
    const ordinary=await at(p);stays(ordinary,await toggle(),['x','y']);
    await toggle();
    const blank=await p.evaluate(()=>{
      for(let y=85;y<innerHeight-55;y+=15)for(let x=150;x<innerWidth/2;x+=20){
        const n=document.elementFromPoint(x,y);
        if(n?.closest('#canvas')&&!n.closest('.map-node,[data-relation],[data-fold]'))return {x,y};
      }
    });
    assert(blank);
    await p.mouse.move(blank.x,blank.y);await p.mouse.down();
    await p.mouse.move(blank.x-31,blank.y+18,{steps:6});await p.mouse.up();await settle(p);
    const panned=await at(p);assert.notDeepEqual(panned.view,ordinary.view);
    stays(panned,await toggle(),['x','y']);
    await canvas.press('Control+0');await settle(p);stays(fit,await at(p),['x','y']);
    await p.waitForTimeout(800);
    assert.equal(writes.length,0);assert.deepEqual(await disk(),start);
    console.log('PASS repeated open/close, cancel, open-only reversal, normal zoom, pan and both resets; zero writes',width);
    if(width!==1360)return;
    // Commit with the panel open, then switch while keeping views window-local.
    await target.dblclick();await input.fill('committed');await toggle();
    await p.mouse.move(150,477);await p.mouse.wheel(0,-70);
    await p.waitForFunction(k=>Zhijian.getState().view.k>k,fit.view.k);await settle(p);
    const beforeCommit=await at(p);
    assert(beforeCommit.gap>=8);
    await input.press('Enter');await settle(p);
    const done=await at(p);assert.equal(done.input,null);assert.equal(done.title,'committed');
    stays(done,await toggle(),['x','y']);
    const stored=async count=>{
      await p.waitForFunction(()=>!Zhijian.getState().dirty&&
        document.querySelector('#qisi-disk-pill[aria-busy="false"]')?.textContent.includes('硬盘直存'));
      const payload=await disk();
      assert.equal(payload.mapCount,count);
      assert.equal(payload.library.maps[0].nodes['editor-1'].title,'committed');
      return payload;
    };
    await stored(1);assert.equal(writes.length,1);
    await canvas.press('Control+k');await p.locator('#command-input').fill('新建空白导图');
    await p.locator('#command-input').press('Enter');await p.locator('#prompt-input').fill('Other');
    await p.locator('#modal-actions button.primary').click();
    await p.waitForFunction(()=>Zhijian.getDocument().maps.length===2);await settle(p);
    const snapshot=await stored(2),count=writes.length;
    const other=snapshot.library.maps[1];
    assert.equal(other.title,'Other');
    assert.equal(await canvas.evaluate(el=>el.style.translate),'','other map inherited a screen offset');
    const switchMap=id=>p.evaluate(id=>{
      const button=document.createElement('button');button.dataset.map=id;
      document.body.append(button);button.click();button.remove();
    },id);
    await switchMap(done.active);await settle(p);
    const returned=await at(p);assert.equal(returned.title,'committed');
    stays(done,returned,['x','y']);
    await toggle();stays(returned,await toggle(),['x','y']);
    await canvas.press('Control+0');await settle(p);assert.equal((await at(p)).translate,'');
    await switchMap(other.id);await settle(p);
    assert.equal(await canvas.evaluate(el=>el.style.translate),'');
    await switchMap(done.active);await p.waitForTimeout(850);
    assert.equal((await at(p)).translate,'','reset must survive another switch');
    assert.equal(writes.length,count);assert.deepEqual(await disk(),snapshot);
    await p.reload();await target.waitFor();
    assert.equal((await at(p)).title,'committed');
    console.log('PASS finished input, zero false commits across navigation, reset and reload');
  }finally{await ctx.close();}
}
let browser;
try {
  if(shots)console.log('evidence',shots);
  browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH||undefined,
    args:['--disable-background-networking','--proxy-server=http://127.0.0.1:0']});
  for(const width of [760,960,1360])await exercise(width);
  assert.deepEqual(errors,[]);
  assert.deepEqual(failures,[],'collapsing inspector moved a zoomed live draft');
}finally{
  await browser?.close();await server.close();
  assert.equal(path.dirname(work),tmp);await fs.rm(work,{recursive:true,force:true});
}
