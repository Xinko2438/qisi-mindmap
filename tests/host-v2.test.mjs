import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import path from 'node:path';
import {start} from '../local/server.mjs';
import {Library} from '../local/library.mjs';
import {assetName,files,hostFiles,valid} from '../local/update-format.mjs';
import model from '../local/model.cjs';
import build from '../v2/build.cjs';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const testTemp=path.resolve(process.env.QISI_TEST_TMP||path.join(root,'.tmp'));
const pkg=JSON.parse(await fs.readFile(path.join(root,'package.json')));
const node=(lib,i=0)=>lib.maps[i].nodes['organize-1'];
const text=file=>fs.readFile(file,'utf8');
const read=async file=>JSON.parse(await text(file));
async function setup(t,n=7) {
  const temp=testTemp;
  await fs.mkdir(temp,{recursive:true});
  const dataDir=await fs.mkdtemp(path.join(temp,'host-'));
  const maps=path.join(dataDir,'maps'),meta=path.join(maps,'_meta');
  const store=new Library(maps);
  const seed=build.data();
  seed.libraryId='synthetic';
  seed.revision='seed';
  for(let i=1;i<n;i++)seed.maps.push({...structuredClone(seed.maps[0]),id:'sample-'+i});
  const initial=await store.init(seed);
  const servers=[];
  t.after(async()=>{
    for(const s of servers)await s.close();
    assert.equal(path.dirname(dataDir),temp);
    await fs.rm(dataDir,{recursive:true,force:true});
  });
  async function launch() {
    const s=await start({port:0,updates:false,dataDir});
    servers.push(s);
    const {origin}=s;
    const headers={'x-qisi-protocol':'2','x-qisi-client':pkg.version,'x-qisi-library':seed.libraryId};
    const api=(route='library',opts={})=>fetch(origin+'/api/qisi/'+route,
      {redirect:'error',signal:AbortSignal.timeout(5000),...opts,headers:{...headers,...opts.headers}});
    const get=async(route)=>{const r=await api(route);assert.equal(r.status,200);return r.json();};
    const put=(data,route='library',extra={})=>api(route,{method:'PUT',
      headers:{origin,'x-qisi-base-version':data.baseVersion,...extra},body:JSON.stringify(data)});
    return {origin,get,put,api};
  }
  const file=i=>path.join(maps,initial.files.get(seed.maps[i].id).name);
  return {...await launch(),launch,store,seed,maps,meta,file};
}
function change(base,fn=()=>{},extra={}) {
  const data=structuredClone(base.library);
  fn(data);
  data.revision=randomUUID();
  return {libraryId:data.libraryId,opId:randomUUID(),baseVersion:base.diskVersion,
    libraryText:model.Core.serializeLibrary(data),putIds:[data.maps[0].id],deleteIds:[],shared:[],...extra};
}

test('future map and node JSON survive editor normalization and a neighboring edit',async t=>{
  const {get,put,file,launch}=await setup(t,2);
  const old=await read(file(0));
  const extras={map:{v:3,opaque:[false,null,0,'<x>']},node:{mode:'locked',nested:{retain:true}}};
  old.qaFuture=extras.map;
  old.nodes['organize-2'].qaFuture=extras.node;
  await fs.writeFile(file(0),JSON.stringify(old));
  const base=await get(),unchanged=await text(file(1));
  const normalized=model.Core.validateLibrary(base.library);
  node(normalized).title='edited neighbor';
  const req=change({...base,library:normalized});
  const result=await (await put(req)).json();
  assert.equal(result.status,'applied');
  const saved=await read(file(0));
  assert.equal(saved.nodes['organize-1'].title,'edited neighbor');
  assert.deepEqual(saved.qaFuture,extras.map);
  assert.deepEqual(saved.nodes['organize-2'].qaFuture,extras.node);
  assert.deepEqual((await (await launch()).get()).library.maps[0],saved);
  assert.equal(await text(file(1)),unchanged);
  assert.deepEqual(JSON.parse(req.libraryText).maps[0].qaFuture,extras.map);
  assert.deepEqual(JSON.parse(req.libraryText).maps[0].nodes['organize-2'].qaFuture,extras.node);
});

test('a lossy or tampering client cannot drop opaque data or get a receipt; plain old maps still save',async t=>{
  const {get,put,file,meta}=await setup(t,2);
  const old=await read(file(0));
  old.qaFuture={n:1};old.nodes['organize-2'].qaFuture={n:2};
  await fs.writeFile(file(0),JSON.stringify(old));
  const original=await text(file(0)),base=await get();
  for(const omit of [m=>delete m.qaFuture,m=>delete m.nodes['organize-2'].qaFuture,
    m=>{m.nodes['organize-2'].qaFuture.n=3;}]){
    const req=change(base,l=>{node(l).title='unsaved';omit(l.maps[0]);});
    const response=await put(req);
    assert.equal(response.status,422);
    assert.equal((await response.json()).code,'unknown_field_change');
    assert.equal(await text(file(0)),original);
    assert.deepEqual(await get(),base);
    assert.equal((await get('receipt/'+req.opId)).status,'unknown');
    assert.equal(node(JSON.parse(req.libraryText)).title,'unsaved');
  }
  await assert.rejects(fs.access(path.join(meta,'before-save.zhijian.json')),{code:'ENOENT'});
  const other=await read(file(1));
  delete other.roots;delete other.rootPositions;
  await fs.writeFile(file(1),JSON.stringify(other));
  const simple=await get();
  const valid=change({...simple,library:model.Core.validateLibrary(simple.library)},l=>{
    node(l,1).title='old data edited';
  },{putIds:[other.id]});
  assert.equal((await put(valid)).status,200);
  assert.equal((await read(file(1))).nodes['organize-1'].title,'old data edited');
  assert.equal(await text(file(0)),original);
});

test('reject undeclared changes even with a nonempty but incomplete scope',async t=>{
  const {get,put,file,meta}=await setup(t,2);
  const base=await get(),raw=await text(file(0));
  for (const req of [
    change(base,l=>node(l).title='hidden',{putIds:[]}),
    change(base,l=>{node(l).title='declared';node(l,1).note='hidden';}),
    change(base,l=>l.docs.push({id:'d',title:'hidden',note:''})),
    change(base,l=>l.maps.reverse()),
    change(base,l=>l.maps.push({...l.maps[0],id:'extra'}),{shared:['mapOrder']})
  ]) {
    const r=await put(req);
    assert.equal(r.status,422);
    assert.equal((await r.json()).code,'undeclared_change');
    assert.equal((await get('receipt/'+req.opId)).status,'unknown');
    assert.deepEqual(await get(),base);
  }
  assert.equal(await text(file(0)),raw);
  await assert.rejects(fs.access(path.join(meta,'before-save.zhijian.json')),{code:'ENOENT'});
});

test('view and focus only do not rotate backups, advance disk version or claim a write',async t=>{
  const {get,put,meta}=await setup(t,2);
  const base=await get();
  for(const putIds of [[],[base.library.maps[0].id]]) {
    const req=change(base,l=>{
      l.activeId=l.maps[1].id;l.maps[0].view.x+=13;l.maps[0].updatedAt='clock-only';
    },{putIds});
    for(let attempt=0;attempt<2;attempt++){
      const r=await put(req);
      assert.equal(r.status,200);
      const data=await r.json();
      assert.equal(data.status,'unchanged');
      assert.equal(data.diskVersion,base.diskVersion);
    }
    assert.equal((await get('receipt/'+req.opId)).status,'unknown');
    assert.deepEqual(await get(),base);
  }
  await assert.rejects(fs.access(path.join(meta,'before-save.zhijian.json')),{code:'ENOENT'});
});

test('seven maps: no implicit deletion, only named edits and explicit deletion publish',async t=>{
  const {maps,file,get,put,meta}=await setup(t);
  const base=await get();
  const others=()=>Promise.all([1,2,3,4,5,6].map(i=>text(file(i))));
  const old=await others();
  const req=change(base,l=>{l.maps=l.maps.slice(0,1);node(l).title='one only';});
  assert.equal((await put(req)).status,200);
  const next=await get();
  assert.equal(next.mapCount,7);
  assert.equal(node(next.library).title,'one only');
  assert.deepEqual(next.library.docs,base.library.docs);
  assert.deepEqual(await others(),old);
  assert.deepEqual(await fs.readdir(path.join(maps,'_trash')),[]);
  assert.deepEqual(await read(path.join(meta,'before-save.zhijian.json')),base.library);
  const partial=change(next,l=>l.maps.pop(),{mode:'replace',shared:['mapOrder','docs','templates','snapshots']});
  assert.equal((await put(partial)).status,422);
  const bad=change(next,undefined,{deleteIds:[next.library.maps[6].id]});
  assert.equal((await put(bad)).status,422);
  assert.equal((await get()).diskVersion,next.diskVersion);
  const del=change(next,l=>l.maps.pop(),{putIds:[],deleteIds:[next.library.maps[6].id]});
  assert.equal((await put(del)).status,200);
  assert.equal((await get()).mapCount,6);
  const trash=await fs.readdir(path.join(maps,'_trash'));
  assert.equal(trash.length,1);
  assert.equal(await text(path.join(maps,'_trash',trash[0])),old[5]);
});

test('lost reply + peer edit + retry + explicit undo across restart',async t=>{
  const {get,put,launch,file}=await setup(t);
  const base=await get();
  const a=change(base,l=>node(l).title='to undo');
  await (await put(a)).body.cancel();
  const written=await get();
  assert.equal(node(written.library).title,'to undo');
  const peer=change(written,l=>l.maps[0].nodes['organize-2'].title='peer');
  assert.equal((await put(peer)).status,200);
  const second=await launch();
  const r=await second.get('receipt/'+a.opId);
  assert.equal(r.status,'applied');
  assert.equal(r.diskVersion,written.diskVersion);
  assert.equal((await second.get('receipt/missing')).status,'unknown');
  const dup=await (await second.put(a)).json();
  assert.equal(dup.status,'duplicate');
  assert.equal(dup.diskVersion,written.diskVersion);
  assert.equal((await put({...a,libraryText:peer.libraryText})).status,422);
  const current=await get();
  assert.equal((await put(change(written))).status,409);
  const undo=change(current,l=>node(l).title=node(base.library).title);
  assert.equal((await second.put(undo)).status,200);
  const actual=await read(file(0));
  assert.equal(actual.nodes['organize-1'].title,node(base.library).title);
  assert.equal(actual.nodes['organize-2'].title,'peer');
  assert.deepEqual((await get()).library.maps[0],actual);
});

test('old/raw clients, stale base, wrong library and foreign origin cannot write',async t=>{
  const {origin,get,api,put,file}=await setup(t,1);
  const base=await get(),req=change(base,l=>node(l).title='stale');
  const legacy=await fetch(origin+'/api/qisi/library',{method:'PUT',headers:{
    origin,'x-qisi-base-version':base.diskVersion},body:req.libraryText});
  assert.equal(legacy.status,412);
  assert.equal((await put(req,'library',{'x-qisi-client':'1.4.2'})).status,412);
  assert.equal((await put(req,'library',{origin:'https://example.invalid'})).status,403);
  assert.equal((await put({...req,libraryId:'wrong'})).status,422);
  assert.equal((await api('receipt/../bad')).status,404);
  const other=await read(file(0));other.nodes['organize-1'].title='external';
  await fs.writeFile(file(0),JSON.stringify(other));
  assert.equal((await put(req)).status,409);
  assert.equal(node((await get()).library).title,'external');
});

test('styles in two profiles: 60 entries, conflict, replay, restart and retained sources',async t=>{
  const {get,put,launch}=await setup(t,1);
  const before=await get(),base=await get('styles');
  const state=base.state;
  state.items=Array.from({length:60},(_,i)=>({id:'s'+i,name:'s'+i,kind:'theme',layout:'left',appearance:{nodeShape:'diamond'}}));
  state.defaultId='s0';
  state.defaultCandidates=['s0','s59'];
  state.sources={'source-A':{fingerprint:'a'.repeat(64),entries:[{id:'s0',fingerprint:'b'.repeat(64)}]}};
  const a={state,baseVersion:base.version,libraryId:base.libraryId,opId:'styleop-1'};
  const result=await (await put(a,'styles')).json();
  assert.equal(result.status,'applied');
  const other=await launch();
  assert.deepEqual((await other.get('styles')).state,state);
  assert.equal((await other.put({...a,opId:'b'},'styles')).status,409);
  assert.equal((await (await other.put(a,'styles')).json()).status,'duplicate');
  const b={...a,opId:'b',baseVersion:result.version};
  assert.equal((await put({...b,state:{...state,defaultId:'missing'}},'styles')).status,422);
  b.state={...state,defaultCandidates:[],defaultId:'s59',defaultResolved:true};
  assert.equal((await put(b,'styles')).status,200);
  assert.deepEqual((await get('styles')).state,b.state);
  assert.deepEqual(await get(),before);
});

test('style publication failure does not fence documents, recovery, restart or subsequent edits',async t=>{
  const {get,put,meta,launch,file}=await setup(t,2);
  const first=await get('styles'),before=await get();
  const req={libraryId:first.libraryId,opId:'style-1',baseVersion:first.version,
    state:{...first.state,items:[{id:'A',name:'A',kind:'theme',layout:'right',appearance:{nodeShape:'ellipse'}}]}};
  assert.equal((await put(req,'styles')).status,200);
  const saved=await get('styles');
  const next={...req,opId:'style-2',baseVersion:saved.version,state:{...saved.state,defaultId:'A'}};
  let failed=false;
  await intercept('link',async(original,from,to)=>{
    if (!failed && path.basename(to).startsWith('styles-v3-') && to.endsWith('.json')) {
      failed=true;throw Error('interrupted style write');
    }
    return original(from,to);
  },async()=>assert.equal((await put(next,'styles')).status,500));
  assert(failed);
  assert.deepEqual(await get(),before);
  await assert.rejects(fs.access(path.join(meta,'writing.lock')),{code:'ENOENT'});
  const reboot=await launch();
  assert.deepEqual(await reboot.get('styles'),saved);
  assert.equal((await reboot.put(next,'styles')).status,200);
  assert.equal((await reboot.get('styles')).state.defaultId,'A');
  const original=await text(file(0)),op=change(before,l=>{
    l.activeId=l.maps[1].id;l.maps[0].view.x+=100;node(l,1).title='second';
  },{putIds:[before.library.maps[1].id]});
  assert.equal((await reboot.put(op)).status,200);
  assert.equal((await get('receipt/'+op.opId)).status,'applied');
  assert.equal(await text(file(0)),original);
  assert.equal(node((await get()).library,1).title,'second');
});

test('persistent style failure preserves the old bytes while documents remain usable',async t=>{
  const {get,put,meta,launch}=await setup(t,1);
  const first=await get('styles'),before=await get();
  const req={libraryId:first.libraryId,opId:'style-1',baseVersion:first.version,
    state:{...first.state,items:[{id:'A',name:'A',kind:'theme',layout:'right',appearance:{nodeShape:'ellipse'}}]}};
  assert.equal((await put(req,'styles')).status,200);
  const saved=await get('styles');
  const file=path.join(meta,(await fs.readdir(meta)).find(n=>/^styles-v3-.*\.json$/.test(n)));
  const old=await text(file);
  const next={...req,opId:'style-2',baseVersion:saved.version,state:{...saved.state,defaultId:'A'}};
  await intercept('link',async(original,from,to)=>{
    if (to===file)throw Error('cannot install or restore styles');
    return original(from,to);
  },async()=>assert.equal((await put(next,'styles')).status,500));
  assert.equal(await text(file+'.previous'),old);
  const reboot=await launch();
  assert.deepEqual(await reboot.get(),before);
  assert.equal((await reboot.api('styles')).status,500);
  assert.equal((await reboot.put(next,'styles')).status,500);
  const stream=await reboot.api('events');
  const reader=stream.body.getReader();
  const op=change(before,l=>node(l).title='docs work');
  assert.equal((await reboot.put(op)).status,200);
  const version=(await reboot.get()).diskVersion;
  let events='';
  while(!events.includes(version)){
    const {done,value}=await reader.read();
    assert(!done,'document stream stopped on a style failure');
    events+=new TextDecoder().decode(value);
  }
  await reader.cancel();
  assert.equal(await text(file+'.previous'),old);
  assert.equal((await reboot.get('receipt/'+op.opId)).status,'applied');
});

test('sections: actions, NFC collisions, stale assignment, notifications, replay, restart and seven untouched files',async t=>{
  const {get,put,api,launch,meta,file}=await setup(t,7);
  const initial=await get(), catalog=await get('sections'), before=await get('styles');
  const search=()=>import('../src/reuse.js').then(({default:R})=>get().then(data=>R.search(data.library,'问题')));
  const hits=await search();
  const files=()=>Promise.all(initial.library.maps.map((_,i)=>text(file(i))));
  const original=await files();
  const metadata=await text(path.join(meta,'library-meta.json'));
  assert.deepEqual(catalog.state,{schemaVersion:1,sections:[],membership:{}});
  assert(!(await fs.readdir(meta)).some(f=>f.startsWith('sections-')));
  const submit=(base,action,opId=randomUUID())=>put({libraryId:catalog.libraryId,baseVersion:base.version,opId,action},'sections');
  const reader=(await api('events')).body.getReader();
  t.after(()=>reader.cancel().catch(()=>{}));
  const create={type:'create',id:'a',name:'  Café  '};
  const created=await (await submit(catalog,create,'op1')).json();
  assert.equal(created.status,'applied');
  let events='';
  while(!events.includes('event: sections\ndata: '+created.version)){
    const chunk=await reader.read();assert(!chunk.done);events+=new TextDecoder().decode(chunk.value);
  }
  await reader.cancel();
  assert.equal((await (await submit(catalog,create,'op1')).json()).status,'duplicate');
  assert.equal((await submit(catalog,{...create,name:'change'},'op1')).status,422);
  assert.equal((await submit(created,{type:'create',id:'b',name:'CAFE\u0301'})).status,422);
  assert.equal((await submit(created,{type:'rename',id:'a',name:'Café'})).status,200);
  const {state,version}=await get('sections');
  assert.equal(state.sections[0].name,'Café');
  assert.equal(version,created.version);
  const mapId=initial.library.maps[0].id;
  const assign={type:'assign',mapId,sectionId:'a'};
  for (const invalid of [{...assign,mapId:'gone'},{...assign,sectionId:'gone'},
    {...assign,path:'refuse'},{...assign,mapId:'__proto__'},{type:'remove',id:'bad'}])
    assert.equal((await submit(created,invalid)).status,422);
  const assigned=await (await submit(created,assign)).json();
  assert.equal(assigned.status,'applied');
  assert.equal((await submit(created,{...assign,sectionId:null})).status,409);
  const renamed=await (await submit(assigned,{type:'rename',id:'a',name:'资料'})).json();
  assert.equal(renamed.status,'applied');
  const other=await launch();
  assert.deepEqual((await other.get('sections')).state.membership,{[mapId]:'a'});
  const out=await (await submit(renamed,{...assign,sectionId:null})).json();
  assert.deepEqual((await get('sections')).state.membership,{});
  const again=await (await submit(out,assign)).json();
  const removed=await (await submit(again,{type:'remove',id:'a'})).json();
  assert.equal(removed.status,'applied');
  assert.equal((await submit(again,assign)).status,409);
  assert.equal((await submit(removed,assign)).status,422);
  assert.deepEqual((await other.get('sections')).state,catalog.state);
  assert.deepEqual(await get('styles'),before);
  assert.deepEqual(await get(),initial);
  assert.deepEqual(await files(),original);
  assert.deepEqual(await search(),hits);
  assert.equal(await text(path.join(meta,'library-meta.json')),metadata);
});

test('style v1 projects into v2 without writing the prior file; only themes can be default',async t=>{
  const {get,put,meta,launch}=await setup(t,1);
  const before=await get();
  const legacy=await read(path.join(root,'tests','d-style-state.example.json'));
  const hash=createHash('sha256').update(before.libraryId).digest('hex');
  const file=path.join(meta,'styles-v2-'+hash+'.json');
  const original=JSON.stringify({libraryId:before.libraryId,receipts:[],state:legacy,version:'v1'});
  await fs.writeFile(file,original);
  const snapshot=await get('styles');
  assert.equal(snapshot.state.schemaVersion,2);
  assert(! (await fs.readdir(meta)).some(n=>n.startsWith('styles-v3-')));
  assert.deepEqual(snapshot.state.sources,legacy.sources);
  assert.deepEqual(snapshot.state.defaultCandidates,legacy.defaultCandidates);
  assert(snapshot.state.items.every(t=>t.kind==='theme'));
  const submit=state=>put({state,libraryId:before.libraryId,opId:randomUUID(),baseVersion:snapshot.version},'styles');
  const next=structuredClone(snapshot.state);
  const rule={root:{fontSize:30},first:{fontItalic:false},deeper:{shape:'ellipse'}};
  next.items.push({kind:'levels',id:'l',name:'层级',levelStyles:rule});
  next.items[0].levelStyles=rule;
  assert.equal((await submit({...next,defaultId:'l'})).status,422);
  assert.equal((await submit({...next,schemaVersion:3})).status,422);
  assert.equal((await submit(legacy)).status,422);
  const bad=structuredClone(next);bad.items[2].levelStyles.first.note='private';
  assert.equal((await submit(bad)).status,422);
  assert.equal((await submit(next)).status,200);
  assert.equal(await text(file),original);
  assert.deepEqual((await (await launch()).get('styles')).state,next);
  assert.deepEqual(await get(),before);
});

test('interrupted section publication isolates the fault and preserves the original',async t=>{
  const {get,put,meta,launch}=await setup(t,1);
  const base=await get('sections'),docs=await get(),style=await get('styles');
  const send=(version,action)=>put({libraryId:base.libraryId,opId:randomUUID(),baseVersion:version,action},'sections');
  const start=await (await send(base.version,{type:'create',id:'one',name:'A'})).json();
  const file=path.join(meta,(await fs.readdir(meta)).find(n=>/^sections-v1-.*\.json$/.test(n)));
  const original=await text(file);
  await intercept('link',async(fn,from,to)=>{
    if(to===file)throw Error('interrupted sections');
    return fn(from,to);
  },async()=>assert.equal((await send(start.version,{type:'remove',id:'one'})).status,500));
  const other=await launch();
  assert.deepEqual(await other.get(),docs);
  assert.deepEqual(await other.get('styles'),style);
  assert.equal(await text(file+'.previous'),original);
  assert.equal((await other.api('sections')).status,500);
  assert.equal((await other.put(change(docs,l=>node(l).title='still writable'))).status,200);
});

async function intercept(name,hook,run) {
  const original=fs[name];
  fs[name]=(...args)=>hook(original,...args);
  syncBuiltinESMExports();
  try { await run(); }
  finally { fs[name]=original;syncBuiltinESMExports(); }
}

// Only the timing of file publication is controlled. The actual server,
// exclusive file locks, validation, fsync, receipts and disk files are used.
function latch() {
  let release;
  const ready=new Promise(resolve=>{release=resolve;});
  return {ready,release};
}
const pause=ms=>new Promise(ok=>setTimeout(ok,ms));
const theme=id=>({kind:'theme',id,name:id,layout:'left',appearance:{nodeShape:id==='A'?'ellipse':'diamond'}});
async function saveDefault(f,id) {
  const {state,libraryId,version}=await f.get('styles');
  if (!state.items.some(t=>t.id===id))state.items.push(theme(id));
  state.defaultId=id;state.defaultResolved=true;
  const data={libraryId,state,baseVersion:version,opId:randomUUID()};
  assert.equal((await f.put(data,'styles')).status,200);
  return f.get('styles');
}
async function whilePublishing(f,operation,run,{interrupt=false}={}) {
  const entered=latch(),resume=latch(),lock=path.join(f.meta,'writing.lock');
  await intercept('link',async(original,from,to)=>{
    if(to===f.file(0)){
      entered.release();
      await resume.ready;
      if(interrupt)throw Error('simulated interruption');
    }
    return original(from,to);
  },async()=>{
    const write=f.put(operation);
    try{
      await Promise.race([entered.ready,write.then(()=>{throw Error('writer missed barrier');})]);
      const token=await text(lock);
      await run(resume.release,write);
      if(interrupt)assert.equal(await text(lock),token);
    }finally{resume.release();await write;}
  });
}
test('two style GETs during a real document lock return the latest default B after publication',async t=>{
  const f=await setup(t,2),other=await f.launch();
  const a=await saveDefault(f,'A'),b=await saveDefault(f,'B');
  assert.notEqual(a.version,b.version);
  const op=change(await f.get(),lib=>node(lib).title='concurrent-autosave');
  await whilePublishing(f,op,async(release,write)=>{
    let completed=0;
    const reads=[f.api('styles'),f.api('styles'),other.api('styles'),f.api('sections')].map(p=>
      p.then(r=>{completed++;return r;}));
    await pause(125);
    const early=completed;
    release();
    assert.equal((await write).status,200);
    const results=await Promise.all(reads);
    assert.deepEqual(results.map(r=>r.status),[200,200,200,200]);
    assert.equal(early,0,'no sidecar read may speculate across an active document write');
    for(const r of results.slice(0,3))assert.deepEqual(await r.json(),b);
  });
  assert.equal(node((await f.get()).library).title,'concurrent-autosave');
});

test('interrupted publication, orphaned lock and an unavailable style record never return a cached default',async t=>{
  const f=await setup(t,1);
  await saveDefault(f,'B');
  const base=await f.get(),op=change(base,lib=>node(lib).title='interrupted');
  await whilePublishing(f,op,async(release,write)=>{
    const reading=f.api('styles');
    await pause(60);release();
    assert.equal((await write).status,500);
    assert.equal((await reading).status,500);
  },{interrupt:true});
  const lock=path.join(f.meta,'writing.lock');
  const bytes=await text(lock);
  assert.equal((await f.api('styles')).status,500);
  assert.equal((await f.api('sections')).status,500);
  assert.equal((await f.api('receipt/'+op.opId)).status,500);
  await assert.rejects(f.launch());
  assert.equal(await text(lock),bytes);
  assert.deepEqual(await read(path.join(f.meta,'before-save.zhijian.json')),base.library);
});

test('first v2 style save during autosave snapshots the new stable RC4 state and retains original styles',async t=>{
  const f=await setup(t,2);
  const before=await f.get(),legacy=await read(path.join(root,'tests','d-style-state.example.json'));
  const oldName='styles-v2-'+createHash('sha256').update(before.libraryId).digest('hex')+'.json';
  const prior=JSON.stringify({state:legacy,libraryId:before.libraryId,version:'legacy',receipts:[]});
  await fs.writeFile(path.join(f.meta,oldName),prior);
  const styles=await f.get('styles'),op=change(before,l=>node(l).title='first saved');
  const next={libraryId:before.libraryId,opId:randomUUID(),baseVersion:styles.version,
    state:{...styles.state,defaultId:styles.state.items[1].id,defaultResolved:true,defaultCandidates:[]}};
  await whilePublishing(f,op,async(release,write)=>{
    const promote=f.put(next,'styles');
    await pause(80);release();assert.equal((await write).status,200);
    assert.equal((await promote).status,200);
  });
  assert.equal((await (await f.put(next,'styles')).json()).status,'duplicate');
  const archives=path.join(f.meta,'compat-rc4');
  const list=(await fs.readdir(archives)).filter(x=>x.startsWith('styles-'));
  assert.equal(list.length,1);
  const image=path.join(archives,list[0],'maps');
  assert.equal(await text(path.join(image,'_meta',oldName)),prior);
  assert.equal(await text(path.join(f.meta,oldName)),prior);
  assert.equal(await text(path.join(image,path.basename(f.file(0)))),await text(f.file(0)));
  assert.equal((await f.get('styles')).state.defaultId,next.state.defaultId);
  assert.equal((await f.get('receipt/'+op.opId)).status,'applied');
});

test('bounded admission rejects an extended write without publishing a late style change',async t=>{
  const f=await setup(t,1);
  const b=await saveDefault(f,'B'),before=await f.get();
  const attempt={libraryId:b.libraryId,opId:randomUUID(),baseVersion:b.version,
    state:{...b.state,defaultId:null}};
  await whilePublishing(f,change(before,l=>node(l).title='slow writer'),async(release,write)=>{
    const [get,put]=await Promise.all([f.api('styles'),f.put(attempt,'styles')]);
    for(const response of [get,put]){
      assert.equal(response.status,503);
      assert.equal((await response.json()).error,'document_busy');
    }
    await fs.access(path.join(f.meta,'writing.lock'));
    release();
    assert.equal((await write).status,200);
  });
  assert.deepEqual(await f.get('styles'),b);
  assert.equal(node((await f.get()).library).title,'slow writer');
});

test('the first compatibility snapshot finishes before a concurrent document can change its inputs',async t=>{
  const f=await setup(t,1);
  const before=await f.get(),catalog=await f.get('styles');
  const entered=latch(),resume=latch();
  const first={libraryId:before.libraryId,opId:'first',baseVersion:catalog.version,
    state:{...catalog.state,items:[theme('A')],defaultId:'A'}};
  await intercept('rename',async(original,from,to)=>{
    if(path.basename(path.dirname(to))==='compat-rc4' && path.basename(to).startsWith('styles-')){
      entered.release();await resume.ready;
    }
    return original(from,to);
  },async()=>{
    const promote=f.put(first,'styles');
    try{
      await Promise.race([entered.ready,promote.then(()=>{throw Error('missed snapshot');})]);
      const op=change(before,l=>node(l).title='after snapshot');
      const pending=f.put(op);
      await pause(100);
      assert.equal((await read(f.file(0))).nodes['organize-1'].title,node(before.library).title);
      resume.release();
      assert.equal((await pending).status,200);
      assert.equal((await promote).status,200);
    }finally{resume.release();await promote;}
  });
  const parent=path.join(f.meta,'compat-rc4');
  const entries=await fs.readdir(parent);
  assert.equal(entries.length,1);
  const snapshot=path.join(parent,entries[0]);
  assert.equal((await read(path.join(snapshot,'manifest.json'))).diskVersion,before.diskVersion);
  assert.equal((await read(path.join(snapshot,'maps',path.basename(f.file(0))))).nodes['organize-1'].title,
    node(before.library).title);
  assert.equal(node((await f.get()).library).title,'after snapshot');
});

test('a slow catalog file cannot hold a document write hostage',async t=>{
  const f=await setup(t,1);
  const b=await saveDefault(f,'B'),before=await f.get();
  const entered=latch(),resume=latch();
  await intercept('readFile',async(original,file,...options)=>{
    if(typeof file==='string'&&path.dirname(file)===f.meta&&path.basename(file).startsWith('styles-v3-')){
      entered.release();await resume.ready;
    }
    return original(file,...options);
  },async()=>{
    const reading=f.api('styles');
    try{
      await Promise.race([entered.ready,reading.then(()=>{throw Error('missed catalog');})]);
      const saved=await f.put(change(before,l=>node(l).title='independent'));
      assert.equal(saved.status,200);
      assert.equal(node((await f.get()).library).title,'independent');
    }finally{
      resume.release();
      assert.deepEqual(await (await reading).json(),b);
    }
  });
});

test('writer stops on late external update and leaves last full backup + lock',async t=>{
  const {meta,get,put,api,file,store}=await setup(t,2);
  const base=await get(),a=change(base,l=>node(l).title='ours');
  let hit=false;
  await intercept('rename',async(original,from,to)=>{
    if(from===file(0)){
      hit=true;
      const external=await read(from);external.nodes['organize-1'].title='external-final';
      await fs.writeFile(from,JSON.stringify(external));
    }
    return original(from,to);
  },async()=>assert.equal((await put(a)).status,500));
  assert(hit);
  assert.equal((await read(file(0))).nodes['organize-1'].title,'external-final');
  await fs.access(path.join(meta,'writing.lock'));
  assert.deepEqual(await read(path.join(meta,'before-save.zhijian.json')),base.library);
  assert.equal((await put(a)).status,500);
  assert.equal((await api('receipt/'+a.opId)).status,500);
  await assert.rejects(store.init(),/incomplete/);
});

test('read racing publication sees no half-library, even from another server',async t=>{
  const {get,put,file,launch}=await setup(t,2);
  const other=await launch();
  const base=await get();
  const a=change(base,l=>{node(l).title='left';node(l,1).title='right';},
    {putIds:base.library.maps.map(m=>m.id)});
  let readDuring;
  await intercept('link',async(original,from,to)=>{
    if(to===file(1))readDuring=(await other.api()).status;
    return original(from,to);
  },async()=>assert.equal((await put(a)).status,200));
  assert.equal(readDuring,500);
  const after=await other.get();
  assert.deepEqual(after.library.maps.map(m=>m.nodes['organize-1'].title),['left','right']);
});

test('unsupported publication leaves the original in place and no abandoned lock',async t=>{
  const {get,put,file,meta}=await setup(t,1);
  const base=await get(),raw=await text(file(0));
  await intercept('link',async()=>{throw Object.assign(Error('unsupported'),{code:'ENOTSUP'});},
    async()=>assert.equal((await put(change(base,l=>node(l).title='need publication'))).status,500));
  assert.equal(await text(file(0)),raw);
  assert.deepEqual(await get(),base);
  await assert.rejects(fs.access(path.join(meta,'writing.lock')),{code:'ENOENT'});
});

test('preserve oversized archived notes, reject new oversized text or future schemas',async t=>{
  const {file,get,put}=await setup(t,2);
  const old=await read(file(0));
  old.nodes['organize-1'].note='N'.repeat(100001);
  await fs.writeFile(file(0),JSON.stringify(old));
  const base=await get();
  const req=change(base,l=>node(l).title='edited');
  assert.equal((await put(req)).status,200);
  assert.equal((await read(file(0))).nodes['organize-1'].note,old.nodes['organize-1'].note);
  const next=await get();
  assert.equal((await put(change(next,l=>node(l).note+='!'))).status,422);
  const future=change(next);
  future.libraryText=JSON.stringify({...JSON.parse(future.libraryText),minEditor:'9.9.9'});
  assert.equal((await put(future)).status,422);
  assert.deepEqual(await get(),next);
});

test('interrupted receipt cannot be acknowledged or automatically retried',async t=>{
  const {get,put,api,meta}=await setup(t,1);
  const base=await get();
  const req=change(base,l=>node(l).title='written but unconfirmed');
  await intercept('link',async(original,from,to)=>{
    if(path.basename(to).startsWith('documents-v2-'))throw Error('simulated full disk');
    return original(from,to);
  },async()=>assert.equal((await put(req)).status,500));
  await fs.access(path.join(meta,'writing.lock'));
  assert.equal((await api('receipt/'+req.opId)).status,500);
  assert.equal((await api('styles')).status,500);
  assert.equal((await put(req)).status,500);
  assert.deepEqual(await read(path.join(meta,'before-save.zhijian.json')),base.library);
});

test('replace requires the full declared scope, with a rollback copy of every original',async t=>{
  const {get,put,meta}=await setup(t,2);
  const base=await get();
  const restore=change(base,lib=>{
    lib.maps.pop();
    lib.docs=[{id:'doc',title:'restored',note:'safe'}];
    node(lib).title='restored';
  },{mode:'replace',shared:['mapOrder','docs','templates','snapshots']});
  assert.equal((await put(restore)).status,422);
  assert.deepEqual(await get(),base);
  const confirmed={...restore,opId:randomUUID(),deleteIds:[base.library.maps[1].id]};
  assert.equal((await put(confirmed)).status,200);
  assert.equal((await get()).mapCount,1);
  assert.equal((await get()).library.docs[0].title,'restored');
  assert.deepEqual(await read(path.join(meta,'before-save.zhijian.json')),base.library);
});

test('unreleased host cannot query or install a release',async t=>{
  if (valid(pkg.version)) return t.skip('only applicable to unreleased builds');
  const temp=testTemp;
  await fs.mkdir(temp,{recursive:true});
  const dataDir=await fs.mkdtemp(path.join(temp,'protected-'));
  let calls=0;
  const feed={async release(){calls++;throw Error('unexpected release query');}};
  const app=await start({port:0,dataDir,updates:{storage:path.join(dataDir,'updates'),feed}});
  t.after(async()=>{
    await app.close();
    assert.equal(path.dirname(dataDir),temp);
    await fs.rm(dataDir,{recursive:true,force:true});
  });
  const html=await (await fetch(app.origin+'/')).text();
  const token=html.match(/"key":"([a-f0-9]{32})"/)?.[1];
  assert.ok(token);
  const action=async name=>(await fetch(app.origin+'/api/qisi/update/'+name,{
    method:'POST',headers:{origin:app.origin,'x-qisi-client':pkg.version,'x-qisi-update-key':token,
      'x-qisi-target':'50.0.0','x-qisi-manual':'1'}})).json();
  assert.equal((await action('check')).status,'protected');
  assert.equal((await action('install')).error,'stale');
  assert.equal(calls,0);
  await assert.rejects(fs.access(path.join(dataDir,'updates','active.json')),{code:'ENOENT'});
});

test('neutral HTML, separate host update contract, candidate protected',async()=>{
  assert.equal(build.render(),await text(path.join(root,'qisi.html')));
  assert.equal(valid('1.5.0-rc.1'),false);
  assert.ok((await text(path.join(root,'windows/Program.cs'))).includes('AssemblyInformationalVersion("'+pkg.version+'")'));
  assert.notEqual(assetName,'Qisi-update-tray.json');
  assert.notEqual(assetName,'Qisi-update-host-v2.json');
  const pkgScript=await text(path.join(root,'tools/package-windows.ps1'));
  for(const file of [...files,...hostFiles]) {
    await fs.access(path.join(root,file));
    assert.ok(pkgScript.includes("'"+file+"'"),file);
  }
});
