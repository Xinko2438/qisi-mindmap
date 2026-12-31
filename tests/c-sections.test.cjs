const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createSections,mapsFor,findHits}=require('../src/workspace-ui.js');
function fixture(){
  let version=0;
  const state={schemaVersion:1,sections:[{id:'a',name:'Café'},{id:'b',name:'项目'}],membership:{m1:'a'}};
  const calls=[],notices=[];
  const service={
    read:async()=>({libraryId:'lib',version:'v'+version,state:structuredClone(state)}),
    commit:async q=>{
      calls.push(q);
      if(q.baseVersion!=='v'+version)return {status:'conflict',version:'v'+version};
      state.membership[q.action.mapId]=q.action.sectionId;
      version++;
      return {status:'applied',version:'v'+version,libraryId:'lib',opId:q.opId};
    }
  };
  let seq=0;
  const c=createSections({service,libraryId:'lib',uid:()=>String(++seq),mapExists:id=>id==='m1',
    stored:async()=>true,notify:msg=>notices.push(msg),changed:()=>{},timeout:100});
  return {c,calls,state,notices,service,advance:()=>version++};
}
const move={type:'assign',mapId:'m1',sectionId:'b'};
test('Find titles and collapsed notes across sections without changing manual order',()=>{
  const lib={maps:Array.from({length:7},(_,i)=>({id:'m'+i,rootId:'r',title:i?'Map '+i:'Needle',updatedAt:'2025-01-0'+(i+1),
    nodes:{r:{id:'r',title:'Root',note:'',collapsed:true,children:['k']},k:{id:'k',title:i?'needle':'item',children:[],note:'NEEDLE in note'}}}))};
  const original=structuredClone(lib);
  assert.equal(findHits(lib,'needle').length,8);
  assert.deepEqual(mapsFor(lib,'needle','updated').map(r=>r.map.id),['m6','m5','m4','m3','m2','m1','m0']);
  assert.deepEqual(mapsFor(lib).map(r=>r.map.id),lib.maps.map(m=>m.id));
  assert.deepEqual(lib,original);
});
test('Reject blank and NFC/case duplicate names, invalid targets and unknown maps locally',async()=>{
  const {c,calls}=fixture();await c.refresh();
  for(const action of [{type:'create',id:'s',name:' cafe\u0301 '},{type:'rename',id:'b',name:'  '},
    {type:'remove',id:'none'},{type:'create',id:'a',name:'abc'},{...move,sectionId:'bad'},{...move,mapId:'bad'}])
    assert.equal(await c.submit(action),false);
  assert.equal(calls.length,0);
});
test('Do not overwrite concurrent reassignment or changed removal scope',async()=>{
  for(const action of [move,{type:'remove',id:'a'},{type:'rename',id:'a',name:'个人'}]){
    const {c,advance,state,calls}=fixture();await c.refresh();
    if(action.type==='rename')state.sections[0].name='外部';else delete state.membership.m1;
    advance();
    assert.equal(await c.submit(action),false);
    assert.equal(calls.length,1);
    assert.deepEqual(c.state,state);
  }
});
test('Rebase unrelated change with new ID and preserve the old request',async()=>{
  const {c,advance,state,calls}=fixture();await c.refresh();
  state.sections.push({id:'peer',name:'其他'});advance();
  assert(await c.submit(move));
  assert.deepEqual(calls.map(q=>q.baseVersion),['v0','v1']);
  assert.notEqual(calls[0].opId,calls[1].opId);
  assert.equal(c.state.membership.m1,'b');assert.equal(c.state.sections.length,3);
});
test('Lost receipt retries exact op, duplicate does not publish a stale state',async()=>{
  const {c,calls,service,state}=fixture();await c.refresh();
  const commit=service.commit;
  service.commit=async q=>{
    if(!calls.length){await commit(q);throw Error('lost');}
    calls.push(q);
    return {status:'duplicate',version:'v1',libraryId:'lib',opId:q.opId};
  };
  assert(await c.submit(move));
  assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);
  state.membership.m1='a';assert.equal(c.state.membership.m1,'b');
});
test('Wrong library and malformed snapshots never replace verified state',async()=>{
  const {c,service}=fixture();await c.refresh();
  const before=structuredClone(c.state),read=service.read;
  for (const fields of [{libraryId:'other'},{version:''},{state:{...before,membership:{m1:'missing'}}}]) {
    service.read=async()=>({...await read(),...fields});
    await c.refresh();assert.deepEqual(c.state,before);assert.equal(c.online,false);
  }
});
test('Subscription during an in-flight read schedules another authoritative read',async()=>{
  const {c,service,advance,state}=fixture();
  const read=service.read;
  let release,started;
  const seen=new Promise(resolve=>started=resolve);
  service.read=async()=>{const prior=await read();service.read=read;started();await new Promise(resolve=>release=resolve);return prior;};
  const first=c.refresh();await seen;
  state.sections.pop();advance();
  const second=c.refresh();release();await Promise.all([first,second]);
  assert.equal(c.state.sections.length,1);
});
