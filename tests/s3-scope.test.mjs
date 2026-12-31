import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,readFile,rm,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fixture,inventory} from './s3-fixture.mjs';
import model from '../local/model.cjs';
const {Core:C,Content:Q}=model;
async function setup(t){
 const parent=await realpath(tmpdir());
 const dir=await mkdtemp(path.join(parent,'qisi-check-'));
 t.after(async()=>{assert.equal(path.dirname(await realpath(dir)),parent);await rm(dir,{recursive:true,force:true,maxRetries:4});});
 const f=await fixture(dir),before=await f.store.read();
 const {maps:[m],format,version,libraryId}=Q.unpack(before.library);
 const prior={id:'added',time:new Date().toISOString(),reason:'自动快照',map:structuredClone(m)};
 m.nodes[f.first].title='one-change';
 const payload={maps:[m],format,version,libraryId,revision:'update',updatedAt:'now',writer:'test',activeId:m.id,snapshots:[prior]};
 const req={libraryId,opId:randomUUID(),mode:'edit',baseVersion:before.diskVersion,
  libraryText:C.serializeLibrary(payload),putIds:[m.id],deleteIds:[],shared:['snapshots'],snapshotOrder:['old','added']};
 return {...f,req,before,send:request=>f.store.commit('documents',request)};
}
test('snapshot references only reuse the exact baseline; immutable retries and stale writers retain all other documents',async t=>{
 const f=await setup(t);
 assert(!f.req.libraryText.includes('PRIVATE_MARKER'));
 const r=await f.send(f.req);assert.equal(r.status,'applied');
 const once=await f.store.read(),after=Q.unpack(once.library),before=Q.unpack(f.before.library);
 assert.equal(after.maps.length,7);
 assert.equal(after.maps[0].nodes[f.first].title,'one-change');
 assert.deepEqual(after.maps.slice(1),before.maps.slice(1));
 for(const k of ['templates','docs'])assert.deepEqual(after[k],before[k]);
 assert.deepEqual(after.snapshots[0],before.snapshots[0]);
 assert.deepEqual(after.snapshots[1].map,before.maps[0]);
 const file=path.join(f.dir,'_meta','before-save.zhijian.json');
 const saved=await readFile(file);assert.deepEqual(JSON.parse(saved),f.before.library);
 assert.equal((await f.send(f.req)).status,'duplicate');
 assert.equal((await f.send({...f.req,opId:randomUUID()})).status,'conflict');
 await assert.rejects(f.send({...f.req,snapshotOrder:['added','old']}),/op_id_reused/);
 assert.deepEqual(await readFile(file),saved);
 assert.equal((await f.store.read()).diskVersion,r.diskVersion);
});
test('invalid references and undeclared snapshot changes cannot touch the seven files or get a receipt',async t=>{
 const f=await setup(t);
 for(const overrides of [{snapshotOrder:['lost','added']},{snapshotOrder:['old','old','added']},
   {snapshotOrder:['old']},{shared:[]},{mode:'replace'},{putIds:[]}]){
  const req={...f.req,...overrides,opId:randomUUID()};
  await assert.rejects(f.send(req));
  assert.equal((await f.store.receipt(f.libraryId,req.opId)).status,'unknown');
  assert.deepEqual((await f.store.read()).library,f.before.library);
 }
 assert.deepEqual(await inventory(f.dir),f.files);
});
