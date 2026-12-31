// One file per map, plus the library's shared data. No browser profile is needed
// to move a saved library. All callers serialize reads and writes through run().
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, readdir, lstat, rename, unlink, open, link } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import model from './model.cjs';
import {protectRc4} from './compat.mjs';
import { check, validateEnvelope, project, emptyStyles, validateStyles, validateArchive,
  emptySections, validateSections, visibleSections, applySection, upgradeStyles } from './scope.mjs';
const {Core,Content} = model;

export const maxBytes = 24 * 1024 * 1024;
export const editor = new URL('../qisi.html', import.meta.url);
const seedTag = '<script id="seed" type="application/json">';
const bridge = await readFile(new URL('bridge.js', import.meta.url), 'utf8');
const transport = await readFile(new URL('transport.js',import.meta.url),'utf8');
const mcpUi = await readFile(new URL('mcp/ui.js',import.meta.url),'utf8');
const client = JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8')).version;
const digest = text => createHash('sha256').update(text).digest('hex');
const json = value => JSON.stringify(value).replaceAll('<', '\\u003c');
// Preserve the disk version across editor upgrades. Reuse the calculated
// revision only after checking the complete file fingerprint again.
const defaultFileRevision = (meta,files) => digest(JSON.stringify([meta,files]));
const versionInfo=({library,diskVersion})=>({
  libraryId:library.libraryId,diskVersion,mapCount:library.maps.length,activeId:library.activeId
});

export function render(html, { library, diskVersion }, { setup = '' } = {}) {
  const index = html.indexOf(seedTag);
  const end = html.indexOf('</script>', index + seedTag.length);
  if (index < 0 || end < 0) throw Error('missing seed');
  const mount = '<script>/* 枝间 workbench: local-first, no external scripts or network requests. */';
  const table = 'const drafts=new Map();let sourceTimer=null;';
  const limit = 'if(text.length>4000000)';
  const noteLimit='n.note.length>LIMITS.note';
  for (const marker of [mount, table, limit, noteLimit]) {
    if (html.split(marker).length !== 2) throw Error('incompatible editor');
  }
  // Patch only the trusted template, never text inside a user's seed.
  const tail = html.slice(end + '</script>'.length)
    .replace(limit, 'if(text.length>25165824)')
    .replace(noteLimit,'('+noteLimit+' && !global.__qisiHostV2?.legacyNote?.(n.note))')
    .replace(table, table + 'window.__qisiTableDrafts?.(drafts);')
    .replace(mount, '<script>document.currentScript.remove();window.__qisiConnect();</script>' + mount);
  const state = { libraryText: JSON.stringify(library), diskVersion, libraryId:library.libraryId, client };
  return html.slice(0, index) + seedTag + json({...library,revision:'',writer:'',updatedAt:''}) + '</script>\n'
    + '<script id="qisi-disk-state" type="application/json">' + json(state) + '</script>\n'
    + '<script id="qisi-disk-bridge">' + setup + '\n' + transport + '\n' + mcpUi + '\n' + bridge + '</script>\n' + tail;
}

async function stat(file) {
  try { return await lstat(file); }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
}

async function directory(dir) {
  await mkdir(dir, {recursive:true, mode:0o700});
  if (!(await lstat(dir)).isDirectory()) throw Error('invalid directory');
}

async function bytes(file) {
  const info = await lstat(file);
  if (!info.isFile() || info.size > maxBytes * 2) throw Error('invalid file');
  return readFile(file);
}
const decode = raw => JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,''));
const parse = async file => decode(await bytes(file));
function diskMap(raw) {
  const map=Core.unwrapMap(raw);
  if (Core.needsLevelFormat(map)!==(map!==raw)) throw Error('map lacks an unambiguous editor boundary');
  return map;
}

async function stage(file,data) {
  const temp = path.join(path.dirname(file), '.' + randomUUID() + '.tmp');
  const handle = await open(temp,'wx',0o600);
  try {
    await handle.writeFile(JSON.stringify(data,null,2)+'\n');
    await handle.sync();
  } finally { await handle.close(); }
  return temp;
}
async function atomic(file,data) {
  const temp=await stage(file,data);
  try { await rename(temp,file); }
  catch (e) { await unlink(temp).catch(()=>{}); throw e; }
}

// Move the original out of the way, verify the actual file we captured, then
// link the staged bytes into a vacant name. A competing creator wins, never
// gets overwritten. A failed publication keeps the lock and recovery files.
async function isolate(file,held,expected) {
  await rename(file,held);
  if (digest(await bytes(held))!==expected) {
    await link(held,file).catch(()=>{});
    throw Error('external change during publication');
  }
}
async function install(temp,file) {
  await link(temp,file);
  await unlink(temp);
}

const receiptLimit=1024;
function remember(rows,req,fingerprint,version) {
  return [...rows,{opId:req.opId,fingerprint,version}].slice(-receiptLimit);
}
function result(kind,status,opId,version) {
  return {status,opId,[kind==='documents'?'diskVersion':'version']:version};
}

// A single process may have more than one Library for a directory (including
// a trial runtime). Coordinate dependency reads with document publication,
// without treating a PID in a lock file as proof of ownership. The lock on
// disk is still authoritative after the preceding operation has settled.
const turnsKey=Symbol.for('qisi.document-turns.v1');
const documentTurns=globalThis[turnsKey]??=new Map();
const maxCatalogWait=1100;
function documentTurn(lock,task,bounded=true) {
  const key=process.platform==='win32'?lock.toLowerCase():lock;
  const prior=documentTurns.get(key);
  let expired=false,timer;
  const busy=()=>Object.assign(Error('document busy'),{code:'QISI_DOCUMENT_BUSY'});
  const execute=()=>{
    clearTimeout(timer);
    if(expired)throw busy();
    return task();
  };
  const work=(prior||Promise.resolve()).then(execute);
  const done=work.then(release,release);
  function release(){if(documentTurns.get(key)===done)documentTurns.delete(key);}
  documentTurns.set(key,done);
  if (!prior || !bounded) return work;
  // Cancel only admission, never a task already performing I/O. An expired
  // operation cannot later run or publish anything when the writer returns.
  return Promise.race([work,new Promise((_,reject)=>{
    timer=setTimeout(()=>{expired=true;reject(busy());},maxCatalogWait);
  })]);
}

export class Library {
  #queues = {documents:Promise.resolve(),styles:Promise.resolve(),sections:Promise.resolve()};
  #snapshot = null;
  #fileRevision = null;

  // Optional host hooks deal only with legacy storage conventions. The caller
  // owns paths and bootstrap data; the transaction and draft protocols are shared.
  constructor(mapsDir, {bootstrap, filename, revision, validate, sort} = {}) {
    this.bootstrap = bootstrap;
    this.filename = filename || ((map,prev) => {
      // Retain title-based filenames for existing libraries using that format.
      const suffix='__'+map.id+'.qisi.json';
      if (prev?.name.endsWith(suffix) || (!prev && this.named)) {
        const title=String(map.title||map.nodes[map.rootId]?.title||'').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_')
          .replace(/\s+/g,' ').trim().slice(0,48).replace(/[. ]+$/g,'');
        return (title||'未命名导图')+suffix;
      }
      return prev?.name ?? 'map-'+map.id+'.qisi.json';
    });
    this.#fileRevision = revision ? null : defaultFileRevision;
    this.revision = revision || defaultFileRevision;
    this.validate = validate || validateArchive;
    this.sort = sort;
    this.dir = path.resolve(mapsDir);
    this.metaDir = path.join(this.dir, '_meta');
    this.meta = path.join(this.metaDir, 'library-meta.json');
    this.trash = path.join(this.dir, '_trash');
    this.documentLock=path.join(this.metaDir,'writing.lock');
    this.styleLock=path.join(this.metaDir,'styles-writing.lock');
    this.sectionLock=path.join(this.metaDir,'sections-writing.lock');
  }

  #run(fn,kind='documents') {
    const next = this.#queues[kind].then(fn, fn);
    this.#queues[kind] = next.then(()=>{},()=>{});
    return next;
  }

  async #read(expose=false) {
    for (const dir of [this.dir,this.metaDir]) {
      if (!(await lstat(dir)).isDirectory()) throw Error('invalid directory');
    }
    const metaBytes=await bytes(this.meta),meta=decode(metaBytes);
    if (meta.format !== 'zhijian' || meta.version !== 1 || !Array.isArray(meta.mapOrder)
        || !/^[a-zA-Z0-9_-]{1,100}$/.test(meta.libraryId || '')) throw Error('invalid metadata');
    const names = (await readdir(this.dir)).filter(n=>n.endsWith('.qisi.json')).sort();
    if (!names.length || names.length > Core.LIMITS.maps) throw Error('invalid map count');
    // Internal transactions treat the validated cache as read-only. Public
    // read() and init() return isolated copies so callers cannot alter it.
    const canShare=!expose && this.validate===validateArchive && this.revision===this.#fileRevision && !this.sort;
    const previous=new Map((this.#snapshot?.rows||[]).map(row=>[row.name,row]));
    const rows=await Promise.all(names.map(async name=>{
      const raw=await bytes(path.join(this.dir,name)),hash=digest(raw),cached=previous.get(name);
      if(cached?.hash===hash)return canShare?cached:{name,map:structuredClone(cached.map),hash};
      return {name,map:diskMap(decode(raw)),hash};
    }));
    const metaHash=digest(metaBytes);
    const fingerprint=JSON.stringify([metaHash,rows.map(({name,hash})=>[name,hash])]);
    const reusable=this.#snapshot?.fingerprint===fingerprint &&
      this.#snapshot.validate===this.validate && this.#snapshot.revision===this.revision &&
      this.#snapshot.sort===this.sort;
    if(reusable && canShare){
      const library=this.#snapshot.library;
      const diskVersion=this.#snapshot.diskVersion;
      return {diskVersion,library,files:this.#snapshot.files,metaHash};
    }
    const files=new Map();
    for(const row of rows){
      if(files.has(row.map.id))throw Error('duplicate map');
      files.set(row.map.id,row);
    }
    const entries = [...files.values()];
    this.named=entries.some(({name,map})=>name.endsWith('__'+map.id+'.qisi.json'));
    if (this.sort) entries.sort(this.sort);
    else if(this.named) entries.sort((a,b)=>String(b.map.updatedAt||'').localeCompare(String(a.map.updatedAt||''))||a.name.localeCompare(b.name,'zh-Hans'));
    const order = new Set([...meta.mapOrder, ...entries.map(entry => entry.map.id)]);
    const maps = [...order].filter(id=>files.has(id)).map(id=>files.get(id).map);
    if(reusable){
      const library=structuredClone(this.#snapshot.library);
      const diskVersion=this.revision===this.#fileRevision?this.#snapshot.diskVersion:this.revision(meta,entries,maps);
      this.#snapshot={...this.#snapshot,diskVersion};
      return {diskVersion,library,files,metaHash};
    }
    const {schemaVersion,mapOrder,qisiWriteId,...shared} = meta;
    const library = Content.pack({...shared,maps});
    const canonical=this.validate(library);
    if (Core.requiredEditor(library)===Core.LEVEL_EDITOR && meta.minEditor!==Core.LEVEL_EDITOR)
      throw Error('library lacks minimum editor marker');
    if (Buffer.byteLength(JSON.stringify(library)) > maxBytes) throw Error('library too large');
    const diskVersion = this.revision(meta,entries,maps);
    const byName=new Map(rows.map(({name,map,hash})=>[name,{name,map:structuredClone(map),hash}]));
    const cachedRows=[...byName.values()],cachedFiles=new Map(cachedRows.map(row=>[row.map.id,row]));
    const cachedLibrary=structuredClone(library);
    this.#snapshot={fingerprint,rows:cachedRows,files:cachedFiles,
      library:cachedLibrary,canonical:canonical||null,diskVersion,
      validate:this.validate,revision:this.revision,sort:this.sort};
    return expose || !canShare ? {diskVersion,library,files,metaHash} :
      {diskVersion,library:cachedLibrary,files:cachedFiles,metaHash};
  }

  #withWriter(fn,kind='documents') {
    // Only the document writer enters this turn for its whole lifetime.
    // It never acquires a style/section queue. A sidecar PUT must not hold
    // the document turn while awaiting its own backup or installation.
    const write=()=>this.#lockedWrite(fn,kind);
    return kind==='documents'?documentTurn(this.documentLock,write,false):write();
  }

  async #lockedWrite(fn,kind) {
    // A second process on another port must not pass a stale version check.
    await directory(this.metaDir);
    // Each sidecar owns its own fence. Only the document writer owns writing.lock.
    const lock = kind==='sections'?this.sectionLock:kind==='styles'?this.styleLock:this.documentLock;
    await writeFile(lock, String(process.pid), {flag:'wx',mode:0o600});
    let publishing = false;
    try {
      const result = await fn(() => { publishing = true; }, () => {
        if (kind!=='documents') publishing=false;
      });
      publishing = false;
      return result;
    } finally {
      // The backup is the last complete version. Never overwrite it on retry
      // when an earlier write stopped between two map files.
      if (!publishing) await unlink(lock);
    }
  }

  async init(initial) {
    return this.#run(async () => {
      await directory(this.dir);
      await directory(this.metaDir);
      await directory(this.trash);
      if (await stat(path.join(this.metaDir,'writing.lock'))) throw Error('check incomplete save');
      if (!await stat(this.meta)) {
        await this.#withWriter(async markPublishing => {
          if (await stat(this.meta)) return;
          const names = await readdir(this.dir);
          const maps = [];
          for (const name of names.filter(n=>n.endsWith('.qisi.json')).sort()) {
            maps.push(diskMap(await parse(path.join(this.dir,name))));
          }
          let seed = initial || await this.bootstrap?.();
          if (!seed) {
            const html = await readFile(editor,'utf8');
            if (!html.includes(seedTag)) throw Error('missing seed');
            const start = html.indexOf(seedTag) + seedTag.length;
            seed = JSON.parse(html.slice(start,html.indexOf('</script>',start)));
            seed.libraryId = 'qisi-' + randomUUID();
            seed.revision = randomUUID();
          }
          if (maps.length) {
            seed = {...seed,maps,activeId:maps[0].id};
          }
          this.validate(seed);
          seed = Content.unpack(seed);
          seed.minEditor=Core.requiredEditor(seed);
          if (!maps.length) {
            const names = new Set();
            const plan = seed.maps.map(map => {
              const file = this.#name(map);
              if (names.has(file.toLowerCase())) throw Error('name collision');
              names.add(file.toLowerCase());
              return [path.join(this.dir,file),map];
            });
            markPublishing();
            for (const [file,map] of plan) await install(await stage(file,Core.fileMap(map)),file);
          }
          markPublishing();
          await install(await stage(this.meta,this.#metadata(seed)),this.meta);
        });
      }
      return this.#stableRead(true);
    });
  }

  #name(map,prev) {
    const name = this.filename(map,prev);
    if (typeof name !== 'string' || !name.endsWith('.qisi.json') ||
        /[\\/\0:]/.test(name) || path.basename(name) !== name)
      throw Error('invalid filename');
    return name;
  }

  #metadata(lib,qisiWriteId) {
    const {maps,format,version,libraryId,minEditor,activeId,docs,templates,snapshots,writer,revision,updatedAt} = lib;
    return {qisiWriteId,schemaVersion:'qisi.library-meta.v1',format,version,libraryId,minEditor,
      activeId,mapOrder:maps.map(m=>m.id),docs,templates,snapshots,revision,writer,updatedAt};
  }

  async #stableRead(expose=false) {
    // Independent processes have separate queues. Check both sides of the
    // read and the metadata generation to catch a writer that already exited.
    const lock=path.join(this.metaDir,'writing.lock');
    if (await stat(lock)) throw Error('check incomplete save');
    const data=await this.#read(expose);
    if (digest(await bytes(this.meta))!==data.metaHash || await stat(lock))
      throw Error('concurrent or incomplete save');
    return data;
  }

  read() {
    return this.#run(()=>this.#stableRead(true));
  }

  version() {
    return this.#run(async()=>{
      const lock=path.join(this.metaDir,'writing.lock');
      if(await stat(lock))throw Error('check incomplete save');
      const previous=this.#snapshot;
      if(!previous || !this.#fileRevision || this.revision!==this.#fileRevision ||
          previous.validate!==this.validate || previous.revision!==this.revision || previous.sort!==this.sort) {
        const current=await this.#stableRead();
        return versionInfo(current);
      }
      if(!(await lstat(this.dir)).isDirectory() || !(await lstat(this.metaDir)).isDirectory())
        throw Error('invalid directory');
      const metaHash=digest(await bytes(this.meta));
      const names=(await readdir(this.dir)).filter(n=>n.endsWith('.qisi.json')).sort();
      if(!names.length || names.length>Core.LIMITS.maps)throw Error('invalid map count');
      const fingerprint=JSON.stringify([metaHash,await Promise.all(names.map(async name=>
        [name,digest(await bytes(path.join(this.dir,name)))]))]);
      if(fingerprint!==previous.fingerprint) {
        const current=await this.#stableRead();
        return versionInfo(current);
      }
      if(digest(await bytes(this.meta))!==metaHash || await stat(lock))
        throw Error('concurrent or incomplete save');
      return versionInfo(previous);
    });
  }

  async #record(kind,libraryId) {
    const suffix='-'+digest(libraryId)+'.json';
    const prefix={documents:'documents-v2',styles:'styles-v3',sections:'sections-v1'}[kind];
    const file=path.join(this.metaDir,prefix+suffix);
    const legacyFile=path.join(this.metaDir,'styles-v2'+suffix);
    const present=await stat(file);
    const legacy=!present && kind==='styles' && await stat(legacyFile);
    if (!present && !legacy) return {file,record:{libraryId,receipts:[],
      ...(kind==='styles'?{state:emptyStyles(),version:'initial'}:
          kind==='sections'?{state:emptySections(),version:'initial'}:{})}};
    const raw=await bytes(legacy?legacyFile:file);
    const record=decode(raw);
    if (record.libraryId!==libraryId || !Array.isArray(record.receipts) ||
        record.receipts.some(r=>!r || typeof r.opId!=='string' || typeof r.version!=='string' ||
          typeof r.fingerprint!=='string')) throw Error('invalid receipt record');
    if (kind!=='documents') {
      if (typeof record.version!=='string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(record.version))
        throw Error('invalid sidecar version');
      if (legacy) {
        // Read-only projection. The RC4 file and its receipts remain byte-identical.
        record.state=upgradeStyles(record.state);
        return {file,record,legacyHash:digest(raw),legacyFile};
      }
      if(kind==='styles')validateStyles(record.state);
      else validateSections(record.state);
    }
    return {file,record,original:digest(raw)};
  }

  async #identity() {
    if (await stat(this.documentLock)) throw Error('check incomplete save');
    const {libraryId}=await parse(this.meta);
    if (await stat(this.documentLock)) throw Error('write pending');
    return libraryId;
  }

  styles(libraryId) {
    return this.#run(async()=>{
      // Do not serialize a potentially slow sidecar read with an autosave.
      // Check identity on both sides; each check waits for a racing writer.
      const identity=()=>documentTurn(this.documentLock,()=>this.#identity());
      if (await identity()!==libraryId || await stat(this.styleLock)) throw Error('style store unavailable');
      const {record}=await this.#record('styles',libraryId);
      if (await stat(this.styleLock) || await identity()!==libraryId) throw Error('write pending');
      return {libraryId,version:record.version,state:record.state};
    },'styles');
  }

  sections(libraryId) {
    return this.#run(async()=>{
      if (await stat(this.sectionLock)) throw Error('section write pending');
      const {record}=await this.#record('sections',libraryId);
      const current=await documentTurn(this.documentLock,()=>this.#stableRead());
      if (current.library.libraryId!==libraryId) throw Error('library replaced');
      if (await stat(this.sectionLock)) throw Error('section write pending');
      return {libraryId,version:record.version,state:visibleSections(record.state,current.files)};
    },'sections');
  }

  receipt(libraryId,opId) {
    return this.#run(async()=>{
      // An unconfirmed disk transaction is never evidence of success.
      const data=await this.#stableRead();
      if (data.library.libraryId!==libraryId) throw Error('library replaced');
      const {record}=await this.#record('documents',libraryId);
      const row=record.receipts.find(r=>r.opId===opId);
      if (await stat(path.join(this.metaDir,'writing.lock'))) throw Error('check incomplete save');
      return row ? result('documents','applied',opId,row.version) : {status:'unknown',opId};
    });
  }

  commit(kind,req,internal={}) {
    check(kind==='documents'||kind==='styles'||kind==='sections');
    return this.#run(()=>this.#withWriter(async (markPublishing,sidecarUnchanged)=>{
      validateEnvelope(req);
      const {libraryId,opId,baseVersion}=req;
      // Read only the identity for a style operation, never an in-progress
      // document snapshot. The style sidecar is also keyed by that identity.
      const current=kind==='documents'?await this.#read():kind==='sections'
        ?await documentTurn(this.documentLock,()=>this.#stableRead()):null;
      const identity=current?.library.libraryId ?? await documentTurn(this.documentLock,()=>this.#identity());
      check(identity===libraryId,'wrong_library');
      const {file,record,original,legacyHash,legacyFile}=await this.#record(kind,libraryId);
      // Trusted in-process MCP hooks run only after the shared write lock.
      // They never come from the HTTP request and cannot replace project()/publish().
      const internalContext=await internal.validate?.({kind,req,current,record});
      const fingerprint=digest(JSON.stringify(req));
      const previous=record.receipts.find(r=>r.opId===opId);
      if (previous) {
        check(previous.fingerprint===fingerprint,'op_id_reused');
        return result(kind,'duplicate',opId,previous.version);
      }
      const version=kind==='documents'?current.diskVersion:record.version;
      if (baseVersion!==version) return result(kind,'conflict',opId,version);
      let projected;
      if (kind==='documents') {
         try {
           const baseline=this.validate===validateArchive && this.#snapshot?.diskVersion===current.diskVersion
             ?this.#snapshot.canonical:null;
           projected=project(current.library,req,maxBytes,baseline);
         }
        catch (error) { check(false,error.rejection||'invalid_library'); }
        if (!projected) return result(kind,'unchanged',opId,version);
      }
      if (kind==='sections') {
        check(!Object.hasOwn(req,'state'),'invalid_action');
        projected=applySection(record.state,req.action,current.files);
      } else if (kind==='styles') {
        try { validateStyles(req.state); } catch { check(false,'invalid_styles'); }
        projected=req.state;
      }
      if (kind!=='documents') {
        if (isDeepStrictEqual(record.state,projected)) return result(kind,'unchanged',opId,version);
        check(Buffer.byteLength(JSON.stringify(projected))<=2*1024*1024,'too_large');
      }
      // Check exclusive installation support on this volume before taking
      // any old file out of service. FAT and some shares cannot hard-link.
      if (kind==='documents' || original) {
        const probe=path.join(this.metaDir,'.'+randomUUID()+'.probe');
        await link(kind==='documents'?this.meta:file,probe);
        await unlink(probe);
      }
      let saved;
      if (kind!=='documents') {
        saved=randomUUID();
        if (kind==='styles' && !original) {
          // Snapshot and validation use one document generation. This path
          // reads the legacy file directly and never re-enters the style queue.
          await documentTurn(this.documentLock,async()=>{
            const snapshot=await this.#stableRead();
            if(snapshot.library.libraryId!==libraryId) throw Error('library replaced');
            if(snapshot.library.minEditor!==Core.LEVEL_EDITOR){
              await protectRc4(this.dir,snapshot,'styles');
              if((await this.#stableRead()).diskVersion!==snapshot.diskVersion)
                throw Error('library changed during compatibility snapshot');
            }
          });
        }
        // Even the first publication gets a verified rollback point. When
        // the first install fails the "previous" catalog is the empty state
        // or the intact legacy projection, never a partially written state.
        await atomic(file+'.previous',record);
        if(!isDeepStrictEqual(await parse(file+'.previous'),record))throw Error('invalid sidecar backup');
        if (legacyHash && digest(await bytes(legacyFile))!==legacyHash) throw Error('legacy styles changed');
        record.version=saved;
        record.state=projected;
      } else {
        const planned=await internal.prepare?.({kind,req,current,projected,record,internalContext});
        saved=await this.#publish(current,projected,markPublishing,
          ()=>internal.beforePublish?.({kind,req,current,projected,record,internalContext,planned}));
        if (!saved) return result(kind,'conflict',opId,(await this.#read()).diskVersion);
        const extra=await internal.applied?.({kind,req,current,projected,record,internalContext,planned,version:saved});
        if(extra!==undefined){
          check(extra&&typeof extra==='object'&&!Array.isArray(extra)&&Object.keys(extra).every(k=>k==='mcp'),'invalid_internal_record');
          if(Object.hasOwn(extra,'mcp'))record.mcp=extra.mcp;
        }
      }
      record.receipts=remember(record.receipts,req,fingerprint,saved);
      check(Buffer.byteLength(JSON.stringify(record))<=2*1024*1024,'mcp_history_full');
      const temp=await stage(file,record);
      try {
        if(kind==='styles' && await documentTurn(this.documentLock,()=>this.#identity())!==libraryId)
          throw Error('library replaced');
        if(kind==='sections' && (await documentTurn(this.documentLock,()=>this.#stableRead())).diskVersion!==current.diskVersion){
          await unlink(temp);
          return result(kind,'conflict',opId,version);
        }
      } catch(error) {
        await unlink(temp).catch(()=>{});
        throw error;
      }
      markPublishing();
      const held=file+'.'+randomUUID()+'.prior';
      try {
        if (original) await isolate(file,held,original);
        await install(temp,file);
        if (original) await unlink(held);
      } catch (error) {
        // Roll back only our own sidecar transaction. Exclusive linking never
        // replaces an intervening file. If either check fails, retain the
        // separate sidecar fence, staged bytes and before-image for inspection.
        if (kind!=='documents') {
          if (original && !await stat(file) && await stat(held) &&
              digest(await bytes(held))===original) await link(held,file);
          const intact=original ? await stat(file) && digest(await bytes(file))===original : !await stat(file);
          if (intact) {
            sidecarUnchanged();
            if (await stat(held) && digest(await bytes(held))===original) await unlink(held);
            await unlink(temp).catch(()=>{});
          }
        }
        throw error;
      }
      return result(kind,'applied',opId,saved);
    },kind),kind);
  }

  // Read/modify the bounded MCP authorization and undo sidecar while holding
  // the same cross-process document lock used by map commits.
  async mcpDeadline(libraryId){
    const {record}=await this.#record('documents',libraryId);
    return Math.max(0,...(record.mcp?.grants||[]).filter(g=>g.status==='active').map(g=>g.expiresAt));
  }

  withMcpState(run) {
    return this.#run(()=>this.#withWriter(async()=>{
      // An MCP operation may edit the unpacked map while preparing its CAS.
      // A text-only library unpacks by identity, never give it the read cache.
      const current=await this.#read(true);
      const {record}=await this.#record('documents',current.library.libraryId);
      return run({current,mcp:structuredClone(record.mcp||null)});
    },'documents'));
  }

  updateMcpState(libraryId,update) {
    return this.#run(()=>this.#withWriter(async(markPublishing)=>{
      const current=await this.#read(true);
      check(current.library.libraryId===libraryId,'wrong_library');
      const {file,record}=await this.#record('documents',libraryId);
      const next=await update({current,mcp:structuredClone(record.mcp||null)});
      check(next&&typeof next==='object'&&!Array.isArray(next),'invalid_internal_record');
      record.mcp=next;
      check(Buffer.byteLength(JSON.stringify(record))<=2*1024*1024,'mcp_history_full');
      await atomic(file,record);
      markPublishing();
      return structuredClone(next);
    },'documents'));
  }

  async #publish(current,data,markPublishing,beforePublish) {
    const lib=Content.unpack(data);
    const ids=new Set(lib.maps.map(m=>m.id));
    const reserved=new Set((await readdir(this.dir)).map(name=>name.toLowerCase()));
    const writes=[];
    for (const map of lib.maps) {
      const prev=current.files.get(map.id);
      if (prev && isDeepStrictEqual(prev.map,map)) continue;
      const file=this.#name(map,prev);
      const target=path.join(this.dir,file);
      const same=prev && !path.relative(path.join(this.dir,prev.name),target);
      if (!same && reserved.has(file.toLowerCase())) throw Error('name collision');
      reserved.add(file.toLowerCase());
      writes.push({target,prev,map});
    }
    await directory(this.trash);
    const recovery=path.join(this.metaDir,'before-save.zhijian.json');
    // Recheck before rotating the last good backup. Never touch it on retries
    // after a partial transaction: writing.lock remains in that case.
    if ((await this.#read()).diskVersion!==current.diskVersion) return null;
    if (data.minEditor===Core.LEVEL_EDITOR && current.library.minEditor!==Core.LEVEL_EDITOR) {
      await protectRc4(this.dir,current,'documents');
      if ((await this.#read()).diskVersion!==current.diskVersion) return null;
    }
    await atomic(recovery,current.library);
    if (!isDeepStrictEqual(await parse(recovery),current.library)) throw Error('invalid backup');
    if ((await this.#read()).diskVersion!==current.diskVersion) return null;
    // Internal guards run after the verified backup and immediately before
    // map publication. They can reject stale authorization or active input.
    await beforePublish?.();
    markPublishing();
    const retired=[];
    const capture=async (file,hash)=>{
      const held=path.join(this.metaDir,'.'+randomUUID()+'.prior');
      await isolate(file,held,hash);
      retired.push({held,hash});
    };
    for (const {target,prev,map} of writes) {
      const temp=await stage(target,Core.fileMap(map));
      if (prev) await capture(path.join(this.dir,prev.name),prev.hash);
      await install(temp,target);
    }
    for (const [id,{name,hash}] of current.files) {
      if (!ids.has(id)) await isolate(path.join(this.dir,name),path.join(this.trash,randomUUID()+'__'+name),hash);
    }
    const temp=await stage(this.meta,this.#metadata(lib,randomUUID()));
    await capture(this.meta,current.metaHash);
    await install(temp,this.meta);
    const saved=await this.#read();
    if (!isDeepStrictEqual(Content.unpack(saved.library),lib)) throw Error('disk contents diverged');
    for (const {held,hash} of retired) {
      if (digest(await bytes(held))!==hash) throw Error('original changed during save');
      await unlink(held);
    }
    return saved.diskVersion;
  }
}
