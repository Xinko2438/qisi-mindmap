import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,mkdir,readdir,readFile,writeFile,rm,realpath,access} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {Library} from '../local/library.mjs';
import {packLibrary,restoreLibrary,decodeTransfer} from '../tools/migrate-library.mjs';
import {fixture,inventory,digest} from './s3-fixture.mjs';

async function sample(t) {
 const tmp=await realpath(os.tmpdir()),dir=await mkdtemp(path.join(tmp,'qisi-transfer-'));
 t.after(async()=>{assert.equal(path.dirname(await realpath(dir)),tmp);await rm(dir,{recursive:true,force:true,maxRetries:4});});
 const source=path.join(dir,'source'),file=path.join(dir,'backup.json'),dest=path.join(dir,'target');
 const f=await fixture(source);
 await writeFile(path.join(source,'settings.json'),'DO_NOT_TRANSFER');
 await writeFile(path.join(f.dir,'_trash','private.txt'),'DO_NOT_TRANSFER');
 await writeFile(path.join(f.dir,'_meta','before-save.zhijian.json'),'DO_NOT_TRANSFER');
 return {dir,source,file,dest,...f};
}
test('seven-map move restores the exact library, sections, both template types and notes without copying profile state',async t=>{
 const f=await sample(t);
 assert.equal(await packLibrary(f.source,f.file),7);
 const raw=await readFile(f.file);
 assert(!raw.includes('DO_NOT_TRANSFER'));
 const data=decodeTransfer(raw);
 assert.equal(data.library.maps.length,7);
 assert.equal(data.library.templates.length,1);
 assert.equal(data.styles.defaultId,'style1');
 assert.equal(data.sections.membership[f.map.id],'sec');
 assert.equal(await restoreLibrary(f.file,f.dest),7);
 const target=new Library(path.join(f.dest,'maps'));
 assert.deepEqual((await target.read()).library,(await f.store.read()).library);
 for(const key of ['styles','sections'])assert.deepEqual((await target[key](f.libraryId)).state,(await f.store[key](f.libraryId)).state);
 assert.deepEqual(await inventory(f.dir),f.files);
 assert.deepEqual(await inventory(target.dir),f.files);
 assert.deepEqual(await readdir(f.dest),['maps']);
 await assert.rejects(restoreLibrary(f.file,f.source),/exists/);
 await assert.rejects(packLibrary(f.source,f.file),{code:'EEXIST'});
 assert.deepEqual(await readFile(f.file),raw);
});
test('truncated, edited and invalid catalog inputs stop before creating the target',async t=>{
 const f=await sample(t);
 await packLibrary(f.source,f.file);
 const raw=await readFile(f.file,'utf8');
 for(const s of [raw.slice(0,-1),raw.replace('PRIVATE_MARKER_DOC','tampered'),'{invalid}']){
  await writeFile(f.file,s);
  await assert.rejects(restoreLibrary(f.file,f.dest));
  await assert.rejects(access(f.dest),{code:'ENOENT'});
 }
 for(const mutate of [d=>d.styles.defaultId='unknown',d=>d.sections.membership.missing='sec',
   d=>d.library.maps[0].id='../bad', d=>d.library.maps[0].nodes[f.first].children=['missing']]){
  const {sha256,...d}=JSON.parse(raw);mutate(d);
  await writeFile(f.file,JSON.stringify({...d,sha256:digest(JSON.stringify(d))}));
  await assert.rejects(restoreLibrary(f.file,f.dest));
  await assert.rejects(access(f.dest),{code:'ENOENT'});
 }
 assert.deepEqual(await inventory(f.dir),f.files);
});
test('interruption after every stage leaves the source and transfer intact; another destination owner wins',async t=>{
 const f=await sample(t);await packLibrary(f.source,f.file);
 const before=await readFile(f.file);
 for(const which of ['maps','styles-v3','sections-v1','verified']){
  await assert.rejects(restoreLibrary(f.file,f.dest,k=>{if(k===which)throw Error(which);}),new RegExp(which));
  await assert.rejects(access(f.dest),{code:'ENOENT'});
 }
 await assert.rejects(restoreLibrary(f.file,f.dest,async k=>{
  if(k==='verified'){await mkdir(f.dest);await writeFile(path.join(f.dest,'sentinel'),'keep');}
 }),/exists/);
 assert.deepEqual(await readdir(f.dest),['sentinel']);
 assert.deepEqual(await readFile(f.file),before);
 assert.deepEqual(await inventory(f.dir),f.files);
 assert.equal(await restoreLibrary(f.file,path.join(path.dirname(f.source),'retry')),7);
});
test('a pending recovery lock forbids exporting an incomplete generation',async t=>{
 const f=await sample(t);
 await writeFile(f.store.documentLock,'do not clear');
 await assert.rejects(packLibrary(f.source,f.file));
 await assert.rejects(access(f.file),{code:'ENOENT'});
 assert.equal(await readFile(f.store.documentLock,'utf8'),'do not clear');
});
