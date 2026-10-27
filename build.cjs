'use strict';
const fs=require('node:fs'),path=require('node:path');
const {render}=require('./v2/build.cjs');
const dest=path.join(__dirname,'qisi.html'), html=render();
const args=process.argv.slice(2);
if(args.some(x=>x!=='--force'))throw Error('Unknown option. Use --force to replace an existing different qisi.html.');
if(fs.existsSync(dest)&&fs.readFileSync(dest,'utf8')!==html&&!args.includes('--force'))throw Error('qisi.html differs from the generated output; preserve it or rerun with --force.');
fs.writeFileSync(dest,html);
console.log('Built '+dest);
