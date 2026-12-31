'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const P=require('../src/portable-map.js');
const {Core:C,Content:Q}=require('../local/model.cjs');
const V=require('../src/visual-core.js');
const {library}=require('../src/reuse.js');
const one='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const image=(id,src=one)=>({id,src,naturalWidth:1,naturalHeight:1,width:90,alt:'插图'});
const title='长'.repeat(313)+'📝末尾五个字';
const clone=structuredClone;
const content=({view,updatedAt,...rest})=>rest;

function sample(){
  const map=C.newMap(title),root=map.nodes[map.rootId];
  const first=C.addNode(map,root.id,'一级'),child=C.addNode(map,first,'甲\ufffc乙');
  const second=C.addRoot(map,'独立主题',{x:512,y:-120});
  const summary=C.addRoot(map,'概要',{x:100,y:350});
  Object.assign(map.nodes[summary],{summaryOf:[first,second],summaryOffset:{x:10,y:-5}});
  Object.assign(map.nodes[first],{
    note:'本图备注\n**说明**',images:[image('pic')],mark:'todo',side:'left',collapsed:true,
    fontItalic:false,fontUnderline:false,fontWeight:400,textColor:'#123456',nodeWidth:200
  });
  Object.assign(map.nodes[child],{
    inlineImages:[{...image('inline'),at:1,width:32}],
    textRuns:[{start:0,end:1,style:{fontWeight:600,fontItalic:false,textColor:'#225522'}}],
    table:{markdown:'| 名称 | 数量 |\n| --- | --- |\n| 甲 | 1 |',width:360,fontSize:15,theme:'mint'}
  });
  map.relations.push({id:'r1',from:child,to:second,label:'跨主题关系',
    start:{side:'right',t:.4},end:{mode:'free',x:-2,y:3},c1:{x:10,y:4},c2:{x:19,y:-5},
    style:{dash:'longdash',labelFontFamily:'yahei',labelItalic:true,endArrow:'triangle'}});
  map.levelStyles={root:{fontSize:27},first:{fontWeight:600,fontItalic:true,fontUnderline:true},deeper:{fontSize:16}};
  map.appearance={nodeShape:'diamond',fontFamily:'yahei',layoutMode:'org-down',pathMode:'orthogonal'};
  map.view={x:3333,y:-2222,k:.42};
  map.updatedAt='2026-12-01T00:00:00.000Z';
  return C.validateMap(map);
}

function seven(){
  const maps=Array.from({length:7},(_,i)=>C.newMap('OTHER_'+i));
  maps[3]=sample();
  maps[0].nodes[maps[0].rootId].images=[image('elsewhere')];
  const lib=library(maps);
  lib.docs=[{id:'doc',title:'OTHER_DOC',note:'OTHER_NOTE'}];
  lib.templates=[C.validateTemplate({id:'mine',name:'OTHER_TEMPLATE',map:maps[1]})];
  lib.snapshots=[{id:'snapshot',time:'t',reason:'OTHER_HISTORY',map:maps[2]}];
  return lib;
}
function rejects(fn){
  assert.throws(fn,e=>!!e.code&&e.message.includes('原件')&&!e.message.includes('PRIVATE'));
}

test('one explicit selection, seven independent round trips and no source writes',()=>{
  const lib=seven(),all=clone(lib),files=lib.maps.map(m=>JSON.stringify(C.fileMap(m)));
  const packed=JSON.parse(C.serializeLibrary(lib));
  for(const m of lib.maps){
    const file=P.fromLibrary(packed,m.id);
    assert.equal(file,P.fromLibrary(lib,m.id));
    const opened=P.parse(new TextEncoder().encode(file));
    assert.deepEqual(content(opened),content(m));
    assert.equal(P.serialize(opened),file,'a second export is stable');
    assert.deepEqual(content(C.validateMap(JSON.parse(file))),content(m));
    assert.equal(JSON.parse(file).format,m.levelStyles?'qisi-map':undefined);
  }
  const chosen=lib.maps[3],file=P.fromLibrary(lib,chosen.id);
  const raw=JSON.parse(file);
  assert.equal(raw.version,2);assert.equal(raw.minEditor,'0.18.0');
  assert(!Object.hasOwn(raw.map,'view')&&!Object.hasOwn(raw.map,'updatedAt'));
  assert(!file.includes('OTHER_')&&!file.includes(lib.libraryId)&&!file.includes('@image:'));
  assert.match(P.shareNotice,/备注/);assert.match(P.shareNotice,/图片/);assert.match(P.shareNotice,/元信息/);
  const read=P.parse('\ufeff'+file);
  assert.equal(read.nodes[read.rootId].title.length,320);
  const first=read.nodes[read.rootId].children[0],tip=read.nodes[first].children[0];
  assert.equal(V.style(read,read.nodes[first],1).weight,400);
  assert.equal(V.style(read,read.nodes[first],1).italic,false);
  assert.equal(V.style(read,read.nodes[tip],2).size,16);
  read.nodes[first].note='只编辑第四张';
  const changed=P.parse(P.serialize(read));
  assert.equal(changed.nodes[first].note,'只编辑第四张');
  assert.deepEqual(lib,all);assert.deepEqual(lib.maps.map(m=>JSON.stringify(C.fileMap(m))),files);
  rejects(()=>P.fromLibrary(lib,'missing'));
  rejects(()=>P.fromLibrary(lib));
  rejects(()=>P.fromLibrary({...lib,maps:[chosen,chosen]},chosen.id));
});

test('same-name copy gets a fresh map ID only, preserving all 320 UTF-16 units and internal references',()=>{
  const lib=seven(),before=clone(lib),source=lib.maps[3];
  const file=P.serialize(source);
  const copy=P.importCopy(lib,file),second=P.importCopy(lib,file);
  assert(!lib.maps.some(m=>m.id===copy.id));assert.notEqual(copy.id,second.id);
  assert.deepEqual(content(copy),{...content(source),id:copy.id});
  assert.equal(copy.nodes[copy.rootId].title,title);
  assert.deepEqual(copy.view,{x:0,y:0,k:1});
  copy.levelStyles.root.fontSize=35;
  copy.nodes[copy.rootId].title='独立编辑';
  assert.deepEqual(lib,before);assert.equal(second.nodes[second.rootId].title,title);
  const full=library(Array.from({length:C.LIMITS.maps},()=>C.newMap(title)));
  rejects(()=>P.importCopy(full,file));
  assert.equal(P.parse(P.fromLibrary(full,full.maps[2].id)).title,title);
});

test('selected embedded resources only, no library or window metadata',()=>{
  const lib=seven(),m=lib.maps[3],raw=JSON.parse(C.serializeLibrary(lib));
  const selected=raw.maps[3];
  const id=selected.nodes[selected.nodes[selected.rootId].children[0]].images[0].src.slice(7);
  Object.defineProperty(raw.imageAssets,'img99',{enumerable:true,get(){throw Error('unused pool was read');}});
  Object.defineProperty(raw,'docs',{get(){throw Error('other records were read');}});
  Object.defineProperty(raw.maps[0],'nodes',{get(){throw Error('other map body was read');}});
  raw.settings={path:'PRIVATE'};raw.defaultId='PRIVATE';raw.membership={private:'PRIVATE'};
  const file=P.fromLibrary(raw,m.id);
  assert(!file.includes('PRIVATE'));assert.deepEqual(content(P.parse(file)),content(m));
  delete raw.imageAssets[id];
  rejects(()=>P.fromLibrary(raw,m.id));
});

test('unsupported extension data is neither laundered by validation nor exposed, even nested',()=>{
  for(const change of [
    m=>m.unknown={source:'PRIVATE'},(m,n)=>n.unknown='PRIVATE',
    (m,n)=>n.images[0].path='PRIVATE',(m,n,t)=>t.inlineImages[0].token='PRIVATE',
    (m,n,t)=>t.table.origin='PRIVATE',(m,n,t)=>t.textRuns[0].style.extra='PRIVATE',
    m=>m.rootPositions[m.rootId].origin='PRIVATE',m=>m.appearance.source='PRIVATE',
    m=>m.relations[0].auth='PRIVATE',m=>m.relations[0].style.source='PRIVATE',
    m=>m.relations[0].start.source='PRIVATE',m=>m.levelStyles.root.credential='PRIVATE',
    m=>m.nodes[m.roots[2]].summaryOffset.link='PRIVATE',m=>m.view.source='PRIVATE'
  ]){
    const m=sample(),n=m.nodes[m.nodes[m.rootId].children[0]];
    change(m,n,m.nodes[n.children[0]]);
    const file=JSON.stringify(C.fileMap(m));
    rejects(()=>P.parse(file));rejects(()=>P.serialize(m));
    assert.equal(JSON.stringify(C.fileMap(m)),file);
  }
});

test('reject other scopes, malformed references, newer semantics and over-limit input',()=>{
  const m=sample(),basic=C.newMap('plain');
  const altered=fn=>{const x=clone(m);fn(x,x.nodes[x.nodes[x.rootId].children[0]]);return C.fileMap(x);};
  for(const raw of [
    seven(),C.fileMap({...m,libraryId:'PRIVATE'}),{...C.fileMap(m),version:3},
    {...basic,layout:'future'},altered((x,n)=>n.side='legacy-direction'),
    altered((x,n)=>n.fontSize=999),altered((x,n)=>n.collapsed='false'),
    {...C.fileMap(m),minEditor:'2.0.0'},m,{...C.fileMap(m),map:basic},
    {...C.fileMap(m),attachments:['PRIVATE']},
    altered(x=>x.relations[0].to='missing'),altered(x=>x.nodes[x.roots[2]].summaryOf=['missing']),
    altered((x,n)=>n.images[0].src='file:///PRIVATE'),altered((x,n)=>n.images[0].src='@image:img1'),
    altered((x,n)=>x.nodes[n.children[0]].inlineImages[0].at=2),
    altered((x,n)=>n.title='a'.repeat(321)),altered((x,n)=>n.note='a'.repeat(100001))
  ])rejects(()=>P.parse(JSON.stringify(raw)));
  rejects(()=>P.parse('{"broken":"PRIVATE"'));
  rejects(()=>P.parse(new Uint8Array([255,254,0])));
  rejects(()=>P.parse('文'.repeat(Math.floor(C.LIMITS.file/3)+1)));
  const explicitOff=C.newMap('explicit');explicitOff.nodes[explicitOff.rootId].fontItalic=false;
  assert.equal(JSON.parse(P.serialize(explicitOff)).format,'qisi-map');
});

test('refuse trailing PNG bytes, overrun and truncation without rewriting the source',()=>{
  const raw=Buffer.from(one.split(',')[1],'base64');
  const overrun=Buffer.from(raw);
  overrun.writeUInt32BE(raw.length,8);
  for(const bytes of [Buffer.concat([raw,Buffer.from('PRIVATE')]),
    overrun,raw.subarray(0,24)]){
    const m=sample(),src='data:image/png;base64,'+bytes.toString('base64');
    m.nodes[m.nodes[m.rootId].children[0]].images[0].src=src;
    const old=JSON.stringify(C.fileMap(m));
    assert.equal(P.parse(old).nodes[m.nodes[m.rootId].children[0]].images[0].src,src);
    assert.throws(()=>P.serialize(m),e=>e.code==='QISI_PORTABLE_IMAGE'&&e.message.includes('原件'));
    rejects(()=>P.fromLibrary(library(m),m.id));
    assert.equal(JSON.stringify(C.fileMap(m)),old);
  }
});

test('a 320-unit center ending with a styled character and inline image survives same-name import',()=>{
  const m=C.newMap('字'.repeat(319)+'\ufffc');
  const n=m.nodes[m.rootId];
  n.inlineImages=[{...image('last'),width:18,at:319}];
  n.textRuns=[{start:318,end:319,style:{fontUnderline:true}}];
  const lib=library(m),file=P.fromLibrary(lib,m.id);
  const twice=P.importCopy(lib,P.serialize(P.parse(file)));
  assert.deepEqual(twice.nodes[m.rootId],lib.maps[0].nodes[m.rootId]);
  assert.equal(twice.nodes[m.rootId].title.length,320);
  assert.equal(twice.title,lib.maps[0].title);
  assert(!file.includes('· 导入'));
});

test('expanded file, asset pool and destination capacity limits are independent',()=>{
  const tooLarge=e=>e.code==='QISI_PORTABLE_LIMIT'&&e.message.includes('原件');
  // The selected pool has only one resource. Its many references would
  // still make the existing inline disk format exceed the file limit.
  const pool={img1:'data:image/png;base64,'+'A'.repeat(400000)};
  const m=C.newMap('repeated');
  for(let i=0;i<16;i++){
    const child=C.addNode(m,m.rootId);
    m.nodes[child].images=Array.from({length:4},(_,j)=>image('i'+j,'@image:img1'));
  }
  const raw={format:'zhijian',version:1,libraryId:'test',maps:[m],imageAssets:pool};
  assert.throws(()=>P.fromLibrary(raw,m.id),tooLarge);
  // Isolate the asset-count guard with distinct header-valid fixture bytes.
  const many=C.newMap('asset count'),bytes=Buffer.from(one.split(',')[1],'base64');
  for(let i=0;i<251;i++){
    const child=C.addNode(many,many.rootId);
    many.nodes[child].images=Array.from({length:4},(_,j)=>image('i'+j,
      'data:image/png;base64,'+Buffer.concat([bytes,Buffer.from([i,j])]).toString('base64')));
  }
  assert.throws(()=>P.serialize(many),tooLarge);
  const full=library(Array.from({length:5},()=>{
    const map=C.newMap('full');
    for(let i=1;i<C.LIMITS.nodes;i++){
      const child=C.node('n');
      map.nodes[child.id]=child;
      map.nodes[map.rootId].children.push(child.id);
    }
    return map;
  }));
  rejects(()=>P.importCopy(full,P.serialize(sample())));
  assert.equal(full.maps.length,5);
});
