// Portable signed application payload. Paths come from this fixed contract, never a URL or archive.
import { createHash, createPublicKey, sign, verify } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { readFile, lstat, realpath } from 'node:fs/promises';
import path from 'node:path';

export const assetName = 'Qisi-update-host-v3.json';
export const assetLimit = 8 * 1024 * 1024;
export const publicKey = createPublicKey({
  key:Buffer.from('MCowBQYDK2VwAyEANkIKAZ/5iQgcWm8FyqeWUkUJoeNq6BqxQqdkjOkg0SM=','base64'), format:'der', type:'spki'
});
export const files = [
  'local/mcp/ui.js',
  'package.json','qisi.html','local/bridge.js','local/library.mjs','local/model.cjs','local/scope.mjs','local/transport.js','local/compat.mjs','local/recover-catalog.mjs',
  'src/core.js','src/relations-core.js','src/content-core.js','src/inline-core.js',
  'src/visual-core.js','v2/level-styles-core.js','src/graphics.js','src/preview-core.js','v2/editor-tools-core.js',
  'v2/media-core.js','v2/web-experience/text-model/rich-text-core.js'
];
// The small loader, HTTP host, OS launcher and Node runtime stay installed.
// Changes to their protocol must use a new format and a full installer.
export const hostFiles = ['local/server.mjs','local/start.mjs','local/updates.mjs',
  'local/mcp/control.mjs','local/mcp/stdio.mjs',
  'local/update-format.mjs','local/update-ui.js','Start-Qisi.cmd','tools/windows-runtime.ps1'];
const format='qisi-application-v3';
export const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export function valid(v) {
  return typeof v==='string' && /^(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})$/.test(v);
}
export function newer(a,b) {
  if (!valid(a) || !valid(b)) return false;
  const x=a.split('.').map(Number),y=b.split('.').map(Number);
  for(let i=0;i<3;i++) if(x[i]!==y[i]) return x[i]>y[i];
  return false;
}
export async function snapshot(dir,names=files) {
  const result={};
  for(const name of names) {
    const file=path.join(dir,name);
    const st=await lstat(file);
    if(!st.isFile() || st.size>assetLimit || await realpath(file)!==file) throw Error('unsafe input');
    result[name]=await readFile(file,'utf8');
  }
  return result;
}
export function validateApp(app) {
  if (!app || Object.keys(app).length!==files.length ||
      files.some(name=>typeof app[name]!=='string'||!app[name])) throw Error('invalid file set');
  const pkg=JSON.parse(app['package.json']);
  if(pkg.name!=='qisi-mindmap'||pkg.type!=='commonjs'||!valid(pkg.version)) throw Error('invalid version');
  const html=app['qisi.html'];
  const seed=JSON.parse(html.match(/<script id="seed" type="application\/json">([\s\S]*?)<\/script>/)?.[1]||'null');
  if(seed?.libraryId!=='qisi-public-demo'||seed.maps.length!==1||seed.maps[0].id!=='qisi-v2-demo'
    ||seed.docs.length||seed.templates.length||seed.snapshots.length||html.includes('id="qisi-disk-state"')) throw Error('invalid seed');
  return pkg.version;
}

export async function pack(dir,privateKey,commit) {
  const app=await snapshot(dir);
  const version=validateApp(app);
  const host=hash(JSON.stringify(await snapshot(dir,hostFiles)));
  const body=gzipSync(JSON.stringify({format,version,commit,host,app}));
  const envelope=Buffer.from(JSON.stringify({payload:body.toString('base64'),
    signature:sign(null,body,privateKey).toString('base64')}));
  if(envelope.length>assetLimit) throw Error('package too large');
  return envelope;
}

export function unpack(bytes,version,key=publicKey) {
  if(bytes.length>assetLimit || !valid(version)) throw Error('invalid package');
  const {payload,signature}=JSON.parse(bytes.toString('utf8'));
  const body=Buffer.from(payload,'base64');
  if(!verify(null,body,key,Buffer.from(signature,'base64'))) throw Error('untrusted package');
  const decoded=JSON.parse(gunzipSync(body,{maxOutputLength:32*1024*1024}).toString('utf8'));
  if(decoded.format!==format||decoded.version!==version||validateApp(decoded.app)!==version||
     !/^[0-9a-f]{40}$/.test(decoded.commit)||!/^[0-9a-f]{64}$/.test(decoded.host)) throw Error('incompatible package');
  return decoded;
}
