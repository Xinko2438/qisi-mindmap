// Offline transfer of saved documents and their catalogs. Never point an
// existing profile at a test import or include settings, drafts or receipts.
import {lstat,mkdtemp,readFile,rename,open,realpath} from 'node:fs/promises';
import path from 'node:path';
import {homedir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {randomUUID,createHash} from 'node:crypto';
import {isDeepStrictEqual as same} from 'node:util';
import {Library,maxBytes} from '../local/library.mjs';
import {validateArchive,validateStyles,validateSections} from '../local/scope.mjs';
import model from '../local/model.cjs';

const hash=text=>createHash('sha256').update(text).digest('hex');
const requireValid=(condition,code='invalid')=>{if(!condition)throw Error(code);};
const maxCatalog=2*1024*1024;
const size=value=>Buffer.byteLength(JSON.stringify(value));
async function vacant(file){
  try{await lstat(file);}
  catch(error){if(error.code==='ENOENT')return;throw error;}
  throw Error('exists');
}
async function exclusive(file,value){
  const fd=await open(file,'wx',0o600);
  try{await fd.writeFile(JSON.stringify(value));await fd.sync();}
  finally{await fd.close();}
}
function validate({library,styles,sections}){
  requireValid(size(library)<=maxBytes && size(styles)<=maxCatalog && size(sections)<=maxCatalog);
  requireValid(/^[a-zA-Z0-9_-]{1,100}$/.test(library.libraryId) &&
    library.maps.every(m=>typeof m.id==='string' && /^[a-zA-Z0-9_-]{1,100}$/.test(m.id)));
  // Existing validators accept some legacy projections. Never use a
  // normalized projection to replace the original bytes of a document.
  const checked=validateArchive(library);
  requireValid(checked.libraryId===library.libraryId && checked.maps.every((m,i)=>m.id===library.maps[i].id));
  validateStyles(styles);
  validateSections(sections);
  const ids=new Set(library.maps.map(m=>m.id));
  requireValid(Object.keys(sections.membership).every(id=>ids.has(id)));
}
export function decodeTransfer(bytes){
  requireValid(bytes.length<=maxBytes+2*maxCatalog+1024);
  const raw=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  const {format,version,library,styles,sections,sha256,...unknown}=raw;
  const body={format,version,library,styles,sections};
  requireValid(format==='qisi-transfer' && version===1 && !Object.keys(unknown).length &&
    sha256===hash(JSON.stringify(body)));
  validate(body);
  return body;
}
async function snapshot(store){
  const {library,diskVersion}=await store.read();
  const styles=await store.styles(library.libraryId);
  const sections=await store.sections(library.libraryId);
  return {body:{format:'qisi-transfer',version:1,library,styles:styles.state,sections:sections.state},
    version:[diskVersion,styles.version,sections.version]};
}
export async function packLibrary(dataDir,output){
  const store=new Library(path.join(dataDir,'maps'));
  const first=await snapshot(store),last=await snapshot(store);
  requireValid(same(first,last),'changed');
  const {body}=first;
  validate(body);
  const pack={...body,sha256:hash(JSON.stringify(body))};
  await exclusive(output,pack);
  requireValid(same(decodeTransfer(await readFile(output)),body));
  return body.library.maps.length;
}
export async function restoreLibrary(file,destination,checkpoint=()=>{}){
  const info=await lstat(file);
  requireValid(info.isFile() && info.size<=maxBytes+2*maxCatalog+1024);
  const body=decodeTransfer(await readFile(file));
  const {library,styles,sections}=body;
  const folder=path.resolve(destination),parent=await realpath(path.dirname(folder));
  const target=path.join(parent,path.basename(folder));
  await vacant(target);
  // Use a sibling staging directory. An interruption never makes a partial
  // library visible at the requested destination. The source is read only.
  const temp=await mkdtemp(path.join(parent,'.qisi-transfer-'));
  const dir=path.join(temp,'maps'),store=new Library(dir);
  await store.init(library);
  await checkpoint('maps');
  const libraryId=library.libraryId;
  for(const [name,state] of [['styles-v3',styles],['sections-v1',sections]]){
    await exclusive(path.join(dir,'_meta',name+'-'+hash(libraryId)+'.json'),
      {libraryId,state,version:randomUUID(),receipts:[]});
    await checkpoint(name);
  }
  const readback=await snapshot(new Library(dir));
  const expand=x=>({...x,library:model.Content.unpack(x.library)});
  requireValid(same(expand(readback.body),expand(body)),'verification');
  await checkpoint('verified');
  await vacant(target);
  await rename(temp,target);
  return library.maps.length;
}
if(process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
  try{
    const [mode,from,to,...extra]=process.argv.slice(2);
    const fresh=mode==='new-computer';
    requireValid(from && !extra.length && (fresh?!to:to&&['pack','restore'].includes(mode)),'args');
    const n=mode==='pack'?await packLibrary(from,to):await restoreLibrary(from,
      fresh?path.join(process.env.QISI_VERIFY_HOME||homedir(),'Qisi'):to);
    console.log((mode==='pack'?'迁移包已生成并读回核对':'已核对并恢复至新目录')+'，共 '+n+' 张导图。');
  }catch(error){
    const messages={args:'用法：pack 数据目录 新迁移包，或 restore 迁移包 新数据目录',
      exists:'目标目录已存在，已停止。请保留原图库，另选全新目录。',
      changed:'保存仍在进行，请等待保存完成后重新打包。'};
    console.error(messages[error.message]||'迁移未完成。请保留原件，检查文件、目录权限与可用空间。未替换现用图库。');
    process.exitCode=1;
  }
}
