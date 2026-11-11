'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const C=require('../src/core.js'),V=require('../src/visual-core.js'),G=require('../src/graphics.js');
require('../v2/layout-engine.js').install(C,V,G);
function onOutline(box,p){const x=Math.abs((p.x-box.x-box.w/2)/(box.w/2)),y=Math.abs((p.y-box.y-box.h/2)/(box.h/2));return box.shape==='ellipse'?Math.abs(x*x+y*y-1):box.shape==='diamond'?Math.abs(x+y-1):Math.abs(Math.max(y,x+y/2)-1);}
test('radial branches join actual nonrectangular outlines',()=>{
 for(const shape of ['ellipse','diamond','hexagon']){
  const a={x:0,y:0,w:200,h:100,shape},b={x:340,y:150,w:160,h:80,shape,qisiAxis:'radial'};
  const numbers=V.edgePath(a,b,{lineStyle:'straight'}).match(/-?\d+(?:\.\d+)?/g).map(Number);
  assert.ok(onOutline(a,{x:numbers[0],y:numbers[1]})<1e-7,shape+' start');assert.ok(onOutline(b,{x:numbers[2],y:numbers[3]})<1e-7,shape+' end');
 }
});
test('directory branches start on actual nonrectangular outline',()=>{
 for(const shape of ['ellipse','diamond','hexagon']){
  const a={x:0,y:0,w:200,h:100,shape},b={x:340,y:150,w:160,h:80,shape,qisiAxis:'directory-right'};
  const numbers=V.edgePath(a,b,{}).match(/-?\d+(?:\.\d+)?/g).map(Number);
  assert.ok(onOutline(a,{x:numbers[0],y:numbers[1]})<1e-7,shape+' start');
 }
});
