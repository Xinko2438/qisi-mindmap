// Immutable pre-upgrade images. Restore only into a fresh, separate data root.
// Neither operation edits the source, removes a protection lock or guesses a path.
import {createHash,randomUUID} from 'node:crypto';
import {lstat,open,readFile,mkdir,rename,realpath,readdir} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const sha=b=>createHash('sha256').update(b).digest('hex');
const ensure=x=>{if(!x) throw Error('invalid compatibility snapshot or destination');};
const marker='qisi.rc4.snapshot.v1';
const metaName='_meta/library-meta.json';
const base='e543086c2dd509136511b12a58ebadab6ba8bf61';
async function safeDir(dir) {
  ensure((await lstat(dir)).isDirectory());
}
async function raw(file) {
  const info=await lstat(file);
  ensure(info.isFile() && info.size<=48*1024*1024);
  return readFile(file);
}
async function exclusive(file,bytes) {
  const stream=await open(file,'wx',0o600);
  try {await stream.writeFile(bytes);await stream.sync();}
  finally {await stream.close();}
  ensure(sha(await raw(file))===sha(bytes));
}
async function optional(file) {
  try {return await raw(file);}
  catch(e){if(e.code!=='ENOENT')throw e;}
}
function safeName(name,libraryId) {
  const style='_meta/styles-v2-'+sha(libraryId)+'.json';
  return name===metaName || name===style || name==='_meta/documents-v2-'+sha(libraryId)+'.json' ||
    (/^[^\x00-\x1f\\/:]+\.qisi\.json$/.test(name) && path.basename(name)===name);
}
async function makeTree(root) {
  await mkdir(root,{mode:0o700});
  await mkdir(path.join(root,'maps'),{mode:0o700});
  await mkdir(path.join(root,'maps','_meta'),{mode:0o700});
}
export async function verifySnapshot(root) {
  await safeDir(root);
  await safeDir(path.join(root,'maps'));
  await safeDir(path.join(root,'maps','_meta'));
  const manifest=JSON.parse(await raw(path.join(root,'manifest.json')));
  const {libraryId,files}=manifest;
  ensure(manifest.format===marker && manifest.baseline===base && /^[a-zA-Z0-9_-]{1,100}$/.test(libraryId)
    && Array.isArray(files) && files.length>=2 && files.length<=43);
  const names=new Set(),ids=new Set();
  let meta;
  for (const {name,hash} of files) {
    ensure(typeof name==='string' && safeName(name,libraryId) && !names.has(name.toLowerCase()));
    names.add(name.toLowerCase());
    const b=await raw(path.join(root,'maps',name));
    ensure(sha(b)===hash);
    const value=JSON.parse(b.toString('utf8').replace(/^\uFEFF/,''));
    if (name===metaName) meta=value;
    else if (name.startsWith('_meta/')) {
      ensure(value.libraryId===libraryId);
      if (name.startsWith('_meta/styles-')) ensure(value.state?.schemaVersion===1);
    } else {
      ensure(value.id && value.nodes && !ids.has(value.id) && value.levelStyles===undefined);
      ids.add(value.id);
    }
  }
  ensure(meta?.libraryId===libraryId && meta.version===1 && meta.format==='zhijian' &&
    meta.minEditor!=='0.18.0' && ids.size===manifest.mapCount && ids.size>0);
  const actual=(await readdir(path.join(root,'maps'))).filter(s=>s.endsWith('.qisi.json'));
  ensure(actual.length===ids.size && actual.every(n=>names.has(n.toLowerCase())));
  return manifest;
}
export async function protectRc4(dir,current,reason) {
  const {library,metaHash}=current,libraryId=library.libraryId;
  const meta=path.join(dir,'_meta');
  await safeDir(dir);await safeDir(meta);
  const parent=path.join(meta,'compat-rc4');
  try {await mkdir(parent,{mode:0o700});} catch(e) {if(e.code!=='EEXIST')throw e;}
  await safeDir(parent);
  const id=randomUUID(),pending=path.join(parent,'.pending-'+id);
  await makeTree(pending);
  const files=[];
  async function copy(name,expected) {
    ensure(safeName(name,libraryId));
    const bytes=await raw(path.join(dir,name));
    const hash=sha(bytes);
    ensure(hash===expected);
    await exclusive(path.join(pending,'maps',name),bytes);
    files.push({name,hash});
  }
  await copy(metaName,metaHash);
  for(const {name,hash} of current.files.values())await copy(name,hash);
  for(const kind of ['styles','documents']) {
    const name='_meta/'+kind+'-v2-'+sha(libraryId)+'.json';
    const bytes=await optional(path.join(dir,name));
    if(bytes)await copy(name,sha(bytes));
  }
  const manifest={format:marker,baseline:base,reason,libraryId,diskVersion:current.diskVersion,
    mapCount:current.files.size,createdAt:new Date().toISOString(),files};
  await exclusive(path.join(pending,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
  await verifySnapshot(pending);
  for(const {name,hash} of files)ensure(sha(await raw(path.join(dir,name)))===hash);
  const output=path.join(parent,reason+'-'+id);
  await rename(pending,output);
  return output;
}

export async function restoreRc4(source,destination) {
  const manifest=await verifySnapshot(source);
  const parent=await realpath(path.dirname(path.resolve(destination)));
  const target=path.join(parent,path.basename(path.resolve(destination)));
  const directory=await realpath(source);
  const anchor=path.basename(path.dirname(directory))==='compat-rc4'
    ?path.resolve(directory,'../../..'):directory;
  const relative=path.relative(anchor,target);
  ensure(relative.startsWith('..'+path.sep) || path.isAbsolute(relative));
  // mkdir without recursive must succeed. Never merge with existing data.
  await makeTree(target);
  for(const {name,hash} of manifest.files) {
    const b=await raw(path.join(directory,'maps',name));
    ensure(sha(b)===hash);
    await exclusive(path.join(target,'maps',name),b);
  }
  await exclusive(path.join(target,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
  return verifySnapshot(target);
}

if(process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url) {
  const [mode,from,to,...extra]=process.argv.slice(2);
  if(!from || extra.length || !(mode==='verify'&&!to || mode==='restore'&&to))
    throw Error('Usage: node local/compat.mjs verify SNAPSHOT | restore SNAPSHOT NEW_DATA_ROOT');
  const checked=mode==='verify'?await verifySnapshot(from):await restoreRc4(from,to);
  console.log(JSON.stringify({ok:true,mode,maps:checked.mapCount,baseline:checked.baseline}));
}
