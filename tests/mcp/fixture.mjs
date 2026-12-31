import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,readdir} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import model from '../../local/model.cjs';
import {start} from '../../local/server.mjs';

const {Core}=model;
const tinyPng='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/kV8AAAAASUVORK5CYII=';

function fixtureMap(suffix){
  const root='root-'+suffix,branch='branch-'+suffix,task='task-'+suffix,second='second-'+suffix;
  const outside='outside-'+suffix,outsideChild='outside-child-'+suffix;
  const map={id:'map-'+suffix,title:'同名导图',rootId:root,roots:[root],rootPositions:{[root]:{x:0,y:0}},
    nodes:{
      [root]:{id:root,title:'同名计划',note:`ROOT_NOTE_${suffix}`,children:[branch,outside],collapsed:false,color:'#64748b'},
      [branch]:{id:branch,title:'项目计划',note:`BRANCH_NOTE_${suffix}`,children:[task,second],collapsed:false,
        images:[{id:'image-'+suffix,src:tinyPng,naturalWidth:1,naturalHeight:1}],
        textColor:'#263238',fillColor:'#ffffff',shape:'rounded'},
      [task]:{id:task,title:'准备事项',note:`TASK_NOTE_${suffix}`,children:[],collapsed:false,fontWeight:600},
      [second]:{id:second,title:'执行事项',note:`SECOND_NOTE_${suffix}`,children:[],collapsed:false,table:{markdown:'| key | value |\n| --- | --- |\n| keep | yes |'}},
      [outside]:{id:outside,title:'不要读取的分支',note:`OUTSIDE_ONLY_${suffix}`,children:[outsideChild],collapsed:false},
      [outsideChild]:{id:outsideChild,title:'分支外子项',note:`OUTSIDE_CHILD_${suffix}`,children:[],collapsed:false}
    },relations:[{id:'rel-'+suffix,from:task,to:second,label:`INTERNAL_RELATION_${suffix}`}],layout:'both',view:{x:0,y:0,k:1},updatedAt:'2026-12-30T00:00:00.000Z'};
  return Core.validateMap(map);
}

export async function setupMcp(t){
  const base=process.env.QISI_VERIFY_HOME;
  assert.ok(base&&path.isAbsolute(base),'QISI_VERIFY_HOME must point to an isolated test area');
  await mkdir(base,{recursive:true});
  const baseResolved=path.resolve(base),root=await mkdtemp(path.join(baseResolved,'qisi-mcp-'));
  assert.ok(root.startsWith(baseResolved+path.sep),'test fixture escaped QISI_VERIFY_HOME');
  const dataDir=path.join(root,'data'),mapsDir=path.join(dataDir,'maps'),metaDir=path.join(mapsDir,'_meta');
  await mkdir(metaDir,{recursive:true});
  const a=fixtureMap('a'),b=fixtureMap('b'),libraryId='fixture-'+randomUUID();
  for(const map of [a,b])await writeFile(path.join(mapsDir,map.id+'.qisi.json'),JSON.stringify(Core.fileMap(map),null,2)+'\n','utf8');
  const metadata={schemaVersion:'qisi.library-meta.v1',format:'zhijian',version:1,libraryId,minEditor:Core.requiredEditor({maps:[a,b]}),
    activeId:a.id,mapOrder:[a.id,b.id],docs:[],templates:[],snapshots:[],revision:'',writer:'',updatedAt:''};
  await writeFile(path.join(metaDir,'library-meta.json'),JSON.stringify(metadata,null,2)+'\n','utf8');
  let app=await start({port:0,dataDir,updates:false});
  let currentOrigin=app.origin;
  const otherApps=[];
  t.after(async()=>{for(const server of otherApps)await server.close().catch(()=>{});await app?.close().catch(()=>{});await rm(root,{recursive:true,force:true});});
  const post=async(url,data,headers={})=>fetch(currentOrigin+url,{method:'POST',headers:{'content-type':'application/json',...headers},
    body:JSON.stringify(data),cache:'no-store',redirect:'error'});
  const ui=async(name,data)=>{
    const response=await post('/api/qisi/mcp/ui/'+name,data,{origin:currentOrigin,'x-qisi-mcp-protocol':'1'});
    return {response,value:await response.json()};
  };
  const tool=async(name,args)=>{
    const response=await post('/api/qisi/mcp/tool',{name,arguments:args},{'x-qisi-mcp-protocol':'1'});
    return {response,value:await response.json()};
  };
  const heartbeat=async(flags={})=>{
    const result=await ui('window',{windowId:'fixture-window-12345678',dirty:false,editing:false,busy:false,...flags});
    assert.equal(result.value.ok,true);
  };
  const grant=async({mapId=a.id,rootId='branch-a',reads={},actions={add:true,rename:true,organize:true}}={})=>{
    await heartbeat();
    const result=await ui('grant',{mapId,rootId,reads,actions,baseVersion:(await get()).diskVersion});
    assert.equal(result.response.status,200,JSON.stringify(result.value));assert.equal(result.value.ok,true,JSON.stringify(result.value));
    return result.value.value.grantId;
  };
  const get=async()=>{
    const response=await fetch(currentOrigin+'/api/qisi/library',{cache:'no-store'});
    assert.equal(response.ok,true);return response.json();
  };
  const client=(await (await fetch(currentOrigin+'/api/qisi/health')).json()).version;
  const put=async(library,diskVersion)=>{
    const response=await fetch(currentOrigin+'/api/qisi/library',{method:'PUT',headers:{origin:currentOrigin,
      'x-qisi-client':client,'x-qisi-protocol':'2','x-qisi-library':library.libraryId,'x-qisi-base-version':diskVersion},
      body:JSON.stringify({libraryId:library.libraryId,opId:randomUUID(),baseVersion:diskVersion,libraryText:JSON.stringify(library),
        putIds:library.maps.map(m=>m.id),deleteIds:[],shared:[]})});
    return {response,value:await response.json()};
  };
  const raw=async id=>readFile(path.join(mapsDir,id+'.qisi.json'));
  const bytes=async()=>{
    const files=(await readdir(mapsDir)).filter(n=>n.endsWith('.qisi.json')).sort();
    return new Map(await Promise.all(files.map(async name=>[name,await readFile(path.join(mapsDir,name))])));
  };
  const restart=async()=>{await app.close();app=await start({port:0,dataDir,updates:false});currentOrigin=app.origin;return currentOrigin;};
  const launchAdditional=async()=>{const server=await start({port:0,dataDir,updates:false});otherApps.push(server);return server;};
  const toolAt=async(origin,name,args)=>{
    const response=await fetch(origin+'/api/qisi/mcp/tool',{method:'POST',headers:{'content-type':'application/json','x-qisi-mcp-protocol':'1'},
      body:JSON.stringify({name,arguments:args}),cache:'no-store',redirect:'error'});
    return {response,value:await response.json()};
  };
  return {root,dataDir,mapsDir,metaDir,libraryId,a,b,get origin(){return currentOrigin;},post,ui,tool,heartbeat,grant,get,put,raw,bytes,restart,
    launchAdditional,toolAt,get client(){return client;}};
}

export {tinyPng,fixtureMap};
