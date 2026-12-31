// A separate test process is required to exercise the genuine foreign-lock
// refusal. Same-process readers wait for the active writer instead.
import {randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {syncBuiltinESMExports} from 'node:module';
import assert from 'node:assert/strict';
import {Library} from '../../local/library.mjs';
import model from '../../local/model.cjs';

const dir=path.resolve(process.argv[2]);
const root=fileURLToPath(new URL('../../.tmp/',import.meta.url));
assert(process.send && path.dirname(path.dirname(dir))===path.resolve(root));
assert.equal(path.basename(dir),'maps');
assert(path.basename(path.dirname(dir)).startsWith('d-default-check-'));
const store=new Library(dir),snap=await store.read();
const released=new Promise(resolve=>process.once('disconnect',resolve));
const original=fs.writeFile;
fs.writeFile=async(file,...args)=>{
  const result=await original(file,...args);
  if(file===store.documentLock){
    process.send('locked');
    await released;
  }
  return result;
};
syncBuiltinESMExports();
try {
  const result=await store.commit('documents',{
    libraryId:snap.library.libraryId,opId:randomUUID(),baseVersion:snap.diskVersion,
    libraryText:model.Core.serializeLibrary(snap.library),putIds:[],deleteIds:[],shared:[]
  });
  assert.equal(result.status,'unchanged');
} finally {
  fs.writeFile=original;
  syncBuiltinESMExports();
}
