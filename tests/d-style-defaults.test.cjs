'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {webcrypto,randomUUID,createHash}=require('node:crypto');
const Core=require('../v2/style-defaults-core.js'),V=require('../src/visual-core.js');
const visual=Core.create(V.normalizeAppearance);
const file=name=>fs.readFileSync(path.join(__dirname,'..','v2',name+'.js'),'utf8');
const source=file('style-templates').replace('const createAppearance=ZAppearance.create;',
 'globalThis.testApi={store,enqueue,refresh,stop(){unsubscribe?.();clearTimeout(retry);},async idle(){for(;;){const q=queue;await q;if(q===queue)return;}}};const createAppearance=ZAppearance.create;');
const digest=text=>createHash('sha256').update(text).digest('hex');
const copy=value=>JSON.parse(JSON.stringify(value));
const key='zhijian:v1:demo:style-templates-',v1=key+'v1',v2=key+'v2';
const item=(id,name,layout,color)=>({id,name,layout,appearance:{background:color}});
test('the handoff example matches the exact shared state and resolves without changing either template',async()=>{
 const example=visual.checked(require('./d-style-state.example.json'));
 let state=Core.empty();
 for(const layout of ['left','right']){
  const row={id:'old-1',name:'Template 1',layout,appearance:{nodeShape:layout==='left'?'ellipse':'diamond'}};
  const old=visual.legacy(null,JSON.stringify({items:[row],defaultId:'old-1'}));
  state=Core.migrate(state,await Core.source('source-'+layout,old,digest));
 }
 assert.deepEqual(state,example);
 const keep=Core.change(state,{type:'resolve',id:'old-1',expectedDefault:'old-1'});
 assert.deepEqual(keep,{...example,defaultResolved:true,defaultCandidates:[]});
});
function fixture(side){
 const color=side==='desktop'?'#cceedd':'#ffddcc',layout=side==='desktop'?'right':'left';
 const items=Array.from({length:30},(_,i)=>item('old-'+i,'模板 '+(i+1),layout,color));
 items[29].id=items[28].id;
 const old=item('deleted','已删除','both','#ffffff');
 return new Map([[v1,JSON.stringify({items:[old],defaultId:old.id})],[v2,JSON.stringify({items,defaultId:'old-0'})]]);
}
function shared(){
 const listeners=new Set(),operations=new Set();
 const box={
  libraryId:'demo',version:0,state:Core.empty(),conflicts:0,decisions:0,commits:0,
  read(){return copy({libraryId:box.libraryId,version:box.version,state:box.state});},
  subscribe(fn){listeners.add(fn);return ()=>listeners.delete(fn);},
  signal(){for(const fn of listeners)fn({version:box.version});},
  commit(request){
   const {libraryId,opId,baseVersion,state}=request;
   assert.equal(libraryId,'demo');assert.ok(opId);box.commits++;
   if(operations.has(opId))return {status:'duplicate',version:box.version};
   if(baseVersion!==box.version){box.conflicts++;return {status:'conflict',version:box.version};}
   if(!box.state.defaultResolved&&state.defaultResolved)box.decisions++;
   operations.add(opId);box.state=copy(state);box.version++;
   box.signal();return {status:'applied',libraryId,version:box.version};
  }
 };
 return box;
}
function raceNextTwoReads(box){
 const read=box.read;
 let release;
 const gate=new Promise(resolve=>{release=resolve;});
 let reads=0;
 box.read=async()=>{
  const snap=read();
  if(++reads===2){box.read=read;release();}
  await gate;
  return snap;
 };
}
// Each instance gets its own window, original map constructor and isolated browser storage.
function client(t,data,api,libraryId='demo'){
 const newMap=()=>({layout:'both',nodes:{root:{shape:'square'}}});
 const sandbox={
  crypto:webcrypto,TextEncoder,setTimeout,clearTimeout,addEventListener(){},__qisiHostV2:{styles:api},
  localStorage:{getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v))},
  document:{getElementById:id=>id==='seed'?{textContent:JSON.stringify({libraryId})}:null},
  ZCore:{uid:id=>id+'-'+randomUUID(),newMap},ZVisual:V,ZAppearance:{},ZCanvasInteractions:{},ZVisualChoices:{},ZPreviewCore:{}
 };
 sandbox.window=sandbox;vm.createContext(sandbox);
 vm.runInContext(file('style-defaults-core'),sandbox);vm.runInContext(source,sandbox);
 assert.equal(sandbox.ZCore.newMap,newMap);
 const control=sandbox.testApi;
 t.after(control.stop);
 return {...control,defaults:sandbox.QisiStyleDefaults.forNewMap};
}
for(const order of ['desktop','browser','simultaneous']){
 test(order+' first: 30 + 30, protect both original pairs, resolve once and reopen',async t=>{
  const box=shared(),a=fixture('desktop'),b=fixture('browser');
  const originals=[a.get(v1),a.get(v2),b.get(v1),b.get(v2)];
  const first=client(t,a,box),second=client(t,b,box);
  if(order==='simultaneous'){
   raceNextTwoReads(box);
   await Promise.all([first.refresh(),second.refresh()]);
   assert.equal(box.conflicts,1);
  }else{
   const [early,late]=order==='desktop'?[first,second]:[second,first];
   assert.equal((await early.defaults()).layout,order==='desktop'?'right':'left');
   assert.equal(box.state.items.length,30);assert.equal(box.state.defaultCandidates.length,0);
   assert.equal(b.get(v2),originals[3]);assert.equal(a.get(v2),originals[1]);
   await late.refresh();
  }
  await Promise.all([first.idle(),second.idle()]);
  assert.equal(first.store().items.length,60);assert.equal(second.store().items.length,60);
  const {items,defaultCandidates,sources}=box.state;
  assert.equal(items.length,60);assert.equal(new Set(items.map(t=>t.id)).size,60);
  assert.equal(new Set(items.map(t=>t.name)).size,60);
  assert.equal(items.filter(t=>t.layout==='left').length,30);
  assert.ok(items.every(t=>t.id!=='deleted'&&t.name.length<=40));
  assert.equal(Object.keys(sources).length,2);
  for(const record of Object.values(sources)){
   assert.match(record.fingerprint,/^[a-f0-9]{64}$/);assert.equal(record.entries.length,30);
  }
  assert.equal(defaultCandidates.length,2);
  const target=defaultCandidates[1],expectedDefault=defaultCandidates[0];
  assert.equal(await second.enqueue({type:'resolve',id:target,expectedDefault}),true);
  assert.equal(await first.enqueue({type:'resolve',id:expectedDefault,expectedDefault}),false);
  assert.deepEqual(box.state.defaultCandidates,[]);assert.equal(box.state.defaultId,target);
  assert.equal(box.state.defaultResolved,true);assert.equal(box.decisions,1);
  const version=box.version;first.stop();second.stop();
  for(const data of [a,b]){
   const next=client(t,data,box),preset=await next.defaults();
   assert.equal(next.store().items.length,60);assert.equal(next.store().defaultCandidates.length,0);
   assert.equal(preset.layout,items.find(t=>t.id===target).layout);
   preset.appearance.background='#000000';assert.notEqual(next.store().items.find(t=>t.id===target).appearance.background,'#000000');
   assert.deepEqual(Object.keys(preset),['layout','appearance']);
  }
  assert.deepEqual([a.get(v1),a.get(v2),b.get(v1),b.get(v2)],originals);
  assert.equal(box.version,version);assert.equal(box.decisions,1);
 });
}
test('same legacy records across sources are idempotent, different named copies survive, deleted items stay deleted',async()=>{
 const one=item('old','同名','right','#ff0000'),two={...one,id:'copy'};
 const raw={items:[one,two],defaultId:one.id};
 const src=await Core.source('first',raw,digest);
 const a=Core.migrate(Core.empty(),src);
 assert.equal(Core.migrate(a,src),a);
 const b=Core.migrate(a,await Core.source('second',{...raw,defaultId:'copy'},digest));
 assert.equal(b.items.length,2);assert.equal(b.defaultId,'old');assert.deepEqual(b.defaultCandidates,[]);
 const removed=Core.change(b,{type:'remove',id:'old'});
 assert.equal(removed.defaultId,null);
 const late=Core.migrate(removed,await Core.source('late',raw,digest));
 assert.equal(late.items.length,1);assert.equal(late.defaultId,null);
 const more=Core.migrate(late,await Core.source('first',{...raw,items:[one,two,{...one,layout:'left'}]},digest));
 assert.equal(more.items.length,2);assert.ok(!more.items.some(t=>t.id==='old'));
 assert.equal(more.defaultId,null);assert.equal(more.defaultResolved,true);
});
test('v1 fallback, invalid rows, duplicate ids and matching legacy defaults',async t=>{
 const box=shared(),one=item('dup','A','left','#abcdef'),two=item('dup','B','both','#fedcba');
 const old=JSON.stringify({items:[null,one,two,{...one,id:'constructor'},item('bad','bad','both','not a color')],defaultId:'dup'});
 const data=new Map([[v1,old]]),c=client(t,data,box);
 assert.equal((await c.defaults()).layout,'left');
 assert.equal(box.state.items.length,3);assert.equal(new Set(box.state.items.map(t=>t.id)).size,3);
 assert.equal(data.get(v1),old);assert.equal(data.has(v2),false);
 const deleted=new Map([[v1,old],[v2,'{"items":[]}']]);
 const empty=shared();assert.equal(await client(t,deleted,empty).defaults(),null);assert.equal(empty.commits,0);
});
test('concurrent saves replay on the fresh version, clear/delete affect only the intended default',async t=>{
 const box=shared(),a=client(t,fixture('desktop'),box),b=client(t,fixture('browser'),box);
 await a.refresh();await b.refresh();
 await Promise.all([a.idle(),b.idle()]);
 const original=box.state.defaultId;
 const save=id=>({type:'save',id,style:{layout:'both',appearance:V.normalizeAppearance({nodeShape:'ellipse'})}});
 raceNextTwoReads(box);
 await Promise.all([a.enqueue(save('a')),b.enqueue(save('b'))]);
 assert.equal(box.state.items.length,62);
 assert.deepEqual(box.state.items.filter(t=>['a','b'].includes(t.id)).map(t=>t.name),['模板 31','模板 32']);
 assert.equal(box.state.defaultId,original);assert.equal(box.state.defaultCandidates.length,2);
 assert.ok(box.conflicts>=1);
 assert.equal(await a.enqueue({type:'choose',id:'a',expectedDefault:original}),true);
 assert.equal(await b.enqueue({type:'clear',id:original,expectedDefault:original}),false);
 assert.equal((await b.defaults()).appearance.nodeShape,'ellipse');
 assert.equal(await b.enqueue({type:'clear',id:'a',expectedDefault:'a'}),true);assert.equal(await a.defaults(),null);
 assert.equal(await a.enqueue({type:'choose',id:'b',expectedDefault:null}),true);
 await b.enqueue({type:'remove',id:'a'});assert.equal(box.state.defaultId,'b');
 await a.enqueue({type:'remove',id:'b'});assert.equal(await b.defaults(),null);
 assert.equal(box.state.items.length,60);assert.equal(box.state.defaultResolved,true);
});
test('offline cache is per library, rejected edits stay unconfirmed, resubscribe and read latest after a lost reply',async t=>{
 const data=fixture('desktop'),box=shared(),a=client(t,data,box);
 const expected=copy(await a.defaults());a.stop();
 const read=box.read,commit=box.commit;box.read=()=>{throw Error('offline');};
 const offline=client(t,data,box);
 await assert.rejects(offline.defaults(),{code:'STYLE_DEFAULT_UNCONFIRMED'});
 assert.deepEqual(copy(visual.forNewMap(offline.store())),expected);
 const other=client(t,data,box,'different');
 await assert.rejects(other.defaults(),{code:'STYLE_DEFAULT_UNCONFIRMED'});
 assert.equal(visual.forNewMap(other.store()),null);
 box.read=read;box.commit=()=>({status:'rejected'});
 assert.equal(await offline.enqueue({type:'clear',id:'old-0',expectedDefault:'old-0'}),false);
 assert.equal(offline.store().defaultId,'old-0');
 box.commit=req=>{commit(req);throw Error('lost acknowledgement');};
 assert.equal(await offline.enqueue({type:'clear',id:'old-0',expectedDefault:'old-0'}),false);
 await offline.idle();assert.equal(offline.store().defaultId,null);
 box.commit=req=>{commit(req);return {status:'duplicate',version:box.version};};
 assert.ok(await offline.enqueue({type:'choose',id:'old-1',expectedDefault:null}));
 assert.equal(offline.store().defaultId,'old-1');assert.equal(box.state.items.length,30);
 box.libraryId='another';const count=box.commits;
 assert.equal(await offline.enqueue({type:'clear',id:'old-1',expectedDefault:'old-1'}),false);
 assert.equal(box.commits,count);
});
test('notifications received in the middle of a read trigger one follow-up read',async t=>{
 const box=shared(),a=client(t,new Map(),box);
 let reads=0;
 const snapshot=box.read;
 box.read=()=>{
  const reply=snapshot();reads++;
  if(reads===1){
   box.state=Core.change(box.state,{type:'save',id:'later',style:{layout:'left',appearance:{}}});
   box.version++;box.signal();box.signal();
  }
  return reply;
 };
 await a.refresh();await a.idle();
 assert.equal(reads,2);assert.equal(a.store().items[0].id,'later');
});
test('a delayed host on reopen uses confirmed cache and never diverts changes to portable storage',async t=>{
 const data=fixture('desktop'),box=shared(),a=client(t,data,box);
 await a.refresh();await a.enqueue({type:'clear',id:'old-0',expectedDefault:'old-0'});a.stop();
 const late=client(t,data,undefined);
 await assert.rejects(late.defaults(),{code:'STYLE_DEFAULT_UNCONFIRMED'});
 assert.equal(late.store().defaultId,null);
 assert.equal(await late.enqueue({type:'save',id:'unconfirmed',style:{layout:'right',appearance:{}}}),false);
 assert.equal(data.has(key+'v3'),false);
});
test('a read-only browser store still imports its templates once without changing the legacy pair',async t=>{
 const data=fixture('browser'),box=shared(),original=[...data];
 data.set=()=>{throw Error('quota');};
 for(let i=0;i<2;i++){
  const a=client(t,data,box);
  assert.equal((await a.defaults())?.layout,'left');a.stop();
 }
 assert.equal(box.state.items.length,30);
 assert.equal(box.commits,1);assert.deepEqual([...data],original);
});
test('a stalled host never blocks blank map creation indefinitely', {timeout:5000},async t=>{
 const box=shared(),data=fixture('desktop'),a=client(t,data,box);
 const expected=copy(await a.defaults());
 let release;const value=box.read();box.read=()=>new Promise(resolve=>{release=resolve;});
 await assert.rejects(a.defaults(),{code:'STYLE_DEFAULT_UNCONFIRMED'});
 assert.deepEqual(copy(visual.forNewMap(a.store())),expected);
 release(value);await a.idle();
});
test('only normalized appearance and layout cross the style boundary',()=>{
 const row=item('safe','样式','right','#ffffff');
 row.nodes={secret:123};row.appearance.note='private';
 const old=visual.legacy(null,JSON.stringify({items:[row]}));
 assert.deepEqual(Object.keys(old.items[0]),['id','name','layout','appearance']);
 assert.equal(Object.hasOwn(old.items[0].appearance,'note'),false);
 assert.throws(()=>visual.checked({...Core.empty(),schemaVersion:3}));
 assert.throws(()=>visual.checked({...Core.empty(),defaultId:'missing'}));
});
test('RC4 projection keeps IDs, candidate choice and even deleted mappings without changing the old record',()=>{
 const old=copy(require('./d-style-state.example.json'));
 old.sources['source-left'].entries.push({id:'removed',fingerprint:'f'.repeat(64)});
 const before=JSON.stringify(old),next=visual.checked(old);
 assert.equal(next.schemaVersion,2);assert.equal(JSON.stringify(old),before);
 assert.deepEqual(next.items,old.items.map(t=>({...t,kind:'theme'})));
 for(const field of ['sources','defaultCandidates','defaultResolved','defaultId'])assert.deepEqual(next[field],old[field]);
 assert.deepEqual(visual.checked(next),next);
});
test('applying levels and themes is scoped, detached and preserves all manual and rich formatting',()=>{
 const node={title:'local',fontWeight:400,fontItalic:false,textRuns:[{start:0,end:1,style:{fontSize:18}}]};
 const map={layout:'right',appearance:{nodeShape:'pill'},nodes:{r:node},levelStyles:{deeper:{fontSize:14}}};
 const before=copy(map),levels={kind:'levels',levelStyles:{root:{fontSize:25},first:{fontUnderline:false}}};
 Core.apply(map,levels);
 assert.deepEqual(map,{...before,levelStyles:levels.levelStyles});
 levels.levelStyles.root.fontSize=32;assert.equal(map.levelStyles.root.fontSize,25);
 Core.apply(map,{kind:'theme',layout:'left',appearance:{nodeShape:'diamond'}});
 assert.equal(map.levelStyles,undefined);assert.equal(map.layout,'left');assert.deepEqual(map.nodes,before.nodes);
 assert.throws(()=>Core.snapshot({kind:'levels',levelStyles:{first:{note:'not a style'}}}));
});
test('standalone rules cannot be a default; setting the current style is atomic and cannot rewrite older copies',()=>{
 const levels={kind:'levels',levelStyles:{first:{fontSize:17}}};
 const s=Core.change(Core.empty(),{type:'save',id:'l',style:levels});
 assert.deepEqual(Object.keys(s.items[0]).sort(),['id','kind','levelStyles','name']);
 assert.equal(s.defaultId,null);
 assert.equal(Core.change(s,{type:'choose',id:'l',expectedDefault:null}),s);
 assert.throws(()=>visual.checked({...s,defaultId:'l'}));
 assert.equal(Core.change(s,{type:'saveDefault',id:'l2',style:levels,expectedDefault:null}),s);
 const style=Core.snapshot({layout:'right',appearance:{nodeShape:'pill'},levelStyles:levels.levelStyles,nodes:{private:{}}});
 const save={type:'saveDefault',id:'a',style,expectedDefault:null};
 const a=Core.change(s,save),prior=visual.forNewMap(a);
 assert.ok(Core.satisfied(a,save));assert.equal(a.defaultId,'a');
 assert.deepEqual(Object.keys(prior),['layout','appearance','levelStyles']);
 style.levelStyles.first.fontSize=24;
 const b=Core.change(a,{...save,id:'b',expectedDefault:'a'});
 assert.equal(visual.forNewMap(b).levelStyles.first.fontSize,24);
 assert.equal(Core.change(b,{...save,id:'c',expectedDefault:'a'}),b);
 const removed=Core.change(b,{type:'remove',id:'b'});
 assert.equal(visual.forNewMap(removed),null);assert.equal(prior.levelStyles.first.fontSize,17);
 prior.levelStyles.first.fontSize=32;assert.equal(visual.forNewMap(a).levelStyles.first.fontSize,17);
});
