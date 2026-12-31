// Optional source-checkout test. Load only the pinned historical disk reader
// and its dependencies into the test directory. Never start a legacy service.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {Library} from '../local/library.mjs';
import build from '../v2/build.cjs';

const baseline='eee7c8058620b195a06bc99cca8c52653e7eeb8d';
const root=fileURLToPath(new URL('../',import.meta.url));
const tmp=path.resolve(process.env.QISI_TEST_TMP||path.join(root,'.tmp'));
await fs.mkdir(tmp,{recursive:true});
const work=await fs.mkdtemp(path.join(tmp,'host-rollback-'));
try {
  const oldDir=path.join(work,'old');
  const sources=['local/library.mjs','local/bridge.js','local/model.cjs','src/core.js',
    'src/visual-core.js','src/inline-core.js','src/content-core.js','src/relations-core.js',
    'src/graphics.js','src/preview-core.js','v2/editor-tools-core.js','v2/media-core.js',
    'v2/web-experience/text-model/rich-text-core.js'];
  for (const name of sources) {
    const file=path.join(oldDir,name);
    const source=execFileSync('git',['show',baseline+':'+name],{
      cwd:root,windowsHide:true,env:{...process.env,GIT_NO_LAZY_FETCH:'1'}
    });
    await fs.mkdir(path.dirname(file),{recursive:true});
    await fs.writeFile(file,source,{flag:'wx'});
  }
  const old=await import(pathToFileURL(path.join(oldDir,'local/library.mjs')).href);
  const maps=path.join(work,'maps'),reader=new old.Library(maps),host=new Library(maps);
  const seed=build.data();
  seed.libraryId='rollback';
  seed.maps.push({...structuredClone(seed.maps[0]),id:'other'});
  seed.templates.push({id:'keep',name:'safe',map:structuredClone(seed.maps[0])});
  const before=await reader.init(seed),initial=await host.init();
  assert.deepEqual(before.library,initial.library);
  const lib=structuredClone(initial.library);
  lib.maps[0].nodes['organize-1'].title='viaV2';
  const write=await host.commit('documents',{libraryId:lib.libraryId,opId:'new',
    baseVersion:initial.diskVersion,libraryText:JSON.stringify(lib),
    putIds:[lib.maps[0].id],deleteIds:[],shared:[]});
  assert.equal(write.status,'applied');
  const fallback=await reader.read();
  assert.deepEqual(fallback.library.maps,lib.maps);
  assert.deepEqual(fallback.library.templates,lib.templates);
  const backup=JSON.parse(await fs.readFile(path.join(maps,'_meta','before-save.zhijian.json'),'utf8'));
  assert.deepEqual(backup,before.library);
  const copy=await new old.Library(path.join(work,'restored')).init(backup);
  assert.deepEqual(copy.library,before.library);
  console.log('PASS: v1.4.2 -> scoped write -> v1.4.2 maps and template, independent backup restore');
} finally {
  assert.equal(path.dirname(work),tmp);
  await fs.rm(work,{recursive:true,force:true});
}
