import path from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify, isDeepStrictEqual } from 'node:util';
import { lstat, mkdir, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { assetName, assetLimit, files, hostFiles, hash, newer, publicKey, snapshot, unpack, valid, validateApp } from './update-format.mjs';

const source = 'Xinko2438/qisi-mindmap';
const api = 'https://api.github.com/repos/'+source+'/releases/';
const shell = await readFile(new URL('update-ui.js',import.meta.url),'utf8');
const exec = promisify(execFile);
const fail = reason => { throw Object.assign(new Error(reason),{reason}); };
const random = () => randomUUID().replaceAll('-','');
const cleanText = s => typeof s==='string' ? s.slice(0,1500) : '';

async function download(url,limit) {
  const signal=AbortSignal.timeout(30000);
  for(let i=0;i<5;i++) {
    const target=new URL(url);
    if (target.protocol!=='https:' || target.username || target.password || target.port ||
        !['api.github.com','github.com','release-assets.githubusercontent.com','objects.githubusercontent.com'].includes(target.hostname))
      fail('untrusted');
    const r=await fetch(target,{redirect:'manual',signal,headers:{'User-Agent':'Qisi-Desktop-Updater',Accept:'application/json'}});
    if ([301,302,303,307,308].includes(r.status) && r.headers.has('location')) {
      await r.body?.cancel();
      url=new URL(r.headers.get('location'),target);
      continue;
    }
    if (r.status===404) fail('missing');
    if (!r.ok) fail('offline');
    if (Number(r.headers.get('content-length'))>limit) fail('invalid');
    const chunks=[];let size=0;
    for await (const chunk of r.body) {
      size+=chunk.length;
      if(size>limit) fail('invalid');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
  fail('invalid');
}

export const github = {
  async release(version) {
    const route=version ? 'tags/v'+version : 'latest';
    const info=JSON.parse((await download(api+route,512*1024)).toString());
    const tag=info.tag_name;
    if (info.draft || info.prerelease || typeof tag!=='string' || !tag.startsWith('v') ||
        !valid(tag.slice(1)) || (version && tag!=='v'+version)) fail('invalid');
    const file=info.assets?.find(f=>f.name===assetName && f.state==='uploaded');
    const url='https://github.com/'+source+'/releases/download/'+tag+'/'+assetName;
    const available=file && file.browser_download_url===url && file.size>0 && file.size<=assetLimit &&
      /^sha256:[a-f0-9]{64}$/.test(file.digest);
    return {version:tag.slice(1),notes:cleanText(info.body),asset:available ? {url,size:file.size,digest:file.digest} : null};
  },
  async fetchAsset({asset}) {
    if (!asset) fail('incompatible');
    const bytes=await download(asset.url,assetLimit);
    if (bytes.length!==asset.size || 'sha256:'+hash(bytes)!==asset.digest) fail('invalid');
    return bytes;
  }
};

async function exists(file) {
  try {await lstat(file);return true;}
  catch (e) {if(e.code!=='ENOENT')throw e;return false;}
}

async function safeDir(dir) {
  await mkdir(dir,{recursive:true,mode:0o700});
  if (!(await lstat(dir)).isDirectory() || await realpath(dir)!==dir) fail('unsafe');
}
async function atomic(file,value) {
  const tmp=path.join(path.dirname(file),'.'+random()+'.tmp');
  await writeFile(tmp,value,{mode:0o600,flag:'wx'});
  await rename(tmp,file);
}
async function sourceState(root) {
  if (!await exists(path.join(root,'.git'))) return 'portable';
  const git = async (...args)=>(await exec('git',['--no-optional-locks','-C',root,...args],
    {windowsHide:true,timeout:7000})).stdout.trim();
  try {
    const head=await git('rev-parse','HEAD');
    if (await git('status','--porcelain','--untracked-files=all')) return 'modified';
    return head;
  } catch { return 'unknown'; }
}

async function fingerprint(root) {
  const app=await snapshot(root);
  const host=hash(JSON.stringify(await snapshot(root,hostFiles)));
  const git=await sourceState(root);
  return {version:validateApp(app),app:hash(JSON.stringify(app)),host,git};
}

// The native host stays running. A trial has no authority to replace the
// current version until its own page has mounted and acknowledged the canvas.
export class Updates {
  #feed; #key; #root; #dir; #start; #initial; #clientKey=random();
  #cache; #checking; #offer; #trial; #switching=false; #writers=0;
  #selected=null; #readOnly=false; #rolledBack=false; #committing=false;
  constructor({base,load,channel='portable',storage,feed=github,key=publicKey,
               root=fileURLToPath(new URL('../',import.meta.url))}) {
    this.#root=path.resolve(root);
    this.#dir=storage || path.join(homedir(),'.qisi-updates',hash(channel+'\n'+this.#root).slice(0,24));
    this.#start=load;
    this.#feed=feed;
    this.#key=key;
    this.active=base;
    this.version=base.version;
  }

  async init() {
    // Unpublished builds may run locally but must never follow a release
    // pointer or query the feed. Stable package validation remains strict.
    if (!valid(this.version)) { this.#readOnly=true; return this; }
    try {
      this.#initial=await fingerprint(this.#root);
      if (this.#initial.version!==this.version || this.#initial.git==='modified' || this.#initial.git==='unknown') this.#readOnly=true;
      if (this.#readOnly || !await exists(this.#pointer)) return this;
      if (await realpath(this.#dir)!==this.#dir) fail('unsafe');
      const saved=JSON.parse(await readFile(this.#pointer,'utf8'));
      if (!isDeepStrictEqual(saved.base,this.#initial)) { this.#readOnly=true;return this; }
      for (const ref of [saved.current,saved.previous]) {
        if (!ref || !newer(ref.version,this.#initial.version)) continue;
        try {
          const app=await this.#load(ref);
          this.#selected=ref;
          this.active=app;
          this.version=ref.version;
          return this;
        } catch { this.#rolledBack=true; }
      }
    } catch { this.#readOnly=true; }
    return this;
  }

  get #pointer(){return path.join(this.#dir,'active.json');}
  get #local(){return this.#readOnly || this.#initial?.git!=='portable';}
  #verify(bytes,version) {
    let payload;
    try { payload=unpack(bytes,version,this.#key); }
    catch {fail('untrusted');}
    if (payload.host!==this.#initial.host) fail('incompatible');
    return payload;
  }
  async #guard() {
    if (this.#readOnly || !isDeepStrictEqual(this.#initial,await fingerprint(this.#root))) fail('protected');
    if (this.#selected) {
      const {dir,app}=await this.#verifyRef(this.#selected);
      if (!isDeepStrictEqual(await snapshot(dir),app)) fail('protected');
    }
  }
  async #verifyRef(ref) {
    if(!/^[a-f0-9]{32}$/.test(ref.id) || !valid(ref.version)) fail('unsafe');
    const dir=path.join(this.#dir,ref.id);
    if (await realpath(dir)!==dir) fail('unsafe');
    const file=path.join(dir,assetName);
    const st=await lstat(file);
    if(!st.isFile() || st.size>assetLimit) fail('invalid');
    const bytes=await readFile(file);
    if(hash(bytes)!==ref.digest) fail('untrusted');
    return {dir,app:this.#verify(bytes,ref.version).app};
  }
  async #load(ref) {
    const {dir,app}=await this.#verifyRef(ref);
    if (!isDeepStrictEqual(await snapshot(dir),app)) fail('untrusted');
    const mod=await import(pathToFileURL(path.join(dir,'local/library.mjs')).href);
    const runtime=await this.#start(mod,app['qisi.html'],ref.version,dir);
    const data=await runtime.store.read();
    const current=await this.active.store.read();
    if (current.diskVersion!==data.diskVersion || !isDeepStrictEqual(current.library,data.library)) fail('incompatible');
    mod.render(runtime.html,data);
    return runtime;
  }
  async #publishedBase() {
    const info=await this.#feed.release(this.#initial.version);
    if (!info.asset) fail('protected');
    const known=this.#verify(await this.#feed.fetchAsset(info),this.#initial.version);
    if (this.#initial.host!==known.host || hash(JSON.stringify(known.app))!==this.#initial.app ||
        (this.#local && known.commit!==this.#initial.git)) fail('protected');
  }

  async check(manual=false) {
    if (!valid(this.version)) return {current:this.version,local:true,status:'protected'};
    if(this.#checking) return this.#checking;
    if(this.#cache && Date.now()-this.#cache.at<(manual?10000:21600000))return this.#cache.result;
    this.#offer=null;
    this.#checking=(async()=>{
      const result={current:this.version,local:this.#local,rolledBack:this.#rolledBack};
      try {
        const latest=await this.#feed.release();
        if (!valid(latest.version)) fail('invalid');
        result.latest=latest.version;
        if (!newer(latest.version,this.version)) {
          result.status=latest.version===this.version?'current':'ahead';
        } else {
          result.notes=latest.notes;
          await this.#guard();
          if (!latest.asset) fail('incompatible');
          if (!this.#selected) await this.#publishedBase();
          this.#offer=latest;
          result.status='available';
        }
      } catch (e) {
        result.status=e.reason==='missing'?'protected':e.reason||'offline';
      }
      if (this.version!==result.current) fail('stale');
      this.#cache={at:Date.now(),result};
      return result;
    })();
    try{return await this.#checking;} finally{this.#checking=null;}
  }
  async stage(version) {
    if (this.#switching || this.#writers || (this.#trial && this.#trial.until>Date.now())) fail('busy');
    if (!this.#offer || version!==this.#offer.version || !newer(version,this.version)) fail('stale');
    this.#switching=true;
    try {
      await this.#guard();
      const latest=await this.#feed.release();
      if (!latest.asset || version!==latest.version || latest.asset.digest!==this.#offer.asset.digest) fail('stale');
      if (!this.#selected) await this.#publishedBase();
      const bytes=await this.#feed.fetchAsset(latest);
      const {app}=this.#verify(bytes,version);
      await this.#guard();
      await safeDir(this.#dir);
      const ref={id:random(),version,digest:hash(bytes)};
      const dir=path.join(this.#dir,ref.id);
      await mkdir(dir,{mode:0o700});
      for(const name of files) {
        const file=path.join(dir,name);
        await safeDir(path.dirname(file));
        await writeFile(file,app[name],{flag:'wx',mode:0o600});
      }
      await writeFile(path.join(dir,assetName),bytes,{flag:'wx',mode:0o600});
      const runtime=await this.#load(ref);
      this.#trial={ref,runtime,token:random(),until:Date.now()+90000};
      return {trial:this.#trial.token,version};
    } finally {this.#switching=false;}
  }

  async confirm(token) {
    const trial=this.#trial;
    if (!trial || !token || token!==trial.token || !trial.loaded || trial.until<Date.now() ||
        !newer(trial.ref.version,this.version)) fail('stale');
    if (this.#switching || this.#writers) fail('busy');
    this.#switching=this.#committing=true;
    try {
      await this.#guard();
      const runtime=await this.#load(trial.ref);
      await this.#guard();
      if (this.#trial!==trial || trial.until<Date.now()) fail('stale');
      await atomic(this.#pointer,JSON.stringify({base:this.#initial,current:trial.ref,previous:this.#selected}));
      this.active=runtime;
      this.#selected=trial.ref;
      this.version=trial.ref.version;
      this.#trial=null;
      this.#cache=this.#offer=null;
      this.#rolledBack=false;
      return {current:this.version};
    } finally {this.#switching=this.#committing=false;}
  }

  async write(client,run) {
    if (this.#committing || (client && client!==this.version) || (!client && this.#selected)) fail('stale');
    this.#writers++;
    try {return await run(this.active);}
    finally {this.#writers--;}
  }

  async page(token,decorate) {
    const trial=token && this.#trial?.token===token && this.#trial.until>Date.now()?this.#trial:null;
    const active=trial ? trial.runtime : this.active;
    const data=await active.store.read();
    const template=active.html;
    const context={version:active.version,key:this.#clientKey,local:this.#local,trial:trial?.token||'',rolledBack:this.#rolledBack};
    // This bootstrap is independent of editor scripts. It also owns the trial
    // timer, so a parse error in the new editor can still return to the old one.
    const boot='<script id="qisi-updater">('+shell+')('+JSON.stringify(context)+');</script>';
    const html=template.replace('</head>',()=>boot+'</head>');
    const page=decorate ? decorate(active.mod,html,data) : active.mod.render(html,data);
    if (trial) trial.loaded=true;
    return page;
  }

  async request(headers,action) {
    if (headers['x-qisi-update-key']!==this.#clientKey) return [403,{error:'forbidden'}];
    if (headers['x-qisi-client']!==this.version && action!=='confirm') return [409,{error:'stale'}];
    try {
      if (action==='check') return [200,await this.check(headers['x-qisi-manual']==='1')];
      if (action==='install') return [200,await this.stage(headers['x-qisi-target'])];
      if (action==='confirm') return [200,await this.confirm(headers['x-qisi-trial'])];
      if (action==='cancel' && this.#trial && this.#trial.token===headers['x-qisi-trial']) {
        this.#trial=null;
        return [200,{cancelled:true}];
      }
      return [404,{error:'not_found'}];
    } catch(e) {
      return [409,{error:e.reason||'failed'}];
    }
  }
}
