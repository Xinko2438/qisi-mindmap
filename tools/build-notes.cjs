'use strict';
// Local and portable pages embed the same network-free editor and license text.
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const root = path.resolve(__dirname,'..');
const notes = 'v2/web-experience/note-markdown';
const bundle = esbuild.buildSync({
  absWorkingDir:root, entryPoints:[notes+'/cm6-live-entry.js'], platform:'browser',
  format:'iife', bundle:true, target:'es2020', charset:'utf8', minify:true,
  metafile:true, write:false
});
const notices = new Map();
for (const name of Object.keys(bundle.metafile.inputs)) {
  if (!name.startsWith('node_modules/')) continue;
  let dir = path.dirname(path.resolve(root,name));
  while (!fs.existsSync(path.join(dir,'LICENSE'))) {
    if (dir===root || dir===path.dirname(dir)) throw Error('No package license for '+name);
    dir=path.dirname(dir);
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(dir,'package.json'),'utf8'));
  const license = fs.readFileSync(path.join(dir,'LICENSE'),'utf8').replace(/\r\n/g,'\n').trim();
  const packages = notices.get(license) || new Set();
  packages.add(pkg.name+'@'+pkg.version);
  notices.set(license,packages);
}
const header = [...notices].map(([license,list])=>[...list].sort().join(', ')+'\n'+license);
header.push(fs.readFileSync(path.join(root,notes,'NOTICE.txt'),'utf8').trim());
const text = '/*!\n'+header.join('\n\n').replace(/\*\//g,'* /')+'\n*/\n'+bundle.outputFiles[0].text;
fs.writeFileSync(path.join(root,notes,'cm6-live-bundle.min.js'),text);
console.log('Built the offline Markdown editor with bundled notices.');
