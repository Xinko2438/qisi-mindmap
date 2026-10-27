const {test}=require('node:test'); const assert=require('node:assert/strict'); const fs=require('node:fs'); const path=require('node:path');
const root=__dirname;
test('candidate build is self-contained and contains only neutral example',()=>{
 const html=fs.readFileSync(path.join(root,'qisi.html'),'utf8');
 assert.ok(html.includes('栖思')); assert.ok(!html.includes('AI 视频制作生态')); assert.ok(!html.includes('qisi-ecosystem-import')); assert.ok(!html.includes('旧版个人资料'));  assert.ok(!/<script[^>]+src=/i.test(html)); assert.ok(!/[A-Z]:\\\\(?:Users|windows_ext)\\\\/i.test(html));
});
test('candidate does not ship personal seed or migration content',()=>{
 for(const f of ['src/seed.json','v2/assets/ai-video-ecosystem.json','v2/assets/legacy-mint-preset.json','v2/assets/legacy-cream-preset.json']) assert.equal(fs.existsSync(path.join(root,f)),false,f);
});



test('build writes to project root regardless of calling directory',()=>{
 const os=require('node:os'),cp=require('node:child_process');const dir=fs.mkdtempSync(path.join(os.tmpdir(),'qisi-build-check-'));const stray=path.join(dir,'qisi.html');
 try {const r=cp.spawnSync(process.execPath,[path.join(root,'build.cjs')],{cwd:dir,encoding:'utf8'});assert.equal(r.status,0,r.stderr);assert.equal(fs.existsSync(stray),false,'must not write into caller directory');assert.equal(fs.existsSync(path.join(root,'qisi.html')),true);} finally {if(fs.existsSync(stray))fs.unlinkSync(stray);fs.rmdirSync(dir);}
});
test('candidate renderer excludes original workstation release machinery',()=>{
 const s=fs.readFileSync(path.join(root,'v2/build.cjs'),'utf8');
 assert.doesNotMatch(s,/evidence\/build\.json|classic-baseline\.json|candidate-verification\.json|retired-entries\.json/);
 assert.doesNotMatch(s,/if\s*\(require\.main\s*===\s*module\)\s*build\(\)/);
});
test('public repository declares approved MIT and stays private to npm',()=>{
 const p=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));assert.equal(p.private,true);assert.equal(p.license,'MIT');assert.ok(p.scripts.build);assert.ok(p.scripts.test);
 const lic=fs.readFileSync(path.join(root,'LICENSE'),'utf8');assert.match(lic,/MIT License/);assert.match(lic,/Copyright \(c\) 2026 Manson2438/);
 const readme=fs.readFileSync(path.join(root,'README.md'),'utf8');assert.doesNotMatch(readme,/未经批准不得公开|尚未指定许可证/);assert.match(readme,/MIT/);
});
test('build refuses to overwrite unrelated output without explicit force',()=>{
 const os=require('node:os'),cp=require('node:child_process');const dir=fs.mkdtempSync(path.join(os.tmpdir(),'qisi-overwrite-'));const sub=path.join(dir,'v2');fs.mkdirSync(sub);const b=path.join(dir,'build.cjs'),f=path.join(sub,'build.cjs'),out=path.join(dir,'qisi.html');
 try {fs.copyFileSync(path.join(root,'build.cjs'),b);fs.writeFileSync(f,"module.exports.render=()=>'<html>candidate</html>';\n");fs.writeFileSync(out,'KEEP_USER_DATA');const r=cp.spawnSync(process.execPath,[b],{cwd:dir,encoding:'utf8'});assert.notEqual(r.status,0,'must fail closed');assert.equal(fs.readFileSync(out,'utf8'),'KEEP_USER_DATA');const forced=cp.spawnSync(process.execPath,[b,'--force'],{cwd:dir,encoding:'utf8'});assert.equal(forced.status,0,forced.stderr);assert.equal(fs.readFileSync(out,'utf8'),'<html>candidate</html>');}finally{for(const fpath of [out,f,b])if(fs.existsSync(fpath))fs.unlinkSync(fpath);fs.rmdirSync(sub);fs.rmdirSync(dir);}
});
test('pipeline does not expose a verifier that requires private historical files',()=>{
 const pipeline=require('./v2/web-experience/pipeline.cjs');assert.equal(typeof pipeline.patch,'function');assert.equal('assertVerified' in pipeline,false);assert.doesNotMatch(fs.readFileSync(path.join(root,'v2/web-experience/pipeline.cjs'),'utf8'),/candidate-acceptance\.json|require\(['"]\.\/verify\.cjs/);
});
