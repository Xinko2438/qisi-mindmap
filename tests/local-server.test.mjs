import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, readdir, cp, symlink, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import promises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { start } from '../local/server.mjs';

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
  const put = (library,base,from=origin) => fetch(url,{
    method:'PUT',headers:{origin:from,...(base ? {'x-qisi-base-version':base} : {})},
    body:JSON.stringify(library)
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
  const rename=promises.rename;
  const meta=path.join(maps,'_meta','library-meta.json');
  promises.rename=async (from,to)=>{
    if (to === meta) throw Error('simulated disk failure');
    return rename(from,to);
  };
  syncBuiltinESMExports();
  try {
    assert.equal((await put(update,base.diskVersion)).status,500);
  } finally {
    promises.rename=rename;
    syncBuiltinESMExports();
  }
  const before=path.join(maps,'_meta','before-save.zhijian.json');
  const backup=await readFile(before,'utf8');
  assert.deepEqual(JSON.parse(backup),base.library);
  assert.equal((await put(update,base.diskVersion)).status,500);
  assert.equal(await readFile(before,'utf8'),backup);
});
