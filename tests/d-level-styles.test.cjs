'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const L=require('../v2/level-styles-core.js'),V=require('../src/visual-core.js');
const fixture=JSON.parse(fs.readFileSync(path.join(__dirname,'../docs/phase-2-contract.md'),'utf8').split('```json')[1].split('```')[0]);
const pick=(obj,keys)=>Object.fromEntries(keys.map(k=>[k,obj[k]]));
test('browser and CommonJS resolve the contract example without a DOM',()=>{
 const ctx={};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../v2/level-styles-core.js'),'utf8'),ctx);
 for(const {resolveNodeStyle} of [L,ctx.QisiLevelStyles]){
  for(const [d,expected] of [[1,fixture.expectFirst],[2,fixture.expectDeeper],[17,fixture.expectDeeper]]){
   const result=resolveNodeStyle(fixture.theme,fixture.manual,d);
   assert.deepEqual(pick(result,Object.keys(expected)),expected);
   assert.deepEqual(Object.keys(result),L.fields);
  }
 }
});
test('independent roots, insertions and moves resolve by position without baking rules into nodes',()=>{
 const map={roots:['a','b'],levelStyles:fixture.theme.levelStyles};
 const node={id:'b',title:'unchanged',textRuns:[{start:0,end:1,style:{fontWeight:600}}]};
 const before=JSON.stringify({map,node});
 for(const [depth,size] of [[0,24],[1,18],[2,14],[12,14],[1,18],[0,24]]){
  const style=L.resolveNodeStyle(map,node,depth);
  assert.equal(style.fontSize,size);assert.equal(style.fontItalic,depth===1);
  assert.equal(style.fontWeight,400);assert.equal(style.textRuns,undefined);
  style.fontSize=40;
 }
 assert.equal(JSON.stringify({map,node}),before);
});
test('manual false, normal weight and transparent fills beat rules; auto re-inherits per property',()=>{
 const first={fontFamily:'mono',fontSize:23,fontWeight:600,fontItalic:true,fontUnderline:true,
  textColor:'#112233',fillColor:'#ffffff',borderColor:'#eeeeee',shape:'ellipse'};
 const map={appearance:{fontFamily:'system',nodeShape:'square'},levelStyles:{first}};
 const node={fontFamily:'auto',shape:'auto',fontWeight:400,fontItalic:false,fontUnderline:false,fillColor:'transparent'};
 const context={inheritedFontFamily:'sans'};
 assert.deepEqual(L.resolveNodeStyle(map,node,1,context),{...first,fontWeight:400,fontItalic:false,fontUnderline:false,fillColor:'transparent'});
 assert.equal(L.resolveNodeStyle(map,{fontFamily:'serif'},1,context).fontFamily,'serif');
 assert.equal(L.resolveNodeStyle(map,{},2,context).fontFamily,'sans');
 assert.equal(L.resolveNodeStyle(map,{},2,{inheritedFontFamily:'auto'}).fontFamily,'system');
});
test('old maps retain RC4 appearance at every depth and shape',()=>{
 for(const depth of [0,1,2,3,8])for(const shape of V.SHAPES){
  const branch='#112244',map={appearance:{nodeShape:shape}},node={shape:'auto'};
  const legacy=V.style(map,node,depth,branch),result=L.resolveNodeStyle(map,node,depth,{branchColor:branch});
  assert.deepEqual(result,{fontFamily:legacy.family,fontSize:legacy.size,fontWeight:legacy.weight,fontItalic:false,
   fontUnderline:false,textColor:legacy.text,fillColor:legacy.fill,borderColor:legacy.border,shape:legacy.shape});
 }
});
test('sparse copies omit auto and all content, and share no references',()=>{
 const raw={root:{id:'x',note:'secret',title:'topic',shape:'auto',fontWeight:400,fontItalic:false},
  deeper:{fontFamily:'auto'},first:{shape:'pill',images:[{}],textRuns:[],sectionId:'x'},other:{fontSize:42}};
 const snapshot=L.copyRules(raw);
 assert.deepEqual(snapshot,{root:{fontWeight:400,fontItalic:false},first:{shape:'pill'}});
 snapshot.first.shape='ellipse';assert.equal(raw.first.shape,'pill');
});
