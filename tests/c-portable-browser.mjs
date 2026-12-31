// Verify the module shipped by the actual editor. These File objects are
// in memory. The transfer UI suite covers real downloads and filesystem moves.
import assert from 'node:assert/strict';
import http from 'node:http';
import {once} from 'node:events';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const {Core:C}=require('../local/model.cjs');
const {library}=require('../src/reuse.js');
const build=require('../v2/build.cjs');
let html=build.render(),browser;
const server=http.createServer((req,res)=>{
 if(req.url!=='/'||req.method!=='GET'){res.writeHead(404);res.end();return;}
 res.writeHead(200,{'content-type':'text/html;charset=utf-8','cache-control':'no-store'});
 res.end(html);
});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port;
const errors=[];
async function open(){
 const ctx=await browser.newContext({viewport:{width:1360,height:860},serviceWorkers:'block'});
 await ctx.route(u=>u.origin!==origin,route=>{errors.push('foreign request');return route.abort();});
 const page=await ctx.newPage();
 page.setDefaultTimeout(12000);
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+'/');
 await page.waitForFunction(()=>!!window.Zhijian);
 assert(await page.evaluate(()=>typeof window.ZPortableMap?.fromLibrary==='function'));
 return page;
}
try{
 assert(![4380,4393,47831].includes(server.address().port));
 browser=await chromium.launch({executablePath:process.env.BROWSER_PATH||undefined,headless:true,
  args:['--disable-background-networking','--proxy-server=http://127.0.0.1:0','--proxy-bypass-list=127.0.0.1']});
 const source=await open();
 const {encoded,editedId,root,first,tip,images,profileChecks}=await source.evaluate(async()=>{
  const C=ZCore,P=ZPortableMap;
  function bitmap(index,mime='image/png',colorSpace='srgb'){
   const canvas=document.createElement('canvas');canvas.width=24;canvas.height=16;
   const ctx=canvas.getContext('2d',{colorSpace});
   if(ctx.getContextAttributes().colorSpace!==colorSpace)throw Error('requested color space unavailable');
   ctx.fillStyle='rgb('+index*15+',30,90)';ctx.fillRect(0,0,24,16);
   ctx.fillStyle='white';ctx.fillRect(4,4,5,5);
   return canvas.toDataURL(mime);
  }
  const maps=Array.from({length:7},(_,i)=>{
   const map=C.newMap(i===3?'单图验证':'OTHER_'+i),root=map.rootId;
   const branch=C.addNode(map,root,'主题分支'),tip=C.addNode(map,branch,'内\ufffc联');
   const ref=C.addRoot(map,'第二个主题',{x:0,y:280});
   const picture=(n,id)=>({id,naturalWidth:24,naturalHeight:16,width:96,alt:'图片'+n,src:bitmap(n)});
   Object.assign(map.nodes[branch],{note:'本图备注 '+i,images:[picture(i,'p')],fontWeight:400,fontItalic:false});
   Object.assign(map.nodes[tip],{inlineImages:[{...picture(i+7,'q'),at:1,width:25}],
    textRuns:[{start:0,end:1,style:{fontWeight:600,textColor:'#245199'}}]});
   map.relations=[{id:'r',from:tip,to:ref,label:'同一张图',style:{dash:'dashdot',endArrow:'diamond'}}];
   map.layout='right';
   map.appearance={nodeShape:'ellipse',lineWidth:2.5};
   map.levelStyles={root:{fontSize:25},first:{fontSize:17,fontWeight:600,fontItalic:true},deeper:{fontSize:14}};
   return C.validateMap(map);
  });
  const lib=C.validateLibrary({format:'zhijian',version:1,libraryId:'PRIVATE_LIB',activeId:maps[0].id,maps,
    docs:[{id:'doc',title:'PRIVATE_DOC',note:'PRIVATE_REFERENCE'}],
    templates:[{id:'template',name:'PRIVATE_TEMPLATE',map:maps[0]}],
    snapshots:[{id:'snap',reason:'PRIVATE_SNAPSHOT',time:'then',map:maps[1]}]});
  const packed=JSON.parse(C.serializeLibrary(lib));
  const profileChecks=[];
  for(const mime of ['image/png','image/webp','image/jpeg']){
   const srgb=bitmap(11,mime),p3=bitmap(11,mime,'display-p3');
   const hasProfile=src=>atob(src.split(',')[1]).includes(mime==='image/png'?'iCCP':'acsp');
   profileChecks.push({mime,different:srgb!==p3,p3Profile:hasProfile(p3)});
   for(const src of [srgb,p3]){
    if(!src.startsWith('data:'+mime+';'))throw Error('encoder unavailable');
    const photo=C.newMap('图片');
    photo.nodes[photo.rootId].images=[{id:'photo',src,naturalWidth:24,naturalHeight:16,width:96}];
    const roundTrip=P.parse(P.serialize(photo));
    const result=roundTrip.nodes[photo.rootId].images[0].src;
    if(result!==src)throw Error('image bytes changed');
    const decoded=await createImageBitmap(new Blob([Uint8Array.from(atob(result.split(',')[1]),c=>c.charCodeAt(0))],{type:mime}));
    if(decoded.width!==24||decoded.height!==16)throw Error('wrong bitmap dimensions');
    decoded.close();
    // Exercise the file boundary without relying on one ICC profile.
    photo.nodes[photo.rootId].images[0].src='data:'+mime+';base64,'+btoa(atob(src.split(',')[1])+'TRAILING');
    let code;
    try{P.serialize(photo);}catch(e){code=e.code;}
    if(code!=='QISI_PORTABLE_IMAGE')throw Error('trailing bytes were allowed');
   }
  }
  packed.defaultId='PRIVATE_DEFAULT';packed.sections=['PRIVATE_SECTION'];packed.fileHandle='PRIVATE_HANDLE';
  const before=JSON.stringify(packed);
  const files=maps.map(m=>new File([P.fromLibrary(packed,m.id)],'same.qisi.json',{type:'application/json'}));
  const stable=async file=>P.parse(new Uint8Array(await file.arrayBuffer()));
  const contents=await Promise.all(files.map(f=>f.text()));
  for(let i=0;i<7;i++){
   const map=await stable(files[i]);
   if(P.serialize(map)!==contents[i]||map.id!==maps[i].id)throw Error('second export mismatch');
   const first=map.nodes[map.rootId].children[0],tip=map.nodes[first].children[0];
   for(const [im,n] of [[map.nodes[first].images[0],i],[map.nodes[tip].inlineImages[0],i+7]]){
    const bytes=Uint8Array.from(atob(im.src.split(',')[1]),c=>c.charCodeAt(0));
    const bmp=await createImageBitmap(new Blob([bytes],{type:'image/png'}));
    const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
    ctx.drawImage(bmp,0,0);bmp.close();
    const rgba=ctx.getImageData(0,0,1,1).data;
    if(rgba.join(',')!==[n*15,30,90,255].join(','))throw Error('wrong bitmap pixels');
   }
  }
  if(JSON.stringify(packed)!==before)throw Error('changed source');
  const moved=new File([files[3]],'moved.qisi.json');
  const selected=await stable(moved),root=selected.rootId;
  const first=selected.nodes[root].children[0],tip=selected.nodes[first].children[0];
  if(!Object.values(packed.imageAssets).every((src,i)=>contents[3].includes(src)===(i===6||i===7)))
    throw Error('wrong image scope');
  window.originalFiles=files;
  if(!profileChecks.some(r=>r.p3Profile&&r.different))throw Error('no alternate embedded color profile tested');
  return {encoded:await moved.text(),editedId:selected.id,root,first,tip,images:Object.keys(packed.imageAssets).length,profileChecks};
 });
 assert.equal(images,14);
 console.log('PASS sRGB and Display P3, bytes and decode',profileChecks);
 assert.doesNotMatch(encoded,/OTHER_|PRIVATE_|@image:/);
 const selected=C.validateMap(JSON.parse(encoded));
 assert.equal(selected.id,editedId);
 assert.equal(selected.roots.length,2);
 assert.equal(selected.relations[0].from,tip);
 assert.equal(selected.relations[0].to,selected.roots[1]);
 console.log('PASS seven in-memory files, 14 decoded PNGs, exact pixels and selected resources only');
 html=build.render(library(selected));
 const editing=await open();
 const selector=id=>'.map-node[data-id="'+id+'"]';
 const visible=async p=>{
  const read=id=>p.locator(selector(id)+' .node-title').first().evaluate(el=>{
   const css=getComputedStyle(el);
   return [css.fontSize,css.fontWeight,css.fontStyle];
  });
  assert.equal((await read(root))[0],'25px');
  assert.deepEqual(await read(first),['17px','400','normal']);
  const src=await p.locator('#nodes image').evaluateAll(nodes=>nodes.map(img=>img.getAttribute('href')));
  assert.deepEqual(src.sort(),[selected.nodes[first].images[0].src,selected.nodes[tip].inlineImages[0].src].sort());
  assert.match(await p.locator('#relation-labels').textContent(),/同一张图/);
 };
 await visible(editing);
 // The center of this node is an image. Double-click there edits its width.
 await editing.locator(selector(first)).click();
 await editing.locator('#canvas').press('F2');
 await editing.locator('#inline-editor').fill('独立文件编辑后');
 await editing.locator('#inline-editor').press('Enter');
 const second=await editing.evaluate(()=>ZPortableMap.fromLibrary(Zhijian.getDocument(),Zhijian.getDocument().activeId));
 const copy=await source.evaluate(async text=>{
  const moved=new File([text],'moved-again.qisi.json');
  const original=ZPortableMap.parse(await originalFiles[3].text());
  const destination={format:'zhijian',version:1,libraryId:'other',activeId:original.id,maps:[original]};
  const map=ZPortableMap.importCopy(destination,await moved.text());
  if(destination.maps.length!==1||destination.maps[0].id===map.id)throw Error('identity collision');
  return map;
 },second);
 assert.notEqual(copy.id,editedId);
 assert.equal(copy.nodes[first].title,'独立文件编辑后');
 assert.equal(copy.nodes[first].note,selected.nodes[first].note);
 assert.deepEqual(copy.nodes[tip],selected.nodes[tip]);
 assert.deepEqual(copy.relations,selected.relations);
 assert.deepEqual(copy.levelStyles,selected.levelStyles);
 assert.deepEqual(copy.rootPositions,selected.rootPositions);
 assert.deepEqual(copy.appearance,selected.appearance);
 html=build.render(library(copy));
 const reopened=await open();
 await visible(reopened);
 assert.equal(await reopened.locator(selector(first)+' .node-title').textContent(),'独立文件编辑后');
 assert.equal(await source.evaluate(()=>originalFiles[3].text()),encoded);
 assert.deepEqual(errors,[]);
 console.log('PASS actual canvas, inline editor, second share, moved File, same-name import and fresh browser context');
} finally {
 for(const ctx of browser?.contexts()||[])await ctx.close();
 await new Promise(resolve=>server.close(resolve));
 await browser?.close();
}
