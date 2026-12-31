// Reproduce the lossy-validator case through the compiled editor and the
// versioned HTTP path. A network double only strips data in the negative case.
import {strict as assert} from 'node:assert';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import fs from 'node:fs/promises';
import {start} from '../local/server.mjs';
import {Library} from '../local/library.mjs';
import build from '../v2/build.cjs';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH||'playwright');
const tmp=fileURLToPath(new URL('../.tmp',import.meta.url));
await fs.mkdir(tmp,{recursive:true});
const dataDir=await fs.mkdtemp(path.join(tmp,'opaque-'));
const maps=path.join(dataDir,'maps'),seed=build.data();
seed.revision='fixture';seed.libraryId='opaque-demo';
const initial=await new Library(maps).init(seed);
const file=path.join(maps,initial.files.get(seed.activeId).name);
const read=async()=>JSON.parse(await fs.readFile(file,'utf8'));
const raw=await read();
raw.qaFuture={schema:5,flags:[false,null,7],label:'<opaque>'};
raw.nodes['organize-2'].qaFuture={nested:{metadata:true}};
await fs.writeFile(file,JSON.stringify(raw));
function verify(m,title) {
  assert.equal(m.nodes['organize-1'].title,title);
  assert.deepEqual(m.qaFuture,raw.qaFuture);
  assert.deepEqual(m.nodes['organize-2'].qaFuture,raw.nodes['organize-2'].qaFuture);
}
const app=await start({port:0,dataDir,updates:false});
const url=app.origin+'/api/qisi/library',errors=[];
let browser;
async function edit(p,title){
  await p.locator('.map-node[data-id="organize-1"]').dblclick();
  const input=p.locator('#inline-editor');
  await input.fill(title);
  const saved=p.waitForResponse(r=>r.url()===url&&r.request().method()==='PUT');
  await input.press('Enter');
  return saved;
}
async function open(){
  const p=await browser.newPage({serviceWorkers:'block',viewport:{width:1440,height:850}});
  p.setDefaultTimeout(15000);
  p.on('pageerror',e=>errors.push(e.message));
  await p.route(u=>u.origin!==app.origin||u.pathname.includes('open-maps-folder'),r=>r.abort());
  await p.goto(app.origin+'/');
  await p.locator('#qisi-disk-pill').waitFor({state:'attached'});
  return p;
}
try{
  assert(![4380,4393,47831].includes(+new URL(app.origin).port));
  browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH||undefined,
    args:['--disable-background-networking','--proxy-server=http://127.0.0.1:0']});
  const a=await open(),b=await open();
  const doc=p=>p.evaluate(()=>Zhijian.getDocument().maps[0]);
  const seen=async(p,title)=>{
    await p.locator('.map-node[data-id="organize-1"]').filter({hasText:title}).waitFor();
    verify(await doc(p),title);
  };
  for (const [writer,peer,title] of [[a,b,'edit A'],[b,a,'edit B']]) {
    const res=await edit(writer,title);
    assert.equal(res.status(),200);
    verify(JSON.parse(res.request().postDataJSON().libraryText).maps[0],title);
    verify(await read(),title);
    await seen(peer,title);
    await writer.reload();await seen(writer,title);
  }
  console.log('PASS opaque map and node data in both requests, files, peer views and reloads');
  const before=await fs.readFile(file);
  await a.route(url,async r=>{
    if (r.request().method()!=='PUT') return r.continue();
    const request=r.request().postDataJSON(),payload=JSON.parse(request.libraryText);
    delete payload.maps[0].qaFuture;
    delete payload.maps[0].nodes['organize-2'].qaFuture;
    request.libraryText=JSON.stringify(payload);
    await r.continue({postData:JSON.stringify(request)});
  });
  const rejected=await edit(a,'local pending');
  assert.equal(rejected.status(),422);
  assert.equal((await rejected.json()).code,'unknown_field_change');
  await a.locator('#qisi-disk-pill.is-error').waitFor();
  assert((await fs.readFile(file)).equals(before));
  verify(await doc(a),'local pending');
  await seen(b,'edit B');
  assert(await a.evaluate(()=>Object.keys(localStorage).some(k=>k.includes(':draft:')&&
    localStorage[k].includes('local pending')&&localStorage[k].includes('qaFuture'))));
  await a.reload();
  await a.locator('#qisi-drafts-btn').click();
  await a.locator('.qisi-draft-comparison').filter({hasText:'local pending'}).first().waitFor();
  assert((await fs.readFile(file)).equals(before));
  assert.deepEqual(errors,[]);
  console.log('PASS stripped request refused, original unchanged, rejected edit recoverable after reload');
}finally{
  for(const c of browser?.contexts()||[])await c.close();
  await browser?.close();await app.close();
  assert.equal(path.dirname(dataDir),tmp);
  await fs.rm(dataDir,{recursive:true,force:true});
}
