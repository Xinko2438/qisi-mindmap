'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const C=require('../src/core.js'),V=require('../src/visual-core.js'),G=require('../src/graphics.js'),U=require('../src/reuse.js');
test('new branch line patterns are validated and render in SVG',()=>{
 for(const dash of ['longdash','dashdot']){
  const m=U.fromSpec({title:'Root',children:['Child'],appearance:{lineDash:dash,lineWidth:2}}),lib=U.library(m),restored=C.validateLibrary(JSON.parse(C.serializeLibrary(lib)));
  assert.equal(restored.maps[0].appearance.lineDash,dash);assert.equal(restored.minEditor,'0.17.0');
  assert.notEqual(V.dash(V.normalizeAppearance({lineDash:dash,lineWidth:2})), '');
  assert.ok(G.svgDocument(restored.maps[0],C.layout(restored.maps[0])).includes('stroke-dasharray'));
 }
});
test('unsupported branch dash values are rejected',()=>assert.throws(()=>V.normalizeAppearance({lineDash:'url(evil)'})));
