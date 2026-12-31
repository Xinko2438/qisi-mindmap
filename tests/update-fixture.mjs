import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {generateKeyPairSync} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {files,hostFiles,hash,pack} from '../local/update-format.mjs';

export async function fixture({candidate=false}={}) {
  const src=fileURLToPath(new URL('../',import.meta.url));
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'qisi-upgrade-'));
  const root=path.join(dir,'program'), storage=path.join(dir,'releases'), dataDir=path.join(dir,'my documents');
  for(const name of [...files,...hostFiles]) {
    const file=path.join(root,name);
    await fs.mkdir(path.dirname(file),{recursive:true});
    await fs.copyFile(path.join(src,name),file);
  }
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  // The release feed only accepts stable versions. Model that channel in the
  // disposable installation, and run the protected RC case separately.
  const manifest=path.join(root,'package.json');
  const pkg=JSON.parse(await fs.readFile(manifest,'utf8'));
  const stable=pkg.version.replace(/-rc\.\d+$/,'');
  const current=candidate?(pkg.version===stable?stable+'-rc.1':pkg.version):stable;
  if(current!==pkg.version)await fs.writeFile(manifest,JSON.stringify({...pkg,version:current},null,2)+'\n');
  // Both the host and editor must read the same test install's version.
  const {start}=await import(pathToFileURL(path.join(root,'local','server.mjs')).href);
  const versions=new Map();
  const issue=async(version,change,signer=privateKey)=>{
    const target=path.join(dir,'build-'+version);
    await fs.cp(root,target,{recursive:true});
    const pkg=JSON.parse(await fs.readFile(path.join(target,'package.json'),'utf8'));
    await fs.writeFile(path.join(target,'package.json'),JSON.stringify({...pkg,version},null,2)+'\n');
    if (version===current) await fs.copyFile(path.join(root,'package.json'),path.join(target,'package.json'));
    if (change) await change(target);
    const bytes=await pack(target,signer,'a'.repeat(40));
    versions.set(version,{bytes,version,asset:{size:bytes.length,digest:'sha256:'+hash(bytes)}});
  };
  if(!candidate)await issue(current);
  await issue('20.0.0',async target=>{
    const file=path.join(target,'qisi.html');
    const html=await fs.readFile(file,'utf8');
    await fs.writeFile(file,html.replace('<body class="qisi-v2">','<body class="qisi-v2" data-upgrade-proof="20">'));
  });
  const feed={
    version:'20.0.0',
    async release(version) {
      if (this.offline) throw Error('offline');
      const item=versions.get(version||this.version);
      if (!item) return {version:version||this.version,asset:null};
      return {version:item.version,asset:item.asset,notes:'Synthetic upgrade'};
    },
    async fetchAsset(info) {
      if(info.version===this.version && this.gate) await this.gate;
      return versions.get(info.version).bytes;
    }
  };
  const options={root,storage,key:publicKey,feed};
  const launch=()=>start({port:0,dataDir,updates:options});
  return {dir,root,storage,dataDir,feed,versions,issue,options,launch,current};
}
