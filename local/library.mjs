// One file per map, plus the library's shared data. No browser profile is needed
// to move a saved library. All callers serialize reads and writes through run().
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, readdir, lstat, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import Core from '../src/core.js';
import Content from '../src/content-core.js';
import Inline from '../src/inline-core.js';
import Visual from '../src/visual-core.js';
import Graphics from '../src/graphics.js';
import Relations from '../src/relations-core.js';
import EditorTools from '../v2/editor-tools-core.js';
import Media from '../v2/media-core.js';
import RichText from '../v2/web-experience/text-model/rich-text-core.js';

// The headless validator needs the same extension registry and order as the
// bundled editor. Otherwise valid styled maps fail before the first render.
EditorTools.install(Core,Visual,Graphics,Relations);
Media.install(Core,Content,Inline);
RichText.install();

export const maxBytes = 24 * 1024 * 1024;
export const editor = new URL('../qisi.html', import.meta.url);
const seedTag = '<script id="seed" type="application/json">';
const bridge = await readFile(new URL('bridge.js', import.meta.url), 'utf8');
const digest = text => createHash('sha256').update(text).digest('hex');
const json = value => JSON.stringify(value).replaceAll('<', '\\u003c');

export function render(html, { library, diskVersion }) {
  const index = html.indexOf(seedTag);
  const end = html.indexOf('</script>', index + seedTag.length);
  if (index < 0 || end < 0) throw Error('missing seed');
  const mount = '<script>/* 枝间 workbench: local-first, no external scripts or network requests. */';
  const table = 'const drafts=new Map();let sourceTimer=null;';
  const limit = 'if(text.length>4000000)';
  for (const marker of [mount, table, limit]) {
    if (html.split(marker).length !== 2) throw Error('incompatible editor');
  }
  // Patch only the trusted template, never text inside a user's seed.
  const tail = html.slice(end + '</script>'.length)
    .replace(limit, 'if(text.length>25165824)')
    .replace(table, table + 'window.__qisiTableDrafts?.(drafts);')
    .replace(mount, '<script>document.currentScript.remove();window.__qisiConnect();</script>' + mount);
  const state = { libraryText: JSON.stringify(library), diskVersion };
  return html.slice(0, index) + seedTag + json({...library,revision:'',writer:'',updatedAt:''}) + '</script>\n'
    + '<script id="qisi-disk-state" type="application/json">' + json(state) + '</script>\n'
    + '<script id="qisi-disk-bridge">' + bridge + '</script>\n' + tail;
}

async function stat(file) {
  try { return await lstat(file); }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
}

async function directory(dir) {
  await mkdir(dir, {recursive:true, mode:0o700});
  if (!(await lstat(dir)).isDirectory()) throw Error('invalid directory');
}

async function parse(file) {
  const info = await lstat(file);
  if (!info.isFile() || info.size > maxBytes * 2) throw Error('invalid file');
  return JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/, ''));
}

async function atomic(file, data) {
  const temp = path.join(path.dirname(file), '.' + randomUUID() + '.tmp');
  await writeFile(temp, JSON.stringify(data, null, 2) + '\n', {flag:'wx',mode:0o600});
  try { await rename(temp,file); }
  catch (e) { await unlink(temp).catch(()=>{}); throw e; }
}

export class Library {
  #queue = Promise.resolve();

  constructor(mapsDir) {
    this.dir = path.resolve(mapsDir);
    this.metaDir = path.join(this.dir, '_meta');
    this.meta = path.join(this.metaDir, 'library-meta.json');
    this.trash = path.join(this.dir, '_trash');
  }

  #run(fn) {
    const next = this.#queue.then(fn, fn);
    this.#queue = next.then(()=>{},()=>{});
    return next;
  }

  async #read() {
    for (const dir of [this.dir,this.metaDir]) {
      if (!(await lstat(dir)).isDirectory()) throw Error('invalid directory');
    }
    const meta = await parse(this.meta);
    if (meta.format !== 'zhijian' || meta.version !== 1 || !Array.isArray(meta.mapOrder)
        || !/^[a-zA-Z0-9_-]{1,100}$/.test(meta.libraryId || '')) throw Error('invalid metadata');
    const names = (await readdir(this.dir)).filter(n=>n.endsWith('.qisi.json')).sort();
    if (!names.length || names.length > Core.LIMITS.maps) throw Error('invalid map count');
    const files = new Map();
    for (const name of names) {
      const map = await parse(path.join(this.dir,name));
      if (files.has(map.id)) throw Error('duplicate map');
      files.set(map.id,{name,map});
    }
    const order = new Set([...meta.mapOrder, ...files.keys()]);
    const maps = [...order].filter(id=>files.has(id)).map(id=>files.get(id).map);
    const {schemaVersion,mapOrder,...shared} = meta;
    const library = Content.pack({...shared,maps});
    Core.validateLibrary(library);
    if (Buffer.byteLength(JSON.stringify(library)) > maxBytes) throw Error('library too large');
    const diskVersion = digest(JSON.stringify([meta,[...files.values()]]));
    return {diskVersion, library, files};
  }

  async #withWriter(fn) {
    // A second process on another port must not pass a stale version check.
    await directory(this.metaDir);
    const lock = path.join(this.metaDir, 'writing.lock');
    await writeFile(lock, String(process.pid), {flag:'wx',mode:0o600});
    let publishing = false;
    try {
      const result = await fn(() => { publishing = true; });
      publishing = false;
      return result;
    } finally {
      // The backup is the last complete version. Never overwrite it on retry
      // when an earlier write stopped between two map files.
      if (!publishing) await unlink(lock);
    }
  }

  async init() {
    return this.#run(async () => {
      await directory(this.dir);
      await directory(this.metaDir);
      await directory(this.trash);
      if (await stat(path.join(this.metaDir,'writing.lock'))) throw Error('check incomplete save');
      if (!await stat(this.meta)) {
        await this.#withWriter(async () => {
          if (await stat(this.meta)) return;
          const names = await readdir(this.dir);
          const maps = [];
          for (const name of names.filter(n=>n.endsWith('.qisi.json')).sort()) {
            maps.push(await parse(path.join(this.dir,name)));
          }
          const html = await readFile(editor,'utf8');
          if (!html.includes(seedTag)) throw Error('missing seed');
          const start = html.indexOf(seedTag) + seedTag.length;
          const seed = JSON.parse(html.slice(start,html.indexOf('</script>',start)));
          seed.libraryId = 'qisi-' + randomUUID();
          seed.revision = randomUUID();
          if (maps.length) {
            seed.maps = maps;
            seed.activeId = maps[0].id;
          }
          Core.validateLibrary(seed);
          if (!maps.length) {
            for (const map of seed.maps) await atomic(path.join(this.dir,'map-'+map.id+'.qisi.json'),map);
          }
          await this.#writeMeta(seed);
        });
      }
      return this.#read();
    });
  }

  async #writeMeta(lib) {
    const {maps,format,version,libraryId,minEditor,activeId,docs,templates,snapshots,writer,revision,updatedAt} = lib;
    await atomic(this.meta, {schemaVersion:'qisi.library-meta.v1',format,version,libraryId,minEditor,
      activeId,mapOrder:maps.map(m=>m.id),docs,templates,snapshots,revision,writer,updatedAt});
  }

  read() {
    return this.#run(async () => {
      if (await stat(path.join(this.metaDir,'writing.lock'))) throw Error('check incomplete save');
      return this.#read();
    });
  }

  save(data,expected) {
    return this.#run(() => this.#withWriter(async markPublishing => {
      const current = await this.#read();
      if (!expected || current.diskVersion !== expected) return null;
      if (data.libraryId !== current.library.libraryId || !data.maps?.some(m=>m.id===data.activeId)) {
        throw Error('wrong library');
      }
      Core.validateLibrary(data);
      const lib = Content.unpack(data);
      const ids = new Set(lib.maps.map(m=>m.id));
      const writes = [];
      const reserved = new Set((await readdir(this.dir)).map(name=>name.toLowerCase()));
      for (const map of lib.maps) {
        const prev = current.files.get(map.id);
        if (prev && JSON.stringify(prev.map) === JSON.stringify(map)) continue;
        // Stable filenames: renaming a topic never unlinks another map.
        const file = prev?.name ?? 'map-' + map.id + '.qisi.json';
        if (!prev && reserved.has(file.toLowerCase())) throw Error('name collision');
        reserved.add(file.toLowerCase());
        writes.push([path.join(this.dir,file),map]);
      }
      await directory(this.trash);
      // A failed multi-file update must leave a complete, importable before-image.
      // A power loss leaves writing.lock in place until the user checks the backup.
      const recovery = path.join(this.metaDir, 'before-save.zhijian.json');
      await atomic(recovery,current.library);
      if ((await this.#read()).diskVersion !== expected) return null;
      markPublishing();
      for (const [file,map] of writes) await atomic(file,map);
      for (const [id,{name}] of current.files) {
        if (!ids.has(id)) await rename(path.join(this.dir,name),path.join(this.trash,randomUUID()+'.qisi.json'));
      }
      await this.#writeMeta(lib);
      const saved = await this.#read();
      if (!isDeepStrictEqual(Content.unpack(saved.library), lib)) {
        throw Error('disk contents diverged');
      }
      return {ok:true,diskVersion:saved.diskVersion,mapCount:saved.library.maps.length};
    }));
  }
}
