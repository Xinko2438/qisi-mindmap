'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const C=require('../src/core.js'),R=require('../src/relations-core.js'),U=require('../src/reuse.js'),G=require('../src/graphics.js');
const a={x:0,y:0,w:100,h:50},b={x:300,y:100,w:100,h:60};
test('new line patterns are validated and rendered distinctly',()=>{
 for(const [dash,pattern] of [['longdash','16 7'],['dashdot','10 4 1 4']]){
  const r={id:'r',style:{dash}},g=R.geometry(r,a,b);
  assert.equal(R.style({dash}).dash,dash);
  assert.ok(R.markup(r,g).includes('stroke-dasharray:'+pattern));
 }
 assert.throws(()=>R.style({dash:'url(evil)'}));
});
test('filled triangle and diamond markers preserve colors on both endpoints',()=>{
 for(const marker of ['triangle','diamond']){
  const r={id:'r',style:{startArrow:marker,endArrow:marker,color:'#123456'}};
  const markup=R.markup(r,R.geometry(r,a,b));
  assert.equal((markup.match(/class="relation-marker-/g)||[]).length,2);
  assert.ok(markup.includes('relation-marker-'+marker));
  assert.ok(markup.includes('fill="#123456"'));
 }
});
test('new relation styles survive validation, JSON and SVG export',()=>{
 const m=U.fromSpec({title:'root',children:[{title:'a',ref:'a'},{title:'b',ref:'b'}],relations:[{from:'a',to:'b',style:{dash:'dashdot',startArrow:'diamond',endArrow:'triangle'}}]});
 const lib=C.validateLibrary(U.library(m)),out=C.validateLibrary(JSON.parse(C.serializeLibrary(lib)));
 assert.equal(out.maps[0].relations[0].style.dash,'dashdot');
 assert.equal(out.maps[0].relations[0].style.startArrow,'diamond');
 assert.equal(out.maps[0].relations[0].style.endArrow,'triangle');
 const svg=G.svgDocument(out.maps[0],C.layout(out.maps[0]));
 assert.ok(svg.includes('relation-marker-diamond'));assert.ok(svg.includes('relation-marker-triangle'));
});
test('relationship anchors on nonrectangular nodes lie on the actual outline',()=>{
 for(const shape of ['ellipse','diamond','hexagon']){
  const box={x:0,y:0,w:200,h:100,shape};
  for(const side of ['top','bottom','left','right'])for(const t of [.15,.3,.7,.85]){
   const p=R.position(box,{side,t},{x:300,y:200});
   const x=Math.abs((p.x-100)/100),y=Math.abs((p.y-50)/50);
   const distance=shape==='ellipse'?Math.abs(x*x+y*y-1):shape==='diamond'?Math.abs(x+y-1):Math.abs(Math.max(y,x+y/2)-1);
   assert.ok(distance<1e-7,`${shape} ${side} ${t} not on contour (${p.x},${p.y})`);
  }
 }
});
test('automatic nonrectangular anchors stay on the line between node centers',()=>{
 for(const shape of ['ellipse','diamond','hexagon']){
  const a={x:0,y:0,w:200,h:100,shape},b={x:350,y:200,w:200,h:100,shape};
  const g=R.geometry({style:{kind:'straight'}},a,b),ca=R.center(a),cb=R.center(b),dx=cb.x-ca.x,dy=cb.y-ca.y;
  assert.ok(Math.abs((g.p0.x-ca.x)*dy-(g.p0.y-ca.y)*dx)<1e-7,shape+' start');
  assert.ok(Math.abs((g.p3.x-cb.x)*dy-(g.p3.y-cb.y)*dx)<1e-7,shape+' end');
 }
});
