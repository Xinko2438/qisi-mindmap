'use strict';
// Never walk the data directory or package arbitrary untracked files.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');
const cwd = path.resolve(__dirname,'..');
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
