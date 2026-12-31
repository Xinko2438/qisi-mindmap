import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import {generateKeyPairSync} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fixture} from './update-fixture.mjs';
import {newer,unpack,valid} from '../local/update-format.mjs';

async function setup(t,prepare,options) {
  const f=await fixture(options);
  if (prepare) await prepare(f);
  const app=await f.launch();
  t.after(async()=>{await app.close();await fs.rm(f.dir,{recursive:true,force:true});});
  const page=async (suffix='')=>(await fetch(app.origin+'/qisi'+suffix)).text();
  const text=await page();
  const key=text.match(/"key":"([a-f0-9]{32})"/)[1];
  const action=async (name,headers={},origin=app.origin)=>{
    const res=await fetch(app.origin+'/api/qisi/update/'+name,{method:'POST',headers:{
      'X-Qisi-Update-Key':key,'X-Qisi-Client':f.current,'X-Qisi-Manual':'1',origin,...headers}});
    return {code:res.status,...await res.json()};
  };
  const stage=()=>action('install',{'X-Qisi-Target':f.feed.version});
  const confirm=trial=>action('confirm',{'X-Qisi-Trial':trial});
  return {...f,app,page,action,stage,confirm};
}
test('numeric stable versions only',()=>{
  for(const v of ['1.2','01.2.3','1.0.0-beta','../20.0.0','20.0.0+local','99999999.1.2'])assert(!valid(v));
  assert(newer('1.10.0','1.9.8'));assert(!newer('1.0.1','1.0.1'));assert(!newer('1.0.0','2.0.0'));
});
test('a release candidate never consults the feed or installs a stable payload',async t=>{
  let requests=0;
  const f=await setup(t,({feed})=>{
    for(const method of ['release','fetchAsset'])feed[method]=async()=>{requests++;throw Error('unexpected update request');};
  },{candidate:true});
  assert.match(f.current,/-rc\.\d+$/);
  const check=await f.action('check');
  assert.equal(check.current,f.current);
  assert.equal(check.status,'protected');
  assert.equal((await f.stage()).error,'stale');
  assert.equal(requests,0);
  assert(!(await f.page()).includes('data-upgrade-proof'));
});
test('same-origin and page key required; arbitrary targets cannot be installed',async t=>{
  const f=await setup(t);
  assert.equal((await f.action('check',{},'https://example.invalid')).code,403);
  assert.equal((await f.action('check',{'X-Qisi-Update-Key':'no'})).code,403);
  assert.equal((await f.stage()).error,'stale');
  assert.equal((await f.action('check')).status,'available');
  assert.equal((await f.action('install',{'X-Qisi-Target':'99.0.0'})).error,'stale');
});
test('download is staged, not active until the correct trial is opened and confirmed',async t=>{
  const f=await setup(t);
  assert.equal((await f.action('check')).status,'available');
  const {trial}=await f.stage();assert(trial);
  assert.equal((await f.confirm(trial)).error,'stale');
  assert.equal((await f.stage()).error,'busy');
  assert(!(await f.page()).includes('data-upgrade-proof'));
  assert((await f.page('?trial='+trial)).includes('data-upgrade-proof'));
  assert.equal((await f.confirm('bad')).error,'stale');
  assert.equal((await f.confirm(trial)).current,'20.0.0');
  assert.equal((await f.confirm(trial)).error,'stale');
  assert.equal((await f.action('check')).error,'stale');
  const stale=await fetch(f.app.origin+'/api/qisi/library',{method:'PUT',headers:{origin:f.app.origin,'X-Qisi-Base-Version':'old','X-Qisi-Client':f.current},body:'{}'});
  assert.equal(stale.status,412);
  const reboot=await f.launch();
  try {assert((await (await fetch(reboot.origin+'/qisi')).text()).includes('data-upgrade-proof'));}
  finally {await reboot.close();}
  const pointer=JSON.parse(await fs.readFile(path.join(f.storage,'active.json'),'utf8'));
  await fs.appendFile(path.join(f.storage,pointer.current.id,'qisi.html'),'corrupt');
  const fallback=await f.launch();
  try {assert(!(await (await fetch(fallback.origin+'/qisi')).text()).includes('data-upgrade-proof'));}
  finally {await fallback.close();}
});
for(const [title,prepare,status] of [
  ['older release',f=>f.feed.version='1.0.0','ahead'],
  ['equal release',f=>f.feed.version=f.current,'current'],
  ['no compatible asset',f=>f.feed.version='23.0.0','incompatible'],
  ['offline',f=>f.feed.offline=true,'offline'],
  ['modified portable files',f=>fs.appendFile(path.join(f.root,'qisi.html'),'local'), 'protected'],
  ['unknown Git checkout',f=>fs.mkdir(path.join(f.root,'.git')), 'protected']
]) test(title+' keeps original version',async t=>{
  const f=await setup(t,prepare);
  assert.equal((await f.action('check')).status,status);
  assert.equal((await f.stage()).error,'stale');
  assert(!(await f.page()).includes('data-upgrade-proof'));
});
test('reject a forged signature and version substitution',async t=>{
  const f=await setup(t);
  const bytes=f.versions.get(f.feed.version).bytes;
  assert.throws(()=>unpack(bytes,'22.0.0',f.options.key));
  assert.throws(()=>unpack(bytes,f.feed.version));
  await f.issue('20.0.1',null,generateKeyPairSync('ed25519').privateKey);
  f.feed.version='20.0.1';
  assert.equal((await f.action('check')).status,'available');
  assert.equal((await f.stage()).error,'untrusted');
});
test('a local edit after staging wins over the trial',async t=>{
  const f=await setup(t);await f.action('check');
  const {trial}=await f.stage();
  await f.page('?trial='+trial);
  const src=path.join(f.root,'local/bridge.js');
  await fs.appendFile(src,'// local work');
  assert.equal((await f.confirm(trial)).error,'protected');
  assert((await fs.readFile(src,'utf8')).endsWith('// local work'));
  assert(!(await f.page()).includes('data-upgrade-proof'));
});

test('unpublished local commit is protected even with clean files and a newer release',async t=>{
  const f=await setup(t,async ({root})=>{
    const git=(...args)=>execFileSync('git',args,{cwd:root,windowsHide:true,stdio:'pipe'});
    git('init','-q');
    git('add','--','package.json','local','tools','qisi.html','src','v2','Start-Qisi.cmd');
    git('-c','user.email=test@example.invalid','-c','user.name=Fixture','commit','-qm','unpublished');
  });
  const result=await f.action('check');
  assert.equal(result.local,true);
  assert.equal(result.status,'protected');
  assert.equal((await f.stage()).error,'stale');
});

test('an interrupted transfer leaves no active version and can be retried',async t=>{
  const f=await setup(t);await f.action('check');
  const item=f.versions.get(f.feed.version), saved=item.bytes;
  item.bytes=saved.subarray(0,512);
  assert.equal((await f.stage()).error,'untrusted');
  assert(!(await f.page()).includes('data-upgrade-proof'));
  item.bytes=saved;
  const {trial}=await f.stage();
  assert(trial);
  assert.equal((await f.action('cancel',{'X-Qisi-Trial':trial})).cancelled,true);
  assert(!(await f.page('?trial='+trial)).includes('data-upgrade-proof'));
});
