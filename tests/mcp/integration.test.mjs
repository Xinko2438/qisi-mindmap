// Exercise the same on-disk host as both desktop and browser. No existing profile.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {setupMcp} from './fixture.mjs';
import {Library} from '../../local/library.mjs';
import model from '../../local/model.cjs';
const getValue=({value})=>{assert.equal(value.ok,true,value.code);return value.value};
async function prepare(f,g){await f.heartbeat();return getValue(await f.tool('qisi_prepare_branch',{grantId:g}));}
async function apply(f,g,operationId,changes){
 const {version}=await prepare(f,g);
 return getValue(await f.tool('qisi_apply_branch_changes',{grantId:g,operationId,baseVersion:version,changes}));
}
const title=(v,nodeId='task-a')=>({type:'rename',nodeId,title:v});

test('three groups, explicit confirmation, one undo preserves an intervening new map and notes',async t=>{
 const f=await setupMcp(t),g=await f.grant();
 const original=await f.bytes();
 const initial=await f.get();
 const groups=await apply(f,g,'group-labels',['准备','执行','复盘'].map(label=>({type:'add',parentId:'branch-a',title:label})));
 assert.equal(groups.status,'applied');assert.equal(groups.addedIds.length,3);
 const [prepareId,runId]=groups.addedIds;
 const order=await apply(f,g,'group-items',[
  {type:'move',nodeId:'task-a',parentId:prepareId},{type:'move',nodeId:'second-a',parentId:runId}
 ]);
 assert.equal(order.status,'pending_human_review');
 await f.heartbeat();
 const approval=getValue(await f.ui('review-preview',{reviewId:order.reviewId}));
 assert.equal(getValue(await f.ui('review-approve',{approvalToken:approval.approvalToken})).status,'applied');
 const sorted=await f.get(),map=sorted.library.maps[0];
 assert.deepEqual(map.nodes[prepareId].children,['task-a']);assert.deepEqual(map.nodes[runId].children,['second-a']);
 for(const id of ['task-a','second-a','outside-a'])assert.deepEqual(map.nodes[id],initial.library.maps[0].nodes[id]);
 assert.deepEqual(map.relations,initial.library.maps[0].relations);
 const external=model.Core.newMap('later independent map');
 const file=path.join(f.mapsDir,'external.qisi.json'),text=JSON.stringify(model.Core.fileMap(external));
 await writeFile(file,text,{flag:'wx'});
 const newer=await f.get();newer.library.maps[0].nodes['outside-a'].note='later note';
 assert.equal((await f.put(newer.library,newer.diskVersion)).response.status,200);
 await f.heartbeat();
 const preview=getValue(await f.ui('undo-preview',{operationId:'group-items'}));
 assert.equal(preview.status,'ready');
 assert.equal(getValue(await f.ui('undo',{approvalToken:preview.approvalToken})).status,'undone');
 await f.restart();
 const after=await f.get();
 assert.equal(after.library.maps.length,3);
 const restored=after.library.maps.find(m=>m.id==='map-a');
 assert.equal(restored.nodes['outside-a'].note,'later note');
 assert.deepEqual(restored.nodes['branch-a'].children,['task-a','second-a',...groups.addedIds]);
 assert.equal(await readFile(file,'utf8'),text);
 assert.deepEqual(await f.raw('map-b'),original.get('map-b.qisi.json'));
});

test('a changed branch cannot be granted from an outdated selection',async t=>{
 const f=await setupMcp(t),current=await f.get();
 model.Core.addNode(current.library.maps[0],'branch-a','PRIVATE_NEW');
 assert.equal((await f.put(current.library,current.diskVersion)).response.status,200);
 await f.heartbeat();
 const proposed=await f.ui('grant',{mapId:'map-a',rootId:'branch-a',baseVersion:current.diskVersion});
 assert.equal(proposed.value.ok,false);
 assert.equal(proposed.value.code,'version_conflict');
 assert.deepEqual(getValue(await f.ui('state',{})).grants,[]);
});

test('MCP cannot destroy inline formatting by changing just the title string',async t=>{
 const f=await setupMcp(t),current=await f.get();
 current.library.maps[0].nodes['task-a'].textRuns=[{start:0,end:1,style:{fontItalic:true}}];
 assert.equal((await f.put(current.library,current.diskVersion)).response.status,200);
 const grantId=await f.grant(),d=await prepare(f,grantId),before=await f.bytes();
 const r=await f.tool('qisi_apply_branch_changes',{grantId,operationId:'rich',baseVersion:d.version,changes:[title('new')]});
 assert.equal(r.value.ok,false);
 assert.equal(r.value.code,'rich_title_requires_editor');
 assert.deepEqual(await f.bytes(),before);
});

test('plain text edits cannot mutate the shared cache before publication or on a refused second change',async t=>{
 const f=await setupMcp(t);
 for(const id of ['map-a','map-b']){
  const src=JSON.parse(await f.raw(id));
  for(const node of Object.values(src.nodes))delete node.images;
  await writeFile(path.join(f.mapsDir,id+'.qisi.json'),JSON.stringify(src)+'\n');
 }
 const before=await f.get(),g=await f.grant();
 assert(!before.library.imageAssets || Object.keys(before.library.imageAssets).length===0);
 const res=await apply(f,g,'plain-text',[title('AI title')]);
 assert.equal(res.status,'applied');
 const read=()=>new Library(f.mapsDir).read();
 const disk=await read();
 assert.equal(disk.library.maps[0].nodes['task-a'].title,'AI title');
 assert.deepEqual(JSON.parse(await readFile(path.join(f.metaDir,'before-save.zhijian.json'))),before.library);
 const rejected=await f.tool('qisi_apply_branch_changes',{grantId:g,operationId:'reject-batch',baseVersion:disk.diskVersion,
   changes:[title('should never appear'),{type:'add',parentId:'outside-a',title:'blocked'}]});
 assert.equal(rejected.value.ok,false);
 assert.deepEqual((await f.get()).library,disk.library);
 assert.deepEqual((await read()).library,disk.library);
});

test('a later human edit survives and the downloaded recovery file contains the pre-AI title',async t=>{
 const f=await setupMcp(t),g=await f.grant();
 const original=(await f.get()).library.maps[0].nodes['task-a'].title;
 const r=await apply(f,g,'one',[title('change by tool')]);
 assert.equal(r.status,'applied');
 const d=await f.get();d.library.maps[0].nodes['task-a'].title='newer human edit';
 assert.equal((await f.put(d.library,d.diskVersion)).response.status,200);
 await f.heartbeat();
 const before=await f.bytes();
 assert.equal(getValue(await f.ui('undo-preview',{operationId:'one'})).status,'conflict');
 const result=getValue(await f.ui('recovery',{operationId:'one'}));
 const copy=model.Core.validateLibrary(JSON.parse(result.libraryText));
 assert.equal(copy.maps.length,1);
 assert.equal(copy.maps[0].nodes['task-a'].title,original);
 assert(!result.libraryText.includes('OUTSIDE_ONLY'));
 assert.deepEqual(await f.bytes(),before);
 assert.equal((await f.get()).library.maps[0].nodes['task-a'].title,'newer human edit');
});

test('a multi-title overwrite requires a human preview before any disk change',async t=>{
 const f=await setupMcp(t),g=await f.grant(),before=await f.bytes();
 const r=await apply(f,g,'many',[title('A'),title('B','second-a')]);
 assert.equal(r.status,'pending_human_review');
 assert.deepEqual(await f.bytes(),before);
 const p=getValue(await f.ui('review-preview',{reviewId:r.reviewId}));
 assert.equal(p.status,'ready');assert.ok(p.approvalToken);
 assert.equal(getValue(await f.ui('review-approve',{approvalToken:p.approvalToken})).status,'applied');
 const doc=(await f.get()).library.maps[0];
 assert.equal(doc.nodes['task-a'].title,'A');assert.equal(doc.nodes['second-a'].title,'B');
});

test('undo cannot silently grant read access to a new human-only child',async t=>{
 const f=await setupMcp(t),g=await f.grant();
 await apply(f,g,'first',[title('edited')]);
 const d=await f.get(),map=d.library.maps[0];
 model.Core.addNode(map,'branch-a','UNAUTHORIZED_NEW_CHILD');
 assert.equal((await f.put(d.library,d.diskVersion)).response.status,200);
 await f.heartbeat();
 const preview=getValue(await f.ui('undo-preview',{operationId:'first'}));
 if(preview.status==='ready')assert.equal(getValue(await f.ui('undo',{approvalToken:preview.approvalToken})).status,'undone');
 const check=await f.tool('qisi_prepare_branch',{grantId:g});
 assert(!JSON.stringify(check.value).includes('UNAUTHORIZED_NEW_CHILD'));
 assert.equal(check.value.ok,false);
});

test('the same client operation name in a separate authorization cannot displace the first undo record',async t=>{
 const f=await setupMcp(t),g=await f.grant(),h=await f.grant({mapId:'map-b',rootId:'branch-b'});
 await apply(f,g,'same-op',[title('first title')]);
 const t2=await prepare(f,h);
 const b=await f.tool('qisi_apply_branch_changes',{grantId:h,baseVersion:t2.version,operationId:'same-op',changes:[title('next title','task-b')]});
 assert.equal(b.value.ok,false);assert.equal(b.value.code,'operation_id_reused');
 const review=getValue(await f.tool('qisi_review_operation',{grantId:g,operationId:'same-op'}));
 assert.equal(review.status,'recorded');
 assert(!JSON.stringify(review).includes('next title'));
});
