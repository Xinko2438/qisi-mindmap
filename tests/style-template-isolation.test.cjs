'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {webcrypto,randomUUID}=require('node:crypto'),V=require('../src/visual-core.js');
const read=name=>fs.readFileSync(path.join(__dirname,'../v2/'+name+'.js'),'utf8');
const oldKey='zhijian:v1:demo:style-templates-v1',newKey='zhijian:v1:demo:style-templates-v2';
function setup(initial={}){
 const data=new Map(Object.entries(initial)),storage={getItem:k=>data.has(k)?data.get(k):null,setItem:(k,v)=>data.set(k,String(v))};
 const sandbox={localStorage:storage,document:{getElementById:id=>id==='seed'?{textContent:JSON.stringify({libraryId:'demo'})}:null},ZCore:{uid:id=>id+'-'+randomUUID(),newMap:()=>({}),esc:s=>String(s)},ZVisual:V,ZAppearance:{create(){}},ZCanvasInteractions:{create(){}},ZVisualChoices:{create(){}},ZPreviewCore:{trial(){}},addEventListener(){},crypto:webcrypto,TextEncoder,setTimeout,clearTimeout};
 sandbox.window=sandbox;vm.createContext(sandbox);
 vm.runInContext(read('style-defaults-core'),sandbox);
 const source=read('style-templates').replace('const createAppearance=ZAppearance.create;','globalThis.__test={store,enqueue,miniature,description};const createAppearance=ZAppearance.create;');
 vm.runInContext(source,sandbox);return {data,api:sandbox.__test,defaults:sandbox.QisiStyleDefaults};
}
test('portable editor reads old templates without overwriting the old editor key',async()=>{
 const old=JSON.stringify({items:[{id:'legacy',name:'Old',layout:'both',appearance:{nodeShape:'rounded'}}],defaultId:'legacy'});
 const {api,data,defaults}=setup({[oldKey]:old});
 assert.equal((await defaults.forNewMap()).appearance.nodeShape,'rounded');
 assert.equal(api.store().items.length,1);assert.equal(api.store().defaultId,'legacy');assert.ok(!data.has(newKey));
 assert.equal(await api.enqueue({type:'save',id:'new',style:{layout:'both',appearance:{nodeShape:'diamond'}}}),true);
 assert.equal(data.get(oldKey),old);assert.ok(data.has(newKey));assert.equal(api.store().items.length,2);assert.equal(api.store().defaultId,'legacy');
 const snapshot=data.get(newKey);
 assert.equal(await api.enqueue({type:'choose',id:'new',expectedDefault:'legacy'}),true);
 assert.equal(data.get(newKey),snapshot);assert.equal(api.store().defaultId,'new');
 assert.equal((await setup(Object.fromEntries(data)).defaults.forNewMap()).appearance.nodeShape,'diamond');
});
test('v2 deletion does not bring back legacy v1 templates, even when v2 cannot be parsed',async()=>{
 const old=JSON.stringify({items:[{id:'legacy',name:'Old',layout:'both'}],defaultId:'legacy'});
 for(const v2 of ['{"items":[],"defaultId":""}','{broken','null']){
  const {api,data,defaults}=setup({[oldKey]:old,[newKey]:v2});
  assert.equal(await defaults.forNewMap(),null);assert.equal(api.store().items.length,0);
  assert.equal(data.get(oldKey),old);assert.equal(data.get(newKey),v2);
 }
});
test('new template miniatures reflect the saved shape and have an accessible description',()=>{
 const {api}=setup();for(const [shape,tag,label] of [['ellipse','<ellipse','椭圆'],['diamond','<polygon','菱形'],['hexagon','<polygon','六边形']]){
  const template={layout:'both',appearance:{nodeShape:shape,lineStyle:'curve',lineWidth:1,lineOpacity:1}};
  assert.ok(api.miniature(template).includes(tag),shape);assert.ok(api.description(template).includes(label),shape);
 }
});
