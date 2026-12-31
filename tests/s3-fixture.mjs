import assert from 'node:assert/strict';
import path from 'node:path';
import {readFile,readdir} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {Library} from '../local/library.mjs';
import {emptyStyles} from '../local/scope.mjs';
import model from '../local/model.cjs';
import reuse from '../src/reuse.js';
const {Core:C}=model;

export const dataURL='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
export const title='长'.repeat(313)+'📝末尾五个字';
export const digest=b=>createHash('sha256').update(b).digest('hex');
export const content=({view,updatedAt,id,...rest})=>rest;
export async function inventory(dir){
 const files=(await readdir(dir)).filter(n=>n.endsWith('.qisi.json')).sort();
 return Object.fromEntries(await Promise.all(files.map(async n=>[n,digest(await readFile(path.join(dir,n)))])));
}
export async function fixture(dataDir) {
 const map=C.newMap(title),root=map.nodes[map.rootId];
 const first=C.addNode(map,root.id,'可修改的节点'),next=C.addNode(map,root.id,'甲\ufffc乙');
 const image={id:'pic',src:dataURL,naturalWidth:1,naturalHeight:1,width:90,alt:'本图图注'};
 Object.assign(map.nodes[first],{images:[image],note:'本图备注 <b>hello</b>',fontItalic:false,fontWeight:400});
 Object.assign(map.nodes[next],{inlineImages:[{...image,id:'small',at:1,width:32}],
  textRuns:[{start:0,end:1,style:{fontWeight:600,textColor:'#225522'}}],
  table:{markdown:'| left | right |\n| --- | --- |\n| x | y |',width:340,fontSize:15,theme:'mint'}});
 map.relations=[{id:'r-one',from:first,to:next,label:'本图关系',style:{endArrow:'triangle'}}];
 map.levelStyles={first:{fontWeight:600,fontItalic:true},deeper:{fontSize:16}};
 map.view={x:250,y:360,k:1};
 const maps=[map,...Array.from({length:6},(_,i)=>C.newMap('PRIVATE_MARKER_MAP_'+(i+1)))];
 maps[3].nodes[maps[3].rootId].images=[{...image,alt:'PRIVATE_MARKER_ALT'}];
 const lib=reuse.library(maps);
 lib.templates=[C.validateTemplate({id:'template',name:'PRIVATE_MARKER_TEMPLATE',map:lib.maps[1]})];
 lib.snapshots=[{id:'old',time:'2026-01-01T00:00:00.000Z',reason:'PRIVATE_MARKER_SNAPSHOT',map:lib.maps[2]}];
 lib.docs=[{id:'ref',title:'PRIVATE_MARKER_DOC',note:'PRIVATE_MARKER_NOTE'}];
 const dir=path.join(dataDir,'maps'),store=new Library(dir),libraryId=lib.libraryId;
 await store.init(lib);
 const state={...emptyStyles(),defaultId:'style1',defaultResolved:true,
  items:[{id:'style1',name:'PRIVATE_MARKER_STYLE',kind:'theme',layout:'right',
    appearance:{nodeShape:'hexagon'},levelStyles:map.levelStyles}]};
 async function push(kind,data){
  const prev=await store[kind](libraryId);
  const ack=await store.commit(kind,{libraryId,opId:randomUUID(),baseVersion:prev.version,...data});
  assert.equal(ack.status,'applied');
 }
 await push('styles',{state});
 await push('sections',{action:{type:'create',id:'sec',name:'PRIVATE_MARKER_SECTION'}});
 await push('sections',{action:{type:'assign',mapId:map.id,sectionId:'sec'}});
 return {lib,store,dir,libraryId,map:lib.maps[0],first,next,files:await inventory(dir)};
}
