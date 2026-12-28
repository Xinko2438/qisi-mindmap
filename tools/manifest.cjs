'use strict';
// Never walk the data directory or package arbitrary untracked files.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');
const cwd = path.resolve(__dirname,'..');
// Only a reproducible default build belongs in the distribution. A file
// exported from a personal library may have the same name and valid HTML.
const html = fs.readFileSync(path.join(cwd,'qisi.html'),'utf8');
if (html !== require('../v2/build.cjs').render()) throw Error('Rebuild the neutral editor before packaging');
const seed = JSON.parse(html.match(/<script id="seed" type="application\/json">([\s\S]*?)<\/script>/)[1]);
if (seed.libraryId !== 'qisi-public-demo' || seed.maps.length !== 1 ||
    seed.maps[0].id !== 'qisi-v2-demo' || seed.docs.length || seed.snapshots.length || seed.templates.length ||
    html.includes('id="qisi-disk-state"') || html.includes('data-qisi-workspace>')) {
  throw Error('Unexpected library or host data in the default editor');
}
const files = execFileSync('git',['ls-files','-z'],{cwd,encoding:'utf8',windowsHide:true})
  .split('\0').filter(f=>f && f!=='FILES.sha256').sort();
const rows = files.map(file=>{
  if (/(?:^|\/)(?:maps|runtime|dist|node_modules|\.env)(?:\/|$)|\.(?:qisi\.json|zhijian\.json|exe|dll|sqlite|db|log|part)$/i.test(file))
    throw Error('Private or generated file in index: '+file);
  const digest = crypto.createHash('sha256').update(fs.readFileSync(path.join(cwd,file))).digest('hex');
  return digest+'  '+file;
});
fs.writeFileSync(path.join(cwd,'FILES.sha256'),rows.join('\n')+'\n');
console.log('Hashed '+rows.length+' tracked files.');
