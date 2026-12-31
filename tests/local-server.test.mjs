import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, readdir, cp, symlink, mkdir, stat, utimes } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import promises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { randomUUID, createHash } from 'node:crypto';
import { start } from '../local/server.mjs';
import { Library } from '../local/library.mjs';
import { validateArchive } from '../local/scope.mjs';
import model from '../local/model.cjs';

async function setup(t) {
  const root = await mkdtemp(path.join(os.tmpdir(),'qisi-test-'));
  const dataDir = path.join(root,'用户 A');
  const servers = [];
  t.after(async () => {
    for (const server of servers) await server.close();
    await rm(root,{recursive:true,force:true});
  });
  async function launch(dir) {
    const server = await start({port:0,dataDir:dir});
    servers.push(server);
    return server;
  }
  const {origin} = await launch(dataDir);
  const url = origin + '/api/qisi/library';
  const get = async () => (await fetch(url)).json();
  const client=(await (await fetch(origin+'/api/qisi/health')).json()).version;
  const put = (library,base,from=origin) => fetch(url,{
    method:'PUT',headers:{origin:from,'x-qisi-client':client,'x-qisi-protocol':'2','x-qisi-library':library.libraryId,
      ...(base ? {'x-qisi-base-version':base} : {})},
    body:JSON.stringify({libraryId:library.libraryId,opId:randomUUID(),baseVersion:base,
      libraryText:JSON.stringify(library),putIds:library.maps.map(m=>m.id),deleteIds:[],shared:[]})
  });
  return {root,dataDir,launch,origin,get,put,url,maps:path.join(dataDir,'maps')};
}

test('only same-origin versioned writes; no path or raw file routes',async t=>{
  const {origin,url,get,put,dataDir} = await setup(t);
  const first = await get();
  assert.equal(JSON.stringify(first).includes(dataDir),false);
  assert.equal((await put(first.library)).status,428);
  assert.equal((await put(first.library,first.diskVersion,'https://example.invalid')).status,403);
  assert.equal((await put(first.library,'outdated')).status,409);
  assert.equal((await fetch(origin+'/maps/_meta/library-meta.json')).status,404);
  assert.equal((await fetch(origin+'/api/qisi/library-beacon',{method:'POST'})).status,404);
  const code = await new Promise((resolve,reject)=>{
    http.get(url,{headers:{Host:'example.invalid'}},res=>{res.resume();resolve(res.statusCode)}).on('error',reject);
  });
  assert.equal(code,403);
  assert.equal((await get()).diskVersion,first.diskVersion);
});

test('two writes from one base have only one winner and keep the pre-save backup',async t=>{
  const {get,put,maps}=await setup(t);
  const {library,diskVersion}=await get();
  const edit=note=>{
    const next=structuredClone(library);
    const map=next.maps[0];map.nodes[map.rootId].note=note;
    return put(next,diskVersion);
  };
  const responses=await Promise.all([edit('first'),edit('second')]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
  const backup=JSON.parse(await readFile(path.join(maps,'_meta','before-save.zhijian.json'),'utf8'));
  assert.deepEqual(backup,library);
  const winner=await responses.find(r=>r.ok).json();
  assert.equal((await get()).diskVersion,winner.diskVersion);
});

test('copying a library preserves IDs, notes and revision; a fresh directory is independent',async t=>{
  const {root,launch,dataDir,get,put,origin}=await setup(t);
  const {library,diskVersion}=await get();
  const map=library.maps[0];
  const text='if(text.length>4000000) const drafts=new Map();let sourceTimer=null; </script><script>alert(1)</script>';
  map.nodes[map.rootId].note=text;
  map.nodes[map.rootId].textRuns=[{start:0,end:1,style:{fontWeight:600,textColor:'#468157'}}];
  map.nodes[map.rootId].fontFamily='yahei';
  map.appearance.layoutMode='timeline-v';
  library.minEditor='0.16.0';
  assert.equal((await put(library,diskVersion)).status,200);
  const html=await (await fetch(origin+'/qisi')).text();
  assert(!html.includes('<script>alert(1)</script>'));
  const state=JSON.parse(html.match(/<script id="qisi-disk-state" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(JSON.parse(state.libraryText).maps[0].nodes[map.rootId].note,text);
  assert.deepEqual(JSON.parse(state.libraryText).maps[0],map);
  const target=path.join(root,'new machine');
  await cp(dataDir,target,{recursive:true});
  const moved=await launch(target),fresh=await launch(path.join(root,'fresh'));
  const load=async server=>(await fetch(server.origin+'/api/qisi/library')).json();
  assert.deepEqual(await load(moved),await get());
  assert.deepEqual((await load(moved)).library.maps[0],map);
  assert.notEqual((await load(fresh)).library.libraryId,library.libraryId);
});

test('malformed files and duplicate IDs prevent replacement',async t=>{
  const {get,put,maps,url}=await setup(t);
  const first=await get(),name=(await readdir(maps)).find(n=>n.endsWith('.qisi.json'));
  const file=path.join(maps,name),raw=await readFile(file,'utf8');
  for (const content of ['{',raw]) {
    await writeFile(path.join(maps,'another.qisi.json'),content);
    assert.equal((await fetch(url)).status,500);
    assert.equal((await put(first.library,first.diskVersion)).status,500);
    assert.equal(await readFile(file,'utf8'),raw);
  }
});

test('reject link to an unrelated directory before touching it',async t=>{
  const {launch,root}=await setup(t);
  const empty=path.join(root,'unrelated'),dir=path.join(root,'linked');
  await mkdir(empty);await mkdir(dir);
  await symlink(empty,path.join(dir,'maps'),process.platform==='win32'?'junction':'dir');
  await assert.rejects(launch(dir));
  assert.deepEqual(await readdir(empty),[]);
});

test('failed metadata publish keeps the pre-save file intact through retries',async t=>{
  const {get,put,maps}=await setup(t);
  const base=await get(), update=structuredClone(base.library);
  const map=update.maps[0];
  map.nodes[map.rootId].note='changed before failure';
  const link=promises.link;
  const meta=path.join(maps,'_meta','library-meta.json');
  promises.link=async (from,to)=>{
    if (to === meta) throw Error('simulated disk failure');
    return link(from,to);
  };
  syncBuiltinESMExports();
  try {
    assert.equal((await put(update,base.diskVersion)).status,500);
  } finally {
    promises.link=link;
    syncBuiltinESMExports();
  }
  const before=path.join(maps,'_meta','before-save.zhijian.json');
  const backup=await readFile(before,'utf8');
  assert.deepEqual(JSON.parse(backup),base.library);
  assert.equal((await put(update,base.diskVersion)).status,500);
  assert.equal(await readFile(before,'utf8'),backup);
});

test('exact disk snapshots reuse validation but detect same-time edits and new maps',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'qisi-read-cache-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const maps=path.join(root,'maps'),map=model.Core.newMap('cache sample');
  const seed=model.Core.validateLibrary({format:'zhijian',version:1,libraryId:'cache-test',
    activeId:map.id,maps:[map],revision:'initial',writer:'fixture',updatedAt:'2026-01-01T00:00:00.000Z'});
  let validations=0;
  const store=new Library(maps,{validate:(...args)=>{validations++;return validateArchive(...args);}});
  await store.init(seed);
  const initializedValidations=validations;
  const reported=await store.version(),first=await store.read();
  const legacyVersion=async current=>createHash('sha256').update(JSON.stringify([
    JSON.parse(await readFile(path.join(maps,'_meta','library-meta.json'),'utf8')),
    [...current.files.values()]
  ])).digest('hex');
  assert.equal(first.diskVersion,await legacyVersion(first),'opening an unmodified prior release must preserve its revision');
  assert.deepEqual(reported,{libraryId:seed.libraryId,diskVersion:first.diskVersion,mapCount:1,activeId:map.id});
  assert.equal(validations,initializedValidations,'a version-only read should reuse the exact validated snapshot');
  const firstValidations=validations;
  assert.equal(firstValidations,initializedValidations,'unchanged bytes should reuse a validated snapshot');
  assert.equal((await store.read()).diskVersion,first.diskVersion);
  assert.equal(validations,firstValidations,'unchanged bytes should reuse a validated snapshot');
  const name=first.files.get(map.id).name,file=path.join(maps,name);
  const callerRead=await store.read();
  callerRead.library.maps[0].nodes[map.rootId].title='caller mutation';
  callerRead.files.get(map.id).map.nodes[map.rootId].title='caller mutation';
  assert.equal((await store.read()).library.maps[0].nodes[map.rootId].title,
    first.library.maps[0].nodes[map.rootId].title,
    'public read results must not mutate the private snapshot');

  const before=await stat(file);
  const raw=await readFile(file,'utf8'),row=JSON.parse(raw),oldTitle=row.nodes[row.rootId].title;
  const sameLength=Array.from(oldTitle,ch=>String.fromCodePoint(ch.codePointAt(0)+1)).join('');
  row.nodes[row.rootId].title=sameLength;
  const changed=JSON.stringify(row,null,2)+'\n';
  assert.notEqual(sameLength,oldTitle);
  assert.equal(Buffer.byteLength(changed),Buffer.byteLength(raw),'fixture changes content without changing size');
  await writeFile(file,changed);
  await utimes(file,before.atime,before.mtime);
  const editedVersion=await store.version();
  assert.notEqual(editedVersion.diskVersion,first.diskVersion);
  const edited=await store.read();
  assert.equal(edited.diskVersion,await legacyVersion(edited));
  assert.equal(edited.diskVersion,editedVersion.diskVersion);
  assert.equal(edited.library.maps[0].nodes[map.rootId].title,sameLength);
  assert(validations>firstValidations,'changed bytes must be parsed and validated');

  const extra=model.Core.newMap('external addition');
  await writeFile(path.join(maps,'map-'+extra.id+'.qisi.json'),
    JSON.stringify(model.Core.fileMap(extra),null,2)+'\n',{flag:'wx'});
  const addedVersion=await store.version();
  const added=await store.read();
  assert.equal(added.library.maps.length,2);
  assert(added.library.maps.some(item=>item.id===extra.id));
  assert.equal(added.diskVersion,addedVersion.diskVersion);
  assert.equal(addedVersion.mapCount,2);
  assert.equal(addedVersion.activeId,added.library.activeId);
  assert.notEqual(added.diskVersion,edited.diskVersion);
});

test('scoped commits validate their input and published archive without revalidating the exact read',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'qisi-project-validation-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const map=model.Core.newMap('project validation');
  const seed=model.Core.validateLibrary({format:'zhijian',version:1,libraryId:'project-validation',
    activeId:map.id,maps:[map],revision:'initial',writer:'fixture',updatedAt:'2026-01-01T00:00:00.000Z'});
  const store=new Library(path.join(root,'maps'));
  await store.init(seed);
  const current=await store.read(),next=structuredClone(current.library);
  next.maps[0].nodes[next.maps[0].rootId].title='verified publication';
  next.revision='edited';
  let calls=0;
  const validate=model.Core.validateLibrary;
  model.Core.validateLibrary=function(...args){calls++;return validate.apply(this,args);};
  try {
    const result=await store.commit('documents',{libraryId:seed.libraryId,opId:'validation-op',
      baseVersion:current.diskVersion,mode:'edit',putIds:[map.id],deleteIds:[],shared:[],
      libraryText:model.Core.serializeLibrary(next)});
    assert.equal(result.status,'applied');
    assert.equal(calls,3,'partial input, projected archive, and final disk read each retain validation');
  } finally { model.Core.validateLibrary=validate; }
});
