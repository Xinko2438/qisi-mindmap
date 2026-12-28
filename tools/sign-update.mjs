// Release-time only. The signing key is never distributed with the app.
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {assetName,pack,unpack,hash} from '../local/update-format.mjs';

const root=await fs.realpath(fileURLToPath(new URL('../',import.meta.url)));
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true}).trim();
if (!process.env.QISI_SIGNING_KEY) throw Error('Set QISI_SIGNING_KEY to an external Ed25519 key file.');
const key=await fs.realpath(process.env.QISI_SIGNING_KEY);
if (!path.relative(root,key).startsWith('..'+path.sep) && !path.isAbsolute(path.relative(root,key)))
  throw Error('Keep the key outside the checkout');
if (git('status','--porcelain')) throw Error('Commit the exact release first.');
const expected=JSON.parse(await fs.readFile(path.join(root,'package.json'),'utf8')).version;
const commit=git('rev-parse','HEAD');
const bytes=await pack(root,await fs.readFile(key),commit);
const release=unpack(bytes,expected);
if (release.commit!==commit || git('status','--porcelain') || git('rev-parse','HEAD')!==commit)
  throw Error('Source changed during packaging');
const dest=path.join(root,'dist','v'+expected);
await fs.mkdir(dest,{recursive:true});
await fs.writeFile(path.join(dest,assetName),bytes,{flag:'wx'});
console.log('Attach to GitHub Release v'+expected,assetName,hash(bytes));
