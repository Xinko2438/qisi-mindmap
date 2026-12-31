// Exercise the built shell, actual host API, live canvas and downloaded bytes.
// No C/D controls or simulated persistence. The only seed is synthetic.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import fs from 'node:fs/promises';
import path from 'node:path';
import model from '../local/model.cjs';
import R from '../src/reuse.js';
import {Library} from '../local/library.mjs';
import {start} from '../local/server.mjs';
const C=model.Core,{chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH||'playwright');
const tmp=fileURLToPath(new URL('../.tmp',import.meta.url));
await fs.mkdir(tmp,{recursive:true});
const dataDir=await fs.mkdtemp(path.join(tmp,'s2-canvas-'));
const map=C.newMap('Root'),root=map.rootId;
const first=C.addNode(map,root,'First'),deep=C.addNode(map,first,'Deep');
const manual=C.addNode(map,root,'Manual'),rich=C.addNode(map,root,'XY');
const extra=C.addRoot(map,'Extra',{x:0,y:450});
map.view={x:520,y:260,k:0.9};
map.levelStyles={
  root:{fontSize:30,fontFamily:'mono',fillColor:'#128450'},
  first:{fontSize:21,fontWeight:600,fontItalic:true,fontUnderline:true,textColor:'#123456',shape:'ellipse'},
  deeper:{fontSize:13,textColor:'#765432',fillColor:'#baf358',shape:'square'}
};
Object.assign(map.nodes[manual],{fontWeight:400,fontItalic:false,fontUnderline:false,textColor:'#cc1122'});
map.nodes[rich].textRuns=[{start:0,end:1,style:{fontSize:16,fontWeight:400,fontItalic:false,fontUnderline:false,textColor:'#ee3322'}}];
const seed=R.library(map);seed.revision='synthetic';
const dir=path.join(dataDir,'maps');
let app,browser;
const errors=[];
try {
  await new Library(dir).init(seed);
  app=await start({dataDir,port:0,updates:false});
  assert(![4380,4393,47831].includes(Number(new URL(app.origin).port)));
  browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH||undefined,
    args:['--disable-background-networking','--proxy-server=http://127.0.0.1:0']});
  async function open(url){
    const page=await browser.newPage({serviceWorkers:'block',viewport:{width:1520,height:960},acceptDownloads:true});
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(12000);
    await page.route(u=>/^https?:$/.test(u.protocol) && u.origin!==app.origin,r=>r.abort());
    await page.goto(url);
    await page.waitForFunction(()=>!!window.QisiApp);
    return page;
  }
  const a=await open(app.origin+'/'),b=await open(app.origin+'/');
  const node=(p,id)=>p.locator('.map-node[data-id="'+id+'"]');
  const signature=(page,id)=>node(page,id).evaluate(el=>[...el.querySelectorAll('.node-title,.node-run')].map(t=>{
    const s=getComputedStyle(t);
    return [s.fontSize,s.fontWeight,s.fontStyle,s.textDecorationLine,s.fill];
  }));
  const expected=['21px','600','italic','underline','rgb(18, 52, 86)'];
  assert.equal((await signature(a,root))[0][0],'30px');
  assert.equal((await signature(a,extra))[0][0],'30px');
  assert.deepEqual((await signature(a,first))[0],expected);
  assert.equal((await signature(a,deep))[0][0],'13px');
  assert.deepEqual((await signature(a,manual))[0],['21px','400','normal','none','rgb(204, 17, 34)']);
  assert.deepEqual(await signature(a,rich),[['16px','400','normal','none','rgb(238, 51, 34)'],expected]);
  // Render the same branch focused and moved, without mutating the live map.
  const probe=await a.evaluate(({manual,first,deep})=>{
    const doc=Zhijian.getDocument(),m=doc.maps[0];
    const focus=ZCore.layout(m,{focusId:first}).byId[first].size;
    ZCore.moveNode(m,manual,first);
    const moved=ZVisual.style(m,m.nodes[manual],ZCore.depthOf(m,manual));
    const child=ZCore.addNode(m,deep,'later');
    return {focus,moved,childSize:ZCore.layout(m).byId[child].size,manual:m.nodes[manual]};
  },{manual,first,deep});
  assert.equal(probe.focus,21);assert.equal(probe.moved.size,13);
  assert.equal(probe.moved.text,'#cc1122');assert.equal(probe.moved.italic,false);
  assert.equal(probe.manual.fontSize,undefined);assert.equal(probe.childSize,13);
  await node(a,rich).dblclick();
  const runs=await a.locator('#inline-editor span').evaluateAll(spans=>spans.map(el=>{
    const s=getComputedStyle(el);return [s.fontSize,s.fontWeight,s.fontStyle,s.textDecorationLine,s.color];
  }));
  assert.deepEqual(runs,[['16px','400','normal','none','rgb(238, 51, 34)'],expected]);
  await a.locator('#inline-editor').press('Escape');
  console.log('PASS actual roots, focus, insert, move, manual false and rich editor spans');

  await b.evaluate(()=>{
    window.seen={};
    for(const k of ['sections','styles'])__qisiHostV2[k].subscribe(({version})=>seen[k]=version);
  });
  const versions=await a.evaluate(async mapId=>{
    const commit=async(k,payload)=>{
      const api=__qisiHostV2[k],{libraryId,version,state}=await api.read();
      const r=await api.commit({libraryId,opId:crypto.randomUUID(),baseVersion:version,...payload(state)});
      if(r.status!=='applied')throw Error(k+' '+r.status);
      return r.version;
    };
    await commit('sections',()=>({action:{type:'create',id:'area',name:'Private area'}}));
    const sections=await commit('sections',()=>({action:{type:'assign',mapId,sectionId:'area'}}));
    const styles=await commit('styles',state=>({state:{...state,items:[{id:'l',name:'Private style',kind:'levels',levelStyles:{root:{fontSize:22}}}]}}));
    return {sections,styles};
  },map.id);
  await b.waitForFunction(v=>seen.sections===v.sections&&seen.styles===v.styles,versions);
  assert.deepEqual(await b.evaluate(async()=> (await __qisiHostV2.sections.read()).state.membership),{[map.id]:'area'});
  assert.deepEqual((await signature(b,first))[0],expected);
  console.log('PASS browser host methods and cross-profile SSE for both catalogs');

  async function download(label,image=false){
    await a.locator('#app-menu-button').click();
    await a.locator('#popup-menu [role=menuitem]').filter({hasText:'导出与备份'}).first().click();
    if(image)await a.locator('#popup-menu [role=menuitem]').filter({hasText:'导出图片'}).click();
    const pending=a.waitForEvent('download');
    if(image)await a.locator('#modal-actions').getByRole('button',{name:label,exact:true}).click();
    else await a.locator('#popup-menu [role=menuitem]').filter({hasText:label}).first().click();
    const file=await pending;
    const bytes=Buffer.concat(await (await file.createReadStream()).toArray());
    await a.keyboard.press('Escape');
    return bytes;
  }
  const svg=(await download('SVG 矢量图',true)).toString();
  const exported=await a.evaluate(({svg,rich,first})=>{
    const doc=new DOMParser().parseFromString(svg,'image/svg+xml');
    const text=id=>[...doc.querySelectorAll('[data-id="'+id+'"] text')].map(el=>
      ['font-size','font-weight','font-style','text-decoration','fill'].map(k=>el.getAttribute(k)));
    return {first:text(first),rich:text(rich)};
  },{svg,rich,first});
  const firstAttrs=['21','600','italic','underline','#123456'];
  assert.deepEqual(exported.first[0],firstAttrs);
  assert.deepEqual(exported.rich,[['16','400','normal','none','#ee3322'],firstAttrs]);
  const png=await download('PNG 图片',true);
  assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  const pixels=await a.evaluate(async data=>{
    const blob=new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'image/png'});
    const bmp=await createImageBitmap(blob),canvas=document.createElement('canvas');
    canvas.width=bmp.width;canvas.height=bmp.height;
    const ctx=canvas.getContext('2d');ctx.drawImage(bmp,0,0);
    const rgba=ctx.getImageData(0,0,bmp.width,bmp.height).data;
    let matched=0;
    for(let i=0;i<rgba.length;i+=4)if(rgba[i]===186&&rgba[i+1]===243&&rgba[i+2]===88&&rgba[i+3]===255)matched++;
    return matched;
  },png.toString('base64'));
  assert(pixels>100);
  const backup=JSON.parse((await download('下载资料库备份')).toString());
  assert.equal(backup.minEditor,'0.18.0');
  assert.deepEqual(backup.maps[0].levelStyles,map.levelStyles);
  assert.equal(backup.maps[0].nodes[manual].fontItalic,false);
  assert.equal(backup.maps[0].nodes[first].fontSize,undefined);
  const portable=await download('下载便携工作台');
  assert(!portable.includes('Private area')&&!portable.includes('Private style')&&!portable.includes('id="qisi-disk-state"'));
  const html=path.join(dataDir,'portable.html');
  await fs.writeFile(html,portable,{flag:'wx'});
  const reopened=await open(pathToFileURL(html).href);
  assert.deepEqual(await signature(reopened,rich),await signature(a,rich));
  assert.deepEqual(errors,[]);
  console.log('PASS actual SVG attributes, PNG color pixels='+pixels+', JSON and independent portable HTML');
} finally {
  for (const c of browser?.contexts()||[])await c.close();
  await browser?.close();await app?.close();
  assert.equal(path.dirname(dataDir),tmp);
  await fs.rm(dataDir,{recursive:true,force:true});
}
