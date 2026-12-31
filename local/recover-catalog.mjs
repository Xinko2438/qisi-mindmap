// Recover one sidecar into a fresh data root. The source, its lock and all
// pending/held files remain intact for a later recovery decision.
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {lstat,mkdir,readFile,realpath,writeFile} from 'node:fs/promises';
import {Library} from './library.mjs';
import {validateSections,validateStyles} from './scope.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const ensure=v=>{if(!v)throw Error('cannot verify recovery source or destination');};
async function exists(file){
  try{return await lstat(file);}catch(e){if(e.code!=='ENOENT')throw e;}
}
export async function recoverCatalog(kind,source,target){
  ensure(['styles','sections'].includes(kind));
  const dir=path.join(source,'maps');
  const from=new Library(dir);
  const current=await from.read(); // also refuses a document transaction in progress
  const id=current.library.libraryId;
  const name=(k,v)=>'_meta/'+k+'-v'+v+'-'+hash(id)+'.json';
  const style=name('styles',3),sections=name('sections',1),chosen=kind==='styles'?style:sections;
  const other=kind==='styles'?'sections':'styles';
  const expectedOther=await from[other](id);
  const output=path.join(await realpath(path.dirname(path.resolve(target))),path.basename(path.resolve(target)));
  const relative=path.relative(await realpath(source),output);
  ensure(relative.startsWith('..'+path.sep)||path.isAbsolute(relative));
  const inputs=new Map();
  async function stage(input,output,expected){
    const file=path.join(dir,input),info=await lstat(file);
    ensure(info.isFile() && info.size<=48*1024*1024);
    const bytes=await readFile(file);
    if(expected)ensure(hash(bytes)===expected);
    inputs.set(output,{file,digest:hash(bytes)});
    return bytes;
  }
  const previous=JSON.parse(await stage(chosen+'.previous',chosen));
  ensure(previous.libraryId===id && typeof previous.version==='string' &&
    Array.isArray(previous.receipts));
  if(kind==='styles')validateStyles(previous.state);else validateSections(previous.state);
  await stage('_meta/library-meta.json','_meta/library-meta.json',current.metaHash);
  for (const item of current.files.values())await stage(item.name,item.name,item.hash);
  for (const f of [name('styles',2),name('documents',2),other==='styles'?style:sections,
      '_meta/before-save.zhijian.json',style+'.previous',sections+'.previous']) {
    if(await exists(path.join(dir,f)))await stage(f,f);
  }
  await mkdir(output,{mode:0o700});
  const maps=path.join(output,'maps');
  await mkdir(maps,{mode:0o700});await mkdir(path.join(maps,'_meta'),{mode:0o700});
  for(const [file,{file:input,digest}] of inputs) {
    const b=await readFile(input);
    ensure(hash(b)===digest);
    await writeFile(path.join(maps,file),b,{flag:'wx',mode:0o600});
    ensure(hash(await readFile(path.join(maps,file)))===digest);
  }
  const dest=new Library(maps);
  ensure((await dest.read()).diskVersion===current.diskVersion);
  ensure(isDeepStrictEqual(await dest[other](id),expectedOther));
  ensure((await dest[kind](id)).version===previous.version);
  ensure((await from.read()).diskVersion===current.diskVersion);
  for(const {file,digest} of inputs.values())ensure(hash(await readFile(file))===digest);
  return {ok:true,kind,maps:current.files.size};
}
if(process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
  const [kind,source,destination,...rest]=process.argv.slice(2);
  if(!destination || rest.length)throw Error('Usage: node local/recover-catalog.mjs styles|sections DATA_ROOT NEW_DATA_ROOT');
  console.log(JSON.stringify(await recoverCatalog(kind,source,destination)));
}
