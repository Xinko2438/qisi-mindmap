'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
function setup(initial={}){
 const data=new Map(Object.entries(initial)),storage={getItem:k=>data.has(k)?data.get(k):null,setItem:(k,v)=>data.set(k,String(v))};
 const sandbox={localStorage:storage,document:{getElementById:id=>id==='seed'?{textContent:JSON.stringify({libraryId:'demo'})}:null},ZCore:{newMap:()=>({}),esc:s=>String(s)},ZVisual:{normalizeAppearance:a=>a||{}},ZAppearance:{create(){}},ZCanvasInteractions:{create(){}},ZVisualChoices:{create(){}},ZPreviewCore:{trial(){}},addEventListener(){}};
 sandbox.window=sandbox;vm.createContext(sandbox);
 const source=fs.readFileSync(path.join(__dirname,'../v2/style-templates.js'),'utf8').replace('const originalNew=C.newMap;','globalThis.__test={store,persist,miniature,description};const originalNew=C.newMap;');
 vm.runInContext(source,sandbox);return {data,storage,api:sandbox.__test};
}
test('new style storage reads old templates without overwriting the old editor key',()=>{
 const oldKey='zhijian:v1:demo:style-templates-v1',newKey='zhijian:v1:demo:style-templates-v2';
 const old=JSON.stringify({items:[{id:'legacy',name:'Old',layout:'both',appearance:{nodeShape:'rounded'}}],defaultId:'legacy'});
 const {api,data}=setup({[oldKey]:old}),existing=api.store();assert.equal(existing.items.length,1);assert.equal(existing.defaultId,'legacy');
 const next={items:[...existing.items,{id:'new',name:'New',layout:'both',appearance:{nodeShape:'diamond'}}],defaultId:'new'};
 assert.equal(api.persist(next),true);assert.equal(data.get(oldKey),old);assert.ok(data.has(newKey));assert.equal(api.store().items.length,2);assert.equal(api.store().defaultId,'new');
});
test('new template miniatures reflect the saved shape and have an accessible description',()=>{
 const {api}=setup();for(const [shape,tag,label] of [['ellipse','<ellipse','椭圆'],['diamond','<polygon','菱形'],['hexagon','<polygon','六边形']]){
  const template={layout:'both',appearance:{nodeShape:shape,lineStyle:'curve',lineWidth:1,lineOpacity:1}};
  assert.ok(api.miniature(template).includes(tag),shape);assert.ok(api.description(template).includes(label),shape);
 }
});
