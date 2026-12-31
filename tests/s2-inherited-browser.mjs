// Regression: toggling a new, truly inherited first-level node must use the
// visible style, not the absence of a stored override. Exercise real HTTP/disk.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import fs from 'node:fs/promises';
import {start} from '../local/server.mjs';
import {Library} from '../local/library.mjs';
import model from '../local/model.cjs';
import R from '../src/reuse.js';
const {Core:C}=model;
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH||'playwright');
const tmp=fileURLToPath(new URL('../.tmp',import.meta.url));
await fs.mkdir(tmp,{recursive:true});
const dataDir=await fs.mkdtemp(path.join(tmp,'qisi-toggle-'));
const m=C.newMap('Main');
m.view={x:630,y:370,k:0.9};
m.levelStyles={
  first:{fontItalic:true,fontUnderline:true,fontWeight:600,fontSize:21,textColor:'#194780',shape:'ellipse'},
  deeper:{fontItalic:true,fontUnderline:true,fontWeight:600,fontSize:16,textColor:'#108240',shape:'square'}
};
const legacy=C.newMap('No rules');legacy.view={x:600,y:360,k:1};
const seed=R.library([m,legacy]);seed.revision='seed';
const mapsDir=path.join(dataDir,'maps');
await new Library(mapsDir).init(seed);
const app=await start({port:0,dataDir,updates:false});
assert(![4380,4393,47831].includes(+new URL(app.origin).port));
const errors=[];
let browser;
const off={fontItalic:false,fontUnderline:false,fontWeight:400};
const on={fontItalic:true,fontUnderline:true,fontWeight:600};
const keys=Object.keys(off);
const visible=s=>({fontItalic:s.fontStyle==='italic',fontUnderline:s.textDecorationLine.includes('underline'),fontWeight:+s.fontWeight});
try {
  browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH||undefined,
    args:['--disable-background-networking','--proxy-server=http://127.0.0.1:0']});
  const p=await browser.newPage({serviceWorkers:'block',viewport:{width:1440,height:910}});
  p.on('pageerror',e=>errors.push(e.message));
  await p.route(u=>u.origin!==app.origin||u.pathname.includes('open-maps-folder'),r=>r.abort());
  p.setDefaultTimeout(12000);
  await p.goto(app.origin+'/');
  const canvas=p.locator('#canvas'),editor=p.locator('#inline-editor');
  const node=id=>p.locator('.map-node[data-id="'+id+'"]');
  const read=id=>p.evaluate(id=>{
    const lib=Zhijian.getDocument();
    return lib.maps.find(m=>m.id===lib.activeId).nodes[id];
  },id);
  const css=loc=>loc.evaluate(e=>{
    const {fontStyle,textDecorationLine,fontWeight,fontSize,fill}=getComputedStyle(e);
    return {fontStyle,textDecorationLine,fontWeight,fontSize,fill};
  });
  const shown=async id=>visible(await css(node(id).locator('.node-title,.node-run').first()));
  const explicit=async id=>{
    const value=await read(id);
    return Object.fromEntries(Object.entries(value).filter(([k])=>!['id','title','note','children','collapsed','side'].includes(k)));
  };
  const add=async(parent,title)=>{
    await node(parent).click();await canvas.press('Tab');
    await editor.fill(title);await editor.press('Enter');
    const id=await p.evaluate(()=>Zhijian.getState().selectedId);
    assert.notEqual(id,parent);
    assert.equal((await read(id)).title,title);
    assert.deepEqual(await explicit(id),{});
    return id;
  };
  const flush=async()=>{
    await p.waitForFunction(()=>!Zhijian.getState().dirty &&
      document.querySelector('#qisi-disk-pill[aria-busy="false"]')?.textContent.includes('硬盘直存'));
    const result=await (await fetch(app.origin+'/api/qisi/library')).json();
    const physical=JSON.parse(await fs.readFile(path.join(mapsDir,'map-'+m.id+'.qisi.json'),'utf8')).map;
    assert.deepEqual(physical,result.library.maps[0]);
    return physical;
  };
  const first=await add(m.rootId,'Plain');
  assert.deepEqual(await shown(first),on);
  const steps=[];
  for (const k of ['i','u','b']) {
    await canvas.press('Control+'+k);
    steps.push(await explicit(first));
  }
  const disk=await flush();
  const screen=await shown(first);
  await p.reload();await node(first).waitFor();
  console.log('new child: overrides after I/U/B',JSON.stringify(steps),'after reload',await shown(first));
  assert.deepEqual(steps,[{fontItalic:false},{fontItalic:false,fontUnderline:false},off]);
  assert.deepEqual(screen,off);
  assert.deepEqual(await shown(first),off);
  for(const k of keys)assert.equal(disk.nodes[first][k],off[k]);
  assert.deepEqual(await explicit(first),off);
  console.log('PASS fresh child, sparse switches, disk and reload');
  const key=letter=>canvas.press('Control+'+letter);
  const pick=async id=>{await node(id).click();await canvas.focus();};
  const selectBoth=async(a,b)=>{
    await pick(a);await node(b).click({modifiers:['Control']});
    assert.deepEqual((await p.evaluate(()=>Zhijian.getState().selectedIds)).sort(),[a,b].sort());
    await canvas.focus();
  };
  await pick(first);await key('i');assert.equal((await shown(first)).fontItalic,true);
  await key('z');assert.deepEqual(await shown(first),off);
  await key('Shift+z');assert.equal((await shown(first)).fontItalic,true);
  await key('z');assert.deepEqual(await explicit(first),off);

  const rich=await add(m.rootId,'ABCDE');
  await node(rich).dblclick();
  await editor.press('Home');await editor.press('Shift+ArrowRight');
  assert.equal(await p.evaluate(()=>getSelection().toString()),'A');
  for(const k of ['i','u','b'])await editor.press('Control+'+k);
  await editor.press('Enter');
  const richNode=await read(rich);
  for(const k of keys)assert(!Object.hasOwn(richNode,k));
  assert.deepEqual(richNode.textRuns,[{start:0,end:1,style:off}]);
  const glyphs=node(rich).locator('.node-run');
  assert.deepEqual(visible(await css(glyphs.first())),off);
  assert.deepEqual(visible(await css(glyphs.last())),on);
  await pick(rich);await key('i');
  assert.deepEqual((await read(rich)).textRuns,[{start:0,end:1,style:{fontUnderline:false,fontWeight:400}}]);
  await key('z');
  assert.deepEqual((await read(rich)).textRuns,richNode.textRuns);
  console.log('PASS rich selection and whole-node toggle preserve unrelated run attributes');

  const inherited=await add(m.rootId,'Inherited');
  await pick(inherited);await key('k');
  await p.locator('#command-input').fill('取消斜体');
  await p.locator('#qisi-extra-commands button').filter({hasText:'取消斜体'}).click();
  assert.deepEqual(await explicit(inherited),{fontItalic:false});
  await key('z');assert.deepEqual(await explicit(inherited),{});
  console.log('PASS command palette uses inherited emphasis');
  await selectBoth(first,inherited);
  for(const k of ['i','u','b'])await key(k);
  assert.deepEqual(await shown(first),on);assert.deepEqual(await shown(inherited),on);
  assert.deepEqual(await explicit(inherited),{},'mixed selection must not pin the matching node');
  for(const k of ['i','u','b'])await key(k);
  assert.deepEqual(await explicit(first),off);assert.deepEqual(await explicit(inherited),off);
  await key('z');
  for(const id of [first,inherited])assert.equal((await shown(id)).fontWeight,600);
  await key('Shift+z');
  for(const id of [first,inherited])assert.deepEqual(await shown(id),off);
  console.log('PASS multi selection including mixed, single-step undo and redo');

  const panel=async()=>{
    if(await p.evaluate(()=>Zhijian.getState().inspectorCollapsed))await canvas.press('b');
    await p.locator('[data-inspector-tab="properties"]').click();
  };
  await panel();
  assert.equal(await p.locator('[data-batch-field="fontWeight"]').inputValue(),'400');
  const target=await add(m.rootId,'Target');
  await pick(target);await panel();
  const weight=p.locator('[data-appearance="node:fontWeight"]');
  assert.equal(await weight.inputValue(),'600');
  await p.locator('[data-picker-field="node:fontWeight"]').click();
  await p.locator('[data-choice-field="node:fontWeight"][data-choice-value="400"]').click();
  assert.deepEqual(await explicit(target),{fontWeight:400});
  assert.equal((await shown(target)).fontWeight,400);
  await key('b');
  assert.equal(await weight.inputValue(),'600');
  await key('z');await key('z');
  assert.deepEqual(await explicit(target),{});
  console.log('PASS single and multi inspector weight agrees with effective display');

  await pick(first);await key('Shift+c');await pick(target);await key('Shift+v');
  assert.deepEqual(await explicit(target),off);
  assert.deepEqual(await shown(target),off);
  await key('z');assert.deepEqual(await explicit(target),{});
  await pick(target);
  await p.locator('#app-menu-button').click();
  await p.getByRole('menuitem',{name:'格式刷',exact:true}).click();
  const sample=await p.evaluate(()=>QisiFormatPainter.getState().clipboard.style);
  for(const k of keys)assert.equal(sample[k],on[k]);
  assert.equal(sample.textColor,'#194780');assert.equal(sample.shape,'ellipse');
  await node(inherited).click();
  assert.deepEqual(await shown(inherited),on);
  assert.deepEqual(await explicit(inherited),{});
  await key('z');assert.deepEqual(await explicit(inherited),off);
  console.log('PASS brush and style-copy shortcuts in both directions, no unrelated pins');

  await pick(inherited);
  await canvas.press('Alt+ArrowRight');
  assert.equal(await p.evaluate(id=>ZCore.depthOf(Zhijian.getDocument().maps[0],id),inherited),2);
  assert.deepEqual(await explicit(inherited),off);
  assert.deepEqual(await shown(inherited),off);
  const moved=await css(node(inherited).locator('.node-title'));
  assert.equal(moved.fontSize,'16px');assert.equal(moved.fill,'rgb(16, 130, 64)');
  await key('z');
  assert.equal((await css(node(inherited).locator('.node-title'))).fontSize,'21px');
  await key('Shift+z');await flush();await p.reload();await node(inherited).waitFor();
  assert.deepEqual(await explicit(inherited),off);assert.deepEqual(await shown(inherited),off);
  assert.deepEqual((await read(rich)).textRuns,richNode.textRuns);
  console.log('PASS move and reload: toggles retained, size and color re-inherit');
  // Brush across depths; copy the actual level values, then undo cleanly.
  await pick(target);await key('Shift+c');await pick(inherited);await key('Shift+v');
  const painted=await read(inherited);
  assert.equal(painted.textColor,'#194780');
  assert.equal(painted.fontSize,21);assert.equal(painted.shape,'ellipse');
  assert.deepEqual(await shown(inherited),on);
  assert(!Object.hasOwn(painted,'fillColor'));
  assert(!Object.hasOwn(painted,'borderColor'));
  await key('z');assert.deepEqual(await explicit(inherited),off);
  await flush();
  await p.evaluate(id=>{
    const el=document.createElement('button');el.dataset.map=id;
    document.body.append(el);el.click();el.remove();
  },legacy.id);
  assert.equal(await p.evaluate(()=>Zhijian.getDocument().activeId),legacy.id);
  const oldChild=await add(legacy.rootId,'Older');
  assert.deepEqual(await shown(oldChild),off);
  for(const k of ['i','u','b'])await key(k);
  assert.deepEqual(await shown(oldChild),on);
  for(const k of ['i','u','b'])await key(k);
  assert.deepEqual(await shown(oldChild),off);
  assert.deepEqual(await explicit(oldChild),{fontWeight:400});
  await p.waitForFunction(()=>!Zhijian.getState().dirty &&
    document.querySelector('#qisi-disk-pill[aria-busy="false"]')?.textContent.includes('硬盘直存'));
  const oldSaved=JSON.parse(await fs.readFile(path.join(mapsDir,'map-'+legacy.id+'.qisi.json'),'utf8'));
  assert.equal(oldSaved.format,undefined);
  assert.equal(oldSaved.nodes[oldChild].fontItalic,undefined);
  assert.equal(oldSaved.nodes[oldChild].fontUnderline,undefined);
  console.log('PASS legacy style switches still use the original map encoding');
  assert.deepEqual(errors,[]);
} finally {
  for(const c of browser?.contexts()||[])await c.close();
  await browser?.close();await app.close();
  assert.equal(path.dirname(dataDir),tmp);
  await fs.rm(dataDir,{recursive:true,force:true});
}
