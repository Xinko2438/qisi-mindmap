import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {Library} from '../local/library.mjs';
import {recoverCatalog} from '../local/recover-catalog.mjs';
import {restoreRc4,verifySnapshot} from '../local/compat.mjs';
import model from '../local/model.cjs';
import R from '../src/reuse.js';
const {Core:C}=model;
const root=fileURLToPath(new URL('../',import.meta.url));
const tmp=path.join(root,'.tmp');
const rc4='e543086c2dd509136511b12a58ebadab6ba8bf61';
const stable='eee7c8058620b195a06bc99cca8c52653e7eeb8d';
const read=async f=>JSON.parse(await fs.readFile(f,'utf8'));
const make=async t=>{
  await fs.mkdir(tmp,{recursive:true});
  const work=await fs.mkdtemp(path.join(tmp,'compat-'));
  t.after(()=>{assert.equal(path.dirname(work),tmp);return fs.rm(work,{recursive:true,force:true});});
  return work;
};
const edit=(snap,fn,shared=[])=>{
  const lib=structuredClone(snap.library);
  fn(lib);lib.revision=randomUUID();
  return {libraryId:lib.libraryId,opId:randomUUID(),baseVersion:snap.diskVersion,
    libraryText:C.serializeLibrary(lib),putIds:[lib.maps[0].id],deleteIds:[],shared,mode:'edit'};
};
const levels={root:{fontSize:23},first:{fontItalic:true,fontUnderline:true},deeper:{fontWeight:600}};
const setRules=lib=>{
  const m=lib.maps[0];
  m.levelStyles=structuredClone(levels);
  const n=m.nodes[m.rootId];
  n.fontItalic=false;n.fontUnderline=false;n.fontWeight=400;
};
const rawFiles=async dir=>{
  const files={};
  for (const name of await fs.readdir(dir,{recursive:true})) {
    const f=path.join(dir,name);
    if((await fs.stat(f)).isFile())files[name]=await fs.readFile(f);
  }
  return files;
};
async function historical(work,revision) {
  const dir=path.join(work,revision);
  const sources=['local/library.mjs','local/bridge.js','local/model.cjs','src/core.js','src/reuse.js',
    'src/visual-core.js','src/inline-core.js','src/content-core.js','src/relations-core.js',
    'src/graphics.js','src/preview-core.js','v2/editor-tools-core.js','v2/media-core.js',
    'v2/web-experience/text-model/rich-text-core.js'];
  if (revision===rc4) sources.push('package.json','local/transport.js','local/scope.mjs');
  for (const name of sources) {
    const file=path.join(dir,name);
    const b=execFileSync('git',['show',revision+':'+name],{
      cwd:root,windowsHide:true,env:{...process.env,GIT_NO_LAZY_FETCH:'1'}
    });
    await fs.mkdir(path.dirname(file),{recursive:true});
    await fs.writeFile(file,b,{flag:'wx'});
  }
  const require=createRequire(path.join(dir,'local','library.mjs'));
  return {...await import(pathToFileURL(path.join(dir,'local','library.mjs')).href),
    C:require('../src/core.js'),R:require('../src/reuse.js')};
}

test('0.18 and template v8 only for the new semantics, including snapshots',()=>{
  const lib=R.library(C.newMap('plain'));
  assert.equal(C.requiredEditor(lib),'0.8.0');
  const plain=R.saveTemplate(lib.maps[0],'plain');
  const v=JSON.parse(R.templateText(plain));
  for (const [version,minEditor] of [[1,undefined],[2,'0.7.0'],[3,'0.8.0'],[4,'0.10.0'],
      [5,'0.11.0'],[6,'0.16.0'],[7,'0.17.0']]) {
    assert.deepEqual(R.parseTemplate(JSON.stringify({...v,version,minEditor})),plain);
  }
  const copy=structuredClone(lib);
  setRules(copy);
  const m=copy.maps[0];
  const restored=C.validateLibrary(JSON.parse(C.serializeLibrary(copy)));
  assert.equal(restored.minEditor,'0.18.0');
  assert.equal(restored.maps[0].nodes[m.rootId].fontItalic,false);
  assert.equal(restored.maps[0].nodes[m.rootId].fontUnderline,false);
  assert.equal(restored.maps[0].nodes[m.rootId].fontWeight,400);
  assert.deepEqual(C.validateMap(C.fileMap(m)),m);
  const t=R.saveTemplate(m,'new');
  const template=R.templateText(t);
  assert.equal(JSON.parse(template).version,8);
  assert.deepEqual(R.parseTemplate(template),t);
  assert.throws(()=>R.parseTemplate(JSON.stringify({...JSON.parse(template),version:7,minEditor:'0.17.0'})));
  assert.equal(C.requiredEditor({...lib,templates:[t]}),'0.18.0');
  assert.equal(C.requiredEditor({...lib,snapshots:[{map:m}]}),'0.18.0');
  const instance=R.instantiate(t);
  instance.levelStyles.root.fontSize=42;
  assert.equal(t.map.levelStyles.root.fontSize,23);
  delete m.levelStyles;
  assert.equal(C.requiredEditor(copy),'0.18.0');
  assert.throws(()=>C.validateLibrary({...lib,snapshots:[{map:{...m,levelStyles:{future:{}}}}]}));
  assert.throws(()=>C.validateMap({...C.fileMap(m),version:3}));
});

test('failed backup denies the upgrade and keeps every original intact',async t=>{
  const work=await make(t),dir=path.join(work,'maps');
  const host=new Library(dir),first=await host.init(R.library(C.newMap('original')));
  await fs.writeFile(path.join(dir,'_meta','compat-rc4'),'occupied');
  const files=await rawFiles(dir);
  await assert.rejects(host.commit('documents',edit(first,setRules)));
  assert.deepEqual(await rawFiles(dir),files);
  assert.deepEqual((await host.read()).library,first.library);
});

for(const kind of ['sections','styles'])test('copy-out recovery isolates interrupted '+kind,async t=>{
  const work=await make(t),source=path.join(work,'source'),dir=path.join(source,'maps');
  const host=new Library(dir),base=await host.init(R.library(C.newMap('untouched')));
  const libraryId=base.library.libraryId;
  const send=async(k,payload)=>host.commit(k,{libraryId,opId:randomUUID(),
    baseVersion:(await host[k](libraryId)).version,...payload});
  await send('sections',{action:{type:'create',id:'area',name:'A'}});
  const state=(await host.styles(libraryId)).state;
  state.items=[{kind:'theme',id:'t',name:'first',layout:'left',appearance:{}}];
  await send('styles',{state});
  const expected=await host[kind](libraryId);
  const other=kind==='styles'?'sections':'styles',sibling=await host[other](libraryId);
  if(kind==='styles')await send(kind,{state:{...state,defaultId:'t'}});
  else await send(kind,{action:{type:'remove',id:'area'}});
  const meta=path.join(dir,'_meta');
  const file=(await fs.readdir(meta)).find(k=>k.startsWith(kind+'-v')&&k.endsWith('.json'));
  await fs.writeFile(path.join(meta,kind+'-writing.lock'),'interrupted',{flag:'wx'});
  await fs.rename(path.join(meta,file),path.join(meta,file+'.prior'));
  const before=await rawFiles(dir);
  const target=path.join(work,'recovered');
  await recoverCatalog(kind,source,target);
  const copy=new Library(path.join(target,'maps'));
  assert.deepEqual((await copy.init()).library,base.library);
  assert.deepEqual(await copy[kind](libraryId),expected);
  assert.deepEqual(await copy[other](libraryId),sibling);
  assert.deepEqual(await rawFiles(dir),before);
  await fs.writeFile(path.join(meta,'writing.lock'),'keep',{flag:'wx'});
  await assert.rejects(recoverCatalog(kind,source,path.join(work,'blocked')));
  assert.equal(await fs.readFile(path.join(meta,'writing.lock'),'utf8'),'keep');
});

test('RC4 upgrade, original writer rejection and new-directory rollback with valid content templates',async t=>{
  const work=await make(t);
  const dir=path.join(work,'live','maps');
  const previous=await historical(work,rc4);
  const oldStable=await historical(work,stable);
  const original=new previous.Library(dir);
  const lib=R.library(Array.from({length:7},(_,i)=>C.newMap('map-'+i)));
  lib.templates=[R.saveTemplate(lib.maps[0],'old content')];
  const first=await original.init(lib);
  const oldStyles=await read(path.join(root,'tests','d-style-state.example.json'));
  await original.commit('styles',{opId:'old-style',libraryId:lib.libraryId,baseVersion:'initial',state:oldStyles});
  const before=await rawFiles(dir);
  const store=new Library(dir);
  const start=await store.init();
  assert.deepEqual(await rawFiles(dir),before);
  const op=edit(start,l=>{
    setRules(l);
    l.templates.push(R.saveTemplate(l.maps[0],'new content'));
  },['templates']);
  assert.equal((await store.commit('documents',op)).status,'applied');
  const after=await store.read();
  assert.equal(after.library.minEditor,'0.18.0');
  const wrapped=await read(path.join(dir,first.files.get(lib.activeId).name));
  assert.equal(wrapped.format,'qisi-map');assert.equal(wrapped.version,2);
  assert.deepEqual(wrapped.map.levelStyles,levels);
  for(const m of lib.maps.slice(1)){
    const name=first.files.get(m.id).name;
    assert((await fs.readFile(path.join(dir,name))).equals(before[name]));
  }
  const untouched=await rawFiles(dir);
  for(const old of [previous,oldStable]){
    const reader=new old.Library(dir);
    await assert.rejects(reader.read());
    await assert.rejects(reader.init());
    assert.throws(()=>old.C.validateMap(wrapped));
    assert.throws(()=>old.C.validateLibrary(after.library));
    assert.throws(()=>old.R.parseTemplate(R.templateText(after.library.templates.at(-1))));
    if (old===previous)await assert.rejects(reader.commit('documents',edit(first,l=>{l.maps[0].title='old';})));
    else await assert.rejects(reader.save(first.library,first.diskVersion));
    assert.deepEqual(await rawFiles(dir),untouched);
  }
  const parent=path.join(dir,'_meta','compat-rc4');
  const names=await fs.readdir(parent);assert.equal(names.length,1);
  const source=path.join(parent,names[0]),target=path.join(work,'restored');
  assert.equal((await verifySnapshot(source)).mapCount,7);
  await assert.rejects(restoreRc4(source,path.join(dir,'nested')));
  await restoreRc4(source,target);
  await assert.rejects(restoreRc4(source,target));
  const recovered=new previous.Library(path.join(target,'maps'));
  const restored=await recovered.init();
  assert.deepEqual(restored.library,first.library);
  assert.deepEqual((await recovered.styles(lib.libraryId)).state,oldStyles);
  const write=edit(restored,l=>{const m=l.maps[0];m.nodes[m.rootId].note='edited after rollback';});
  assert.equal((await recovered.commit('documents',write)).status,'applied');
  const edited=(await recovered.read()).library.maps[0];
  assert.equal(edited.nodes[edited.rootId].note,'edited after rollback');
  assert.deepEqual(await rawFiles(dir),untouched);
  await fs.appendFile(path.join(source,'maps',first.files.get(lib.activeId).name),' ');
  await assert.rejects(restoreRc4(source,path.join(work,'tampered')));
});
