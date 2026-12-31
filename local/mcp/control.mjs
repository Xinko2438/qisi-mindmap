import {createHash, randomBytes, randomUUID} from 'node:crypto';
import {mkdir,readdir,readFile,rename,unlink,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import model from '../model.cjs';

const {Core,Content}=model;
const READ_KEYS=['titles','structure','notes','attachments','tables','styles','relations'];
const EXTRA_READ_KEYS=READ_KEYS.slice(2);
const ACTION_KEYS=['add','rename','organize'];
const MAX_GRANTS=8, MAX_RETAINED_GRANTS=24, MAX_OPERATIONS=8;
const MAX_PENDING_REVIEWS=8, REVIEW_LIFETIME=5*60*1000, APPROVAL_LIFETIME=60*1000;
const MAX_READ_BYTES=2*1024*1024, MAX_CHANGES=24, MAX_NEW_NODES=100;
const STYLE_KEYS=new Set(['color','textColor','fillColor','borderColor','fontSize','fontFamily','fontWeight',
  'fontItalic','fontUnderline','shape','nodeWidth','side','textRuns','style']);
const own=(v,k)=>Object.hasOwn(v,k);
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(v)&&!['__proto__','prototype','constructor'].includes(v);
const digest=value=>createHash('sha256').update(typeof value==='string'?value:stableJson(value)).digest('hex');
const stable=value=>Array.isArray(value)?value.map(stable):!value||typeof value!=='object'?value:
  Object.fromEntries(Object.keys(value).sort().map(k=>[k,stable(value[k])]));
const stableJson=value=>JSON.stringify(stable(value));
const clone=value=>structuredClone(value);
const fail=code=>{throw Object.assign(Error(code),{mcpCode:code});};
const exact=(value,allowed,required=[])=>value&&typeof value==='object'&&!Array.isArray(value)&&
  Object.keys(value).every(k=>allowed.includes(k))&&required.every(k=>own(value,k));
const boolFlags=(value,allowed,defaults={})=>{
  if(value===undefined)value={};
  if(!exact(value,allowed))fail('invalid_request');
  const out={...defaults};
  for(const [key,item] of Object.entries(value)){if(typeof item!=='boolean')fail('invalid_request');out[key]=item;}
  return out;
};
const emptyState=()=>({schemaVersion:1,grants:[],operations:[]});
const parentId=(map,node)=>Core.parentOf(map,node)?.id??null;
const labelFor=key=>({title:'标题',children:'子项顺序',collapsed:'折叠状态',side:'分支方向'}[key]||key);
const operationMaterial=op=>({operationId:op.operationId,grantId:op.grantId,mapId:op.mapId,rootId:op.rootId,
  at:op.at,versionBefore:op.versionBefore,versionAfter:op.versionAfter,requestHash:op.requestHash,
  changes:op.changes,scopeIdsAfter:op.scopeIdsAfter,patches:op.patches});

function stateOf(value){
  if(value==null)return emptyState();
  if(!exact(value,['schemaVersion','grants','operations'],['schemaVersion','grants','operations'])||
    value.schemaVersion!==1||!Array.isArray(value.grants)||!Array.isArray(value.operations)||
    value.grants.length>MAX_RETAINED_GRANTS||value.operations.length>MAX_OPERATIONS)fail('state_unavailable');
  for(const g of value.grants){
    if(!exact(g,['id','status','libraryId','mapId','rootId','anchorParentId','treeRootId','scopeIds','reads','actions','createdAt','expiresAt','revokedAt'],
      ['id','status','libraryId','mapId','rootId','anchorParentId','treeRootId','scopeIds','reads','actions','createdAt','expiresAt'])||
      typeof g.id!=='string'||!['active','revoked'].includes(g.status)||!id(g.libraryId)||!id(g.mapId)||!id(g.rootId)||
      !(g.anchorParentId===null||id(g.anchorParentId))||!id(g.treeRootId)||!Array.isArray(g.scopeIds)||!g.scopeIds.every(id)||
      new Set(g.scopeIds).size!==g.scopeIds.length||!exact(g.reads,READ_KEYS,READ_KEYS)||
      !READ_KEYS.every(k=>typeof g.reads[k]==='boolean')||!exact(g.actions,ACTION_KEYS,ACTION_KEYS)||
      !ACTION_KEYS.every(k=>typeof g.actions[k]==='boolean')||!Number.isFinite(g.createdAt)||!Number.isFinite(g.expiresAt))fail('state_unavailable');
  }
  for(const op of value.operations){
    if(!exact(op,['operationId','grantId','mapId','rootId','at','versionBefore','versionAfter','requestHash','patchHash','patches','changes','scopeIdsAfter','undoneAt','undoVersion'],
      ['operationId','grantId','mapId','rootId','at','versionBefore','versionAfter','requestHash','patchHash','patches','changes','scopeIdsAfter'])||
      typeof op.operationId!=='string'||typeof op.grantId!=='string'||!id(op.mapId)||!id(op.rootId)||!Number.isFinite(op.at)||
      typeof op.versionBefore!=='string'||typeof op.versionAfter!=='string'||!/^([0-9a-f]{64})$/.test(op.requestHash)||
      !/^([0-9a-f]{64})$/.test(op.patchHash)||!Array.isArray(op.patches)||!Array.isArray(op.changes)||!Array.isArray(op.scopeIdsAfter))fail('state_unavailable');
  }
  return value;
}

function verifyOperation(op){
  const scope=new Set(op.scopeIdsAfter),fields=new Set(['title','children','collapsed','side']);
  if(!scope.has(op.rootId)||scope.size!==op.scopeIdsAfter.length||op.scopeIdsAfter.some(node=>!id(node)))fail('operation_unavailable');
  for(const patch of op.patches){
    if(!patch||!scope.has(patch.nodeId))fail('operation_unavailable');
    if(patch.before===null){
      if(!patch.after||patch.after.id!==patch.nodeId||typeof patch.after.title!=='string'||
        !Array.isArray(patch.after.children)||patch.after.children.some(node=>!scope.has(node))||
        Object.keys(patch.after).some(key=>!['id','title','note','children','collapsed'].includes(key)))fail('operation_unavailable');
    }else{
      if(!patch.fields||typeof patch.fields!=='object'||Array.isArray(patch.fields)||Object.keys(patch.fields).some(key=>!fields.has(key)))
        fail('operation_unavailable');
      const children=patch.fields.children;
      if(children&&['before','after'].some(side=>children[side]?.exists&&
        (!Array.isArray(children[side].value)||children[side].value.some(node=>!scope.has(node)))))fail('operation_unavailable');
    }
  }
  for(const change of op.changes||[])for(const node of [...(change.nodeIds||[]),...(change.addedIds||[])])
    if(!scope.has(node))fail('operation_unavailable');
  if(digest(operationMaterial(op))!==op.patchHash)fail('operation_unavailable');
  return op;
}

function descendants(map,root){
  if(!map?.nodes?.[root])fail('scope_changed');
  let ids;
  try{ids=Core.descendants(map,root);}catch{fail('scope_changed');}
  if(!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length||ids.some(k=>!map.nodes[k]))fail('scope_changed');
  return ids.sort();
}

function describeScope(current,grant){
  if(grant.libraryId!==current.library.libraryId)fail('grant_revoked');
  const map=current.library.maps.find(row=>row.id===grant.mapId);
  if(!map||!map.nodes?.[grant.rootId])fail('scope_changed');
  let treeRoot;
  try{treeRoot=Core.rootOf(map,grant.rootId);}catch{fail('scope_changed');}
  const ids=descendants(map,grant.rootId);
  if((parentId(map,grant.rootId))!==grant.anchorParentId||treeRoot!==grant.treeRootId||
      stableJson(ids)!==stableJson([...grant.scopeIds].sort()))fail('scope_changed');
  return {map,ids};
}

function treeFor(map,rootId,scope,reads){
  const node=id=>{
    const source=map.nodes[id];
    if(!source||!scope.has(id))fail('scope_changed');
    const out={id:source.id,title:source.title,collapsed:!!source.collapsed,children:source.children.map(node)};
    if(reads.notes)out.note=source.note||'';
    if(reads.attachments){
      const attachments={};
      if(own(source,'images'))attachments.images=source.images;
      if(own(source,'inlineImages'))attachments.inlineImages=source.inlineImages;
      if(Object.keys(attachments).length)out.attachments=attachments;
    }
    if(reads.tables&&own(source,'table'))out.table=source.table;
    if(reads.styles){
      const style=Object.fromEntries(Object.entries(source).filter(([key])=>STYLE_KEYS.has(key)));
      if(Object.keys(style).length)out.style=style;
    }
    return out;
  };
  return node(rootId);
}

function readProjection(current,grant){
  const {ids}=describeScope(current,grant),library=Content.unpack(current.library);
  const map=library.maps.find(row=>row.id===grant.mapId),scope=new Set(ids);
  const result={status:'ready',version:current.diskVersion,mapId:grant.mapId,rootId:grant.rootId,
    reads:clone(grant.reads),branch:treeFor(map,grant.rootId,scope,grant.reads)};
  if(grant.reads.relations)result.relations=(map.relations||[]).filter(r=>scope.has(r.from)&&scope.has(r.to)).map(clone);
  if(Buffer.byteLength(JSON.stringify(result))>MAX_READ_BYTES)fail('scope_too_large');
  return result;
}

function normalizeChildren(value,budget,depth=1){
  if(value===undefined)return [];
  if(!Array.isArray(value)||depth>12||value.length>MAX_NEW_NODES)fail('invalid_request');
  return value.map(row=>{
    if(!exact(row,['title','children'],['title'])||typeof row.title!=='string'||row.title.length>320||row.title.includes('\0'))fail('invalid_request');
    if(++budget.count>MAX_NEW_NODES)fail('invalid_request');
    return {title:row.title,children:normalizeChildren(row.children,budget,depth+1)};
  });
}

function normalizeChanges(value){
  if(!Array.isArray(value)||!value.length||value.length>MAX_CHANGES)fail('invalid_request');
  const budget={count:0};
  return value.map(action=>{
    if(!action||typeof action!=='object'||Array.isArray(action)||typeof action.type!=='string')fail('invalid_request');
    if(action.type==='add'){
      if(!exact(action,['type','parentId','title','children','beforeId','afterId'],['type','parentId','title'])||
        !id(action.parentId)||typeof action.title!=='string'||action.title.length>320||action.title.includes('\0')||
        (own(action,'beforeId')&&!id(action.beforeId))||(own(action,'afterId')&&!id(action.afterId))||
        (own(action,'beforeId')&&own(action,'afterId')))fail('invalid_request');
      if(++budget.count>MAX_NEW_NODES)fail('invalid_request');
      return {type:'add',parentId:action.parentId,title:action.title,
        children:normalizeChildren(action.children,budget),...(own(action,'beforeId')?{beforeId:action.beforeId}:{}),
        ...(own(action,'afterId')?{afterId:action.afterId}:{})};
    }
    if(action.type==='rename'){
      if(!exact(action,['type','nodeId','title'],['type','nodeId','title'])||!id(action.nodeId)||
        typeof action.title!=='string'||action.title.length>320||action.title.includes('\0'))fail('invalid_request');
      return {type:'rename',nodeId:action.nodeId,title:action.title};
    }
    if(action.type==='move'){
      if(!exact(action,['type','nodeId','parentId','beforeId','afterId'],['type','nodeId','parentId'])||
        !id(action.nodeId)||!id(action.parentId)||(own(action,'beforeId')&&!id(action.beforeId))||
        (own(action,'afterId')&&!id(action.afterId))||(own(action,'beforeId')&&own(action,'afterId')))fail('invalid_request');
      return {type:'move',nodeId:action.nodeId,parentId:action.parentId,
        ...(own(action,'beforeId')?{beforeId:action.beforeId}:{}),...(own(action,'afterId')?{afterId:action.afterId}:{})};
    }
    if(action.type==='delete'||action.type==='overwrite'||action.type==='read_more'||action.type==='cross_branch_move')fail('unsupported_action');
    fail('unsupported_action');
  });
}

function insertionIndex(map,parent,target,edge){
  const children=map.nodes[parent]?.children;
  if(!Array.isArray(children))fail('scope_changed');
  if(!target)return children.length;
  const at=children.indexOf(target);
  if(at<0)fail('scope_changed');
  return at+(edge==='after'?1:0);
}

function deterministicNodeId(grantId,operationId,path){
  return 'mcp-'+createHash('sha256').update(`${grantId}\0${operationId}\0${path}`).digest('hex').slice(0,32);
}

function addDeterministic(map,parent,title,index,grantId,operationId,path){
  const temporary=Core.addNode(map,parent,title,index);
  const node=map.nodes[temporary],next=deterministicNodeId(grantId,operationId,path);
  if(map.nodes[next])fail('id_collision');
  delete map.nodes[temporary];node.id=next;map.nodes[next]=node;
  const children=map.nodes[parent].children,at=children.indexOf(temporary);
  if(at<0)fail('scope_changed');
  children[at]=next;
  return next;
}

function applyToMap(map,grant,actions,operationId,allowParentChange=false){
  const initial=new Set(grant.scopeIds),added=[],addedByAction=[];
  actions.forEach((action,index)=>{
    const addedStart=added.length;
    if(action.type==='add'){
      if(!grant.actions.add||!initial.has(action.parentId))fail('action_not_allowed');
      let position=own(action,'beforeId')?insertionIndex(map,action.parentId,action.beforeId,'before'):
        own(action,'afterId')?insertionIndex(map,action.parentId,action.afterId,'after'):map.nodes[action.parentId].children.length;
      const visit=(parent,item,itemPath,at)=>{
        const nodeId=addDeterministic(map,parent,item.title,at,grant.id,operationId,itemPath);
        added.push(nodeId);
        item.children.forEach((child,childIndex)=>visit(nodeId,child,`${itemPath}.${childIndex}`,undefined));
      };
      visit(action.parentId,{title:action.title,children:action.children},String(index),position);
      addedByAction[index]=added.slice(addedStart);
      return;
    }
    if(action.type==='rename'){
      if(!grant.actions.rename||!initial.has(action.nodeId))fail('action_not_allowed');
      const target=map.nodes[action.nodeId];
      if(target.title!==action.title && (target.inlineImages?.length || target.textRuns?.length))
        fail('rich_title_requires_editor');
      target.title=action.title;
      addedByAction[index]=[];
      return;
    }
    if(action.type==='move'){
      if(!grant.actions.organize||!initial.has(action.nodeId)||!initial.has(action.parentId)||action.nodeId===grant.rootId)
        fail('action_not_allowed');
      const children=map.nodes[action.parentId]?.children;
      if(!Array.isArray(children))fail('scope_changed');
      const oldParent=Core.parentOf(map,action.nodeId);
      if(!oldParent)fail('action_not_allowed');
      if(oldParent.id!==action.parentId&&!allowParentChange)fail('human_review_required');
      const position=own(action,'beforeId')?insertionIndex(map,action.parentId,action.beforeId,'before'):
        own(action,'afterId')?insertionIndex(map,action.parentId,action.afterId,'after'):children.length;
      Core.moveNode(map,action.nodeId,action.parentId,position);
      addedByAction[index]=[];
      return;
    }
  });
  const valid=Core.validateMap(map);
  const afterIds=descendants(valid,grant.rootId);
  if(afterIds.some(id=>!initial.has(id)&&!added.includes(id))||[...initial].some(id=>!afterIds.includes(id)))fail('scope_changed');
  return {map:valid,added,addedByAction,scopeIdsAfter:afterIds};
}

function nodePatch(before,after){
  const patches=[],beforeNodes=before.nodes||{},afterNodes=after.nodes||{};
  const ids=new Set([...Object.keys(beforeNodes),...Object.keys(afterNodes)]);
  for(const nodeId of ids){
    const old=beforeNodes[nodeId],next=afterNodes[nodeId];
    if(!old&&next){patches.push({nodeId,before:null,after:clone(next)});continue;}
    if(!old||!next)fail('invalid_operation');
    const fields={};
    for(const key of new Set([...Object.keys(old),...Object.keys(next)])){
      const had=own(old,key),has=own(next,key);
      if(had===has&&(!had||isDeepStrictEqual(old[key],next[key])))continue;
      fields[key]={before:{exists:had,...(had?{value:clone(old[key])}:{})},after:{exists:has,...(has?{value:clone(next[key])}:{})}};
    }
    if(Object.keys(fields).length)patches.push({nodeId,fields});
  }
  return patches;
}

function summarizeChanges(actions,addedByAction){
  return actions.map((action,index)=>({type:action.type,index,nodeIds:action.nodeId?[action.nodeId]:[],
    addedIds:action.type==='add'?addedByAction[index]||[]:[]}));
}

function patchReview(op,map,conflict=false){
  return op.patches.map(p=>{
    if(p.before===null){
      const live=map.nodes[p.nodeId];
      return {nodeId:p.nodeId,fields:[{field:'node',label:'新增节点',before:null,
        after:{id:p.after.id,title:p.after.title,children:p.after.children},
        ...(conflict?{current:live?{id:live.id,title:live.title,childCount:live.children?.length||0}:null}:{}),
        ...(conflict?{conflict:!isDeepStrictEqual(live,p.after)}:{})}]};
    }
    const fields=Object.entries(p.fields).map(([key,values])=>{
      const live=map.nodes[p.nodeId],current={exists:!!live&&own(live,key),...(live&&own(live,key)?{value:clone(live[key])}:{})};
      return {field:key,label:labelFor(key),before:values.before.exists?values.before.value:null,
        after:values.after.exists?values.after.value:null,
        ...(conflict?{current:current.exists?current.value:null,conflict:!isDeepStrictEqual(current,values.after)}:{})};
    });
    return {nodeId:p.nodeId,fields};
  });
}

function inverseMap(map,op){
  for(const p of op.patches){
    if(p.before===null){delete map.nodes[p.nodeId];continue;}
    const node=map.nodes[p.nodeId];if(!node)fail('undo_conflict');
    for(const [key,values] of Object.entries(p.fields)){
      if(values.before.exists)node[key]=clone(values.before.value);else delete node[key];
    }
  }
  return Core.validateMap(map);
}

function restoreCopy(current,op){
  const original=Content.unpack(current.library),source=original.maps.find(m=>m.id===op.mapId);
  if(!source||!source.nodes[op.rootId])fail('operation_unavailable');
  // Start with surviving authorized nodes only. Reverse just this operation's
  // recorded fields on the copy, never on a later human version on disk.
  const ids=new Set(op.scopeIdsAfter);
  const map=clone(source);
  for(const p of op.patches){
    if(p.before===null){ids.delete(p.nodeId);continue;}
    const node=map.nodes[p.nodeId];
    if(!node)fail('operation_unavailable');
    for(const [k,v] of Object.entries(p.fields)){
      if(v.before.exists)node[k]=clone(v.before.value);else delete node[k];
    }
  }
  for(const id of ids){
    const node=map.nodes[id];if(!node)fail('operation_unavailable');
    node.children=node.children.filter(child=>ids.has(child));
  }
  const root=map.nodes[op.rootId];
  map.id=Core.uid('map');map.title=String(root.title||source.title||'恢复副本').slice(0,320);
  map.rootId=op.rootId;map.roots=[op.rootId];map.rootPositions={[op.rootId]:{x:0,y:0}};
  map.nodes=Object.fromEntries([...ids].map(id=>[id,map.nodes[id]]));
  map.relations=(map.relations||[]).filter(r=>ids.has(r.from)&&ids.has(r.to));
  map.view={x:0,y:0,k:1};map.updatedAt=new Date().toISOString();
  let valid;
  try{valid=Core.validateMap(map);}catch{fail('operation_unavailable');}
  const recovery={format:'zhijian',version:1,minEditor:Core.requiredEditor({maps:[valid]}),
    libraryId:'qisi-mcp-recovery-'+randomUUID(),activeId:valid.id,maps:[valid],docs:[],snapshots:[],templates:[],
    revision:'',writer:'',updatedAt:''};
  return {fileName:'栖思-MCP-分支恢复副本.qisi.json',libraryText:Core.serializeLibrary(recovery)};
}

export class McpControl {
  constructor({store,libraryId,publish=()=>{},windows=new Map(),now=()=>Date.now()}={}){
    this.store=store;this.libraryId=libraryId;this.publish=publish;this.windows=windows;this.now=now;
    this.undoTickets=new Map();this.pendingReviews=new Map();this.reviewTickets=new Map();
  }

  #discardReview(reviewId){
    this.pendingReviews.delete(reviewId);
    for(const [token,ticket] of this.reviewTickets)if(ticket.reviewId===reviewId)this.reviewTickets.delete(token);
  }

  #pruneReviews(){
    const now=this.now();
    for(const [id,row] of this.pendingReviews)if(row.expiresAt<=now)this.#discardReview(id);
    for(const [token,ticket] of this.reviewTickets)if(ticket.expiresAt<=now)this.reviewTickets.delete(token);
  }

  async heartbeat(value){
    if(!exact(value,['windowId','dirty','editing','busy'],['windowId','dirty','editing','busy'])||
      typeof value.windowId!=='string'||value.windowId.length<8||value.windowId.length>100||
      !['dirty','editing','busy'].every(k=>typeof value[k]==='boolean'))fail('invalid_request');
    const row={dirty:value.dirty,editing:value.editing,busy:value.busy,at:this.now()};
    const dir=path.join(this.store.metaDir,'mcp-windows'),file=path.join(dir,digest(value.windowId)+'.json');
    const temp=path.join(dir,'.'+randomUUID()+'.tmp');
    try{
      await mkdir(dir,{recursive:true,mode:0o700});
      await writeFile(temp,JSON.stringify(row),{flag:'wx',mode:0o600});
      await rename(temp,file);
    }catch(error){await unlink(temp).catch(()=>{});fail('service_unavailable');}
    this.windows.set(value.windowId,row);
    return {ok:true};
  }

  async #assertWindow(){
    const now=this.now(),live=[];
    for(const [key,row] of this.windows){if(now-row.at>4000)this.windows.delete(key);else live.push(row);}
    const dir=path.join(this.store.metaDir,'mcp-windows');
    let files=[];try{files=await readdir(dir);}catch(error){if(error.code!=='ENOENT')fail('window_unavailable');}
    for(const name of files.filter(name=>/^[0-9a-f]{64}\.json$/.test(name))){
      const file=path.join(dir,name);let row;
      try{row=JSON.parse(await readFile(file,'utf8'));}
      catch{await unlink(file).catch(()=>{});continue;}
      if(!row||typeof row.dirty!=='boolean'||typeof row.editing!=='boolean'||typeof row.busy!=='boolean'||!Number.isFinite(row.at)){
        await unlink(file).catch(()=>{});continue;
      }
      if(row.at>now+5000){await unlink(file).catch(()=>{});continue;}
      if(now-row.at>4000){await unlink(file).catch(()=>{});continue;}
      live.push(row);
    }
    if(!live.length)fail('window_unavailable');
    if(live.some(row=>row.dirty||row.editing||row.busy))fail('input_active');
  }

  #grant(state,idValue,current){
    const stateNow=stateOf(state),grant=stateNow.grants.find(row=>row.id===idValue);
    if(!grant||grant.status!=='active')fail('grant_revoked');
    if(grant.expiresAt<=this.now())fail('grant_expired');
    describeScope(current,grant);
    return {state:stateNow,grant};
  }

  async createGrant(value){
    if(!exact(value,['mapId','rootId','reads','actions','baseVersion'],['mapId','rootId','baseVersion'])||
        !id(value.mapId)||!id(value.rootId)||typeof value.baseVersion!=='string')fail('invalid_request');
    const reads=boolFlags(value.reads,READ_KEYS.slice(2),Object.fromEntries(READ_KEYS.map(k=>[k,k==='titles'||k==='structure'])));
    reads.titles=true;reads.structure=true;
    const actions=boolFlags(value.actions,ACTION_KEYS,Object.fromEntries(ACTION_KEYS.map(k=>[k,false])));
    await this.#assertWindow();
    let issued;
    const persisted=await this.store.updateMcpState(this.libraryId,async({current,mcp})=>{
      await this.#assertWindow();
      if(current.library.libraryId!==this.libraryId)fail('grant_revoked');
      if(current.diskVersion!==value.baseVersion)fail('version_conflict');
      const state=stateOf(mcp),map=current.library.maps.find(row=>row.id===value.mapId);
      if(!map||!map.nodes[value.rootId])fail('scope_changed');
      const ids=descendants(map,value.rootId),token=randomBytes(32).toString('base64url');
      const now=this.now();
      const grants=state.grants.map(g=>g.status==='active'&&(g.expiresAt<=now||(g.mapId===value.mapId&&g.rootId===value.rootId))
        ?{...g,status:'revoked',revokedAt:now}:g);
      if(grants.filter(g=>g.status==='active').length>=MAX_GRANTS)fail('grant_limit');
      const grant={id:token,status:'active',libraryId:this.libraryId,mapId:value.mapId,rootId:value.rootId,
        anchorParentId:parentId(map,value.rootId),treeRootId:Core.rootOf(map,value.rootId),scopeIds:ids,
        reads,actions,createdAt:now,expiresAt:now+60*60*1000};
      grants.push(grant);
      issued={grantId:token,expiresAt:grant.expiresAt};
      const active=grants.filter(g=>g.status==='active');
      return {...state,grants:[...grants.filter(g=>g.status!=='active').slice(active.length-MAX_RETAINED_GRANTS),...active]};
    });
    const active=new Set(persisted.grants.filter(row=>row.status==='active').map(row=>row.id));
    for(const [reviewId,review] of this.pendingReviews)if(!active.has(review.grantId))this.#discardReview(reviewId);
    return issued;
  }

  async revoke(value){
    if(!exact(value,['grantId'],['grantId'])||typeof value.grantId!=='string')fail('invalid_request');
    let changed=false;
    await this.store.updateMcpState(this.libraryId,({mcp})=>{
      const state=stateOf(mcp),grants=state.grants.map(g=>{
        if(g.id!==value.grantId||g.status!=='active')return g;
        changed=true;return {...g,status:'revoked',revokedAt:this.now()};
      });
      return {...state,grants};
    });
    if(!changed)fail('grant_revoked');
    for(const [reviewId,review] of this.pendingReviews)if(review.grantId===value.grantId)this.#discardReview(reviewId);
    return {status:'revoked'};
  }

  async uiState(){
    this.#pruneReviews();
    return this.store.withMcpState(({current,mcp})=>{
      const state=stateOf(mcp),maps=new Map(current.library.maps.map(m=>[m.id,m]));
      const grants=state.grants.filter(g=>g.status==='active'&&g.expiresAt>this.now()).map(g=>({grantId:g.id,mapId:g.mapId,
        mapTitle:maps.get(g.mapId)?.title||'已不可用',rootId:g.rootId,
        rootTitle:maps.get(g.mapId)?.nodes?.[g.rootId]?.title||'已不可用',reads:clone(g.reads),actions:clone(g.actions),expiresAt:g.expiresAt}));
      const operations=state.operations.map(op=>({operationId:op.operationId,mapId:op.mapId,rootId:op.rootId,
        mapTitle:maps.get(op.mapId)?.title||'导图已变更',rootTitle:maps.get(op.mapId)?.nodes?.[op.rootId]?.title||'分支已变更',
        at:op.at,versionAfter:op.versionAfter,changes:clone(op.changes),undone:!!op.undoneAt}));
      const pendingReviews=[...this.pendingReviews.values()].map(review=>({reviewId:review.reviewId,mapId:review.mapId,
        rootId:review.rootId,mapTitle:maps.get(review.mapId)?.title||'导图已变更',
        rootTitle:maps.get(review.mapId)?.nodes?.[review.rootId]?.title||'分支已变更',
        operationId:review.operationId,createdAt:review.createdAt,expiresAt:review.expiresAt,
        stale:review.baseVersion!==current.diskVersion||!state.grants.some(g=>g.id===review.grantId&&g.status==='active'&&g.expiresAt>this.now()),
        changes:review.actions.map((change,index)=>({type:change.type,index,nodeId:change.nodeId||null,parentId:change.parentId||null}))}));
      return {grants,operations,pendingReviews};
    });
  }

  async prepare(value){
    if(!exact(value,['grantId'],['grantId'])||typeof value.grantId!=='string')fail('invalid_request');
    await this.#assertWindow();
    return this.store.withMcpState(async({current,mcp})=>{
      await this.#assertWindow();
      const {grant}=this.#grant(mcp,value.grantId,current);
      return readProjection(current,grant);
    });
  }

  async apply(value){return this.#apply(value,null);}

  async #apply(value,approval){
    if(!exact(value,['grantId','operationId','baseVersion','changes'],['grantId','operationId','baseVersion','changes'])||
      typeof value.grantId!=='string'||typeof value.operationId!=='string'||value.operationId.length<1||value.operationId.length>100||
      !/^[A-Za-z0-9_-]+$/.test(value.operationId)||typeof value.baseVersion!=='string'||!value.baseVersion||value.baseVersion.length>128)fail('invalid_request');
    const actions=normalizeChanges(value.changes),requestHash=digest({grantId:value.grantId,operationId:value.operationId,
      baseVersion:value.baseVersion,changes:actions});
    this.#pruneReviews();
    await this.#assertWindow();
    const start=await this.store.withMcpState(async({current,mcp})=>{
      await this.#assertWindow();
      const {state,grant}=this.#grant(mcp,value.grantId,current);
      if(state.operations.some(op=>op.operationId===value.operationId&&op.grantId!==grant.id))fail('operation_id_reused');
      const prior=state.operations.find(op=>op.operationId===value.operationId&&op.grantId===grant.id);
      if(prior){
        verifyOperation(prior);
        if(prior.requestHash!==requestHash)fail('operation_id_reused');
        return {prior,result:{status:'duplicate',operationId:prior.operationId,version:prior.versionAfter}};
      }
      if(current.diskVersion!==value.baseVersion)fail('version_conflict');
      const pending=[...this.pendingReviews.values()].find(row=>row.grantId===grant.id&&row.operationId===value.operationId);
      if(pending){
        if(pending.requestHash!==requestHash)fail('operation_id_reused');
        if(!approval)return {reviewRequired:{status:'pending_human_review',reviewId:pending.reviewId,expiresAt:pending.expiresAt}};
        if(approval.reviewId!==pending.reviewId||approval.requestHash!==requestHash||approval.version!==current.diskVersion||
            approval.expiresAt<=this.now())fail('approval_expired');
      }else if(approval)fail('approval_expired');
      for(const action of actions){
        if(action.type==='add'&&!grant.actions.add||action.type==='rename'&&!grant.actions.rename||action.type==='move'&&!grant.actions.organize)
          fail('action_not_allowed');
      }
      const library=Content.unpack(current.library),map=library.maps.find(row=>row.id===grant.mapId);
      if(!map)fail('scope_changed');
      const crossParent=actions.some(action=>action.type==='move'&&Core.parentOf(map,action.nodeId)?.id!==action.parentId);
      const bulk=actions.filter(action=>action.type==='rename').length>1;
      if((crossParent||bulk)&&!approval){
        applyToMap(clone(map),grant,actions,value.operationId,true);
        if(this.pendingReviews.size>=MAX_PENDING_REVIEWS)fail('review_queue_full');
        const reviewId=randomBytes(24).toString('base64url'),createdAt=this.now(),expiresAt=createdAt+REVIEW_LIFETIME;
        this.pendingReviews.set(reviewId,{reviewId,grantId:grant.id,operationId:value.operationId,mapId:grant.mapId,
          rootId:grant.rootId,baseVersion:value.baseVersion,requestHash,actions,createdAt,expiresAt});
        return {reviewRequired:{status:'pending_human_review',reviewId,expiresAt}};
      }
      const result=applyToMap(map,grant,actions,value.operationId,!!approval);
      library.maps=library.maps.map(row=>row.id===map.id?result.map:row);
      const libraryText=Core.serializeLibrary(library);
      const internalOpId='mcp-'+digest(`${grant.id}\0${value.operationId}`).slice(0,40);
      const req={libraryId:this.libraryId,opId:internalOpId,baseVersion:value.baseVersion,libraryText,
        putIds:[grant.mapId],deleteIds:[],shared:[]};
      return {current,grant,actions,requestHash,scopeIdsAfter:result.scopeIdsAfter,added:result.added,
        addedByAction:result.addedByAction,req};
    });
    if(start.prior)return start.result;
    if(start.reviewRequired)return start.reviewRequired;
    let planned;
    const result=await this.store.commit('documents',start.req,{
      validate:async({current,record})=>{
        await this.#assertWindow();
        const {grant}=this.#grant(record.mcp,value.grantId,current);
        if(grant.id!==start.grant.id||grant.mapId!==start.grant.mapId||grant.rootId!==start.grant.rootId)fail('grant_revoked');
        return grant;
      },
      beforePublish:async({current,record})=>{
        await this.#assertWindow();
        this.#grant(record.mcp,value.grantId,current);
        if(approval){
          const pending=this.pendingReviews.get(approval.reviewId);
          if(!pending||pending.requestHash!==requestHash||pending.expiresAt<=this.now()||approval.expiresAt<=this.now()||
              current.diskVersion!==approval.version)
            fail('approval_expired');
        }
      },
      prepare:({current,projected,record})=>{
        const before=Content.unpack(current.library).maps.find(m=>m.id===start.grant.mapId);
        const after=Content.unpack(projected).maps.find(m=>m.id===start.grant.mapId);
        if(!before||!after)fail('scope_changed');
        const patches=nodePatch(before,after),scopeIdsAfter=descendants(after,start.grant.rootId);
        const state=stateOf(clone(record.mcp)),grant=state.grants.find(g=>g.id===start.grant.id&&g.status==='active');
        if(!grant)fail('grant_revoked');
        grant.scopeIds=scopeIdsAfter;
        const operation={operationId:value.operationId,grantId:grant.id,mapId:grant.mapId,rootId:grant.rootId,
          at:this.now(),versionBefore:current.diskVersion,versionAfter:'f'.repeat(128),requestHash,patchHash:'0'.repeat(64),
          patches,changes:summarizeChanges(start.actions,start.addedByAction),scopeIdsAfter};
        if(state.operations.some(op=>op.operationId===value.operationId))fail('operation_id_reused');
        state.operations=[operation,...state.operations].slice(0,MAX_OPERATIONS);
        if(Buffer.byteLength(JSON.stringify({...record,mcp:state}))>2*1024*1024-65536)fail('mcp_history_full');
        planned={state,operationId:value.operationId,grantId:grant.id};
        return planned;
      },
      applied:({version})=>{
        const operation=planned.state.operations.find(op=>op.operationId===planned.operationId&&op.grantId===planned.grantId);
        if(operation){operation.versionAfter=version;operation.patchHash=digest(operationMaterial(operation));}
        if(approval)this.#discardReview(approval.reviewId);
        return {mcp:planned.state};
      }
    });
    if(result.status==='conflict')fail('version_conflict');
    if(result.status==='rejected')fail(result.code||'request_rejected');
    if(result.status==='applied')this.publish('documents',result);
    if(result.status==='applied')return {status:'applied',operationId:value.operationId,version:result.diskVersion,
      changedIds:planned?.state.operations[0]?.patches.map(p=>p.nodeId)||[],addedIds:start.added};
    if(result.status==='duplicate')return {status:'duplicate',operationId:value.operationId,version:result.diskVersion};
    return {status:'unchanged',operationId:value.operationId,version:result.diskVersion||start.current?.diskVersion};
  }

  async review(value){
    if(!exact(value,['grantId','operationId'],['grantId','operationId'])||typeof value.grantId!=='string'||typeof value.operationId!=='string')fail('invalid_request');
    await this.#assertWindow();
    return this.store.withMcpState(async({current,mcp})=>{
      await this.#assertWindow();
      const {grant,state}=this.#grant(mcp,value.grantId,current);
      const op=state.operations.find(row=>row.operationId===value.operationId&&row.grantId===grant.id);
      if(!op)fail('operation_unavailable');
      verifyOperation(op);
      const currentScope=new Set(grant.scopeIds);
      if(op.scopeIdsAfter.some(id=>!currentScope.has(id)))fail('operation_unavailable');
      const map=current.library.maps.find(m=>m.id===op.mapId);
      if(!map||op.rootId!==grant.rootId||op.mapId!==grant.mapId)fail('operation_unavailable');
      return {status:op.undoneAt?'undone':'recorded',operationId:op.operationId,
        versionBefore:op.versionBefore,versionAfter:op.versionAfter,changes:op.changes,
        diff:patchReview(op,map)};
    });
  }

  async reviewPreview(value){
    if(!exact(value,['reviewId'],['reviewId'])||typeof value.reviewId!=='string')fail('invalid_request');
    this.#pruneReviews();await this.#assertWindow();
    return this.store.withMcpState(async({current,mcp})=>{
      await this.#assertWindow();
      const pending=this.pendingReviews.get(value.reviewId);
      if(!pending||pending.expiresAt<=this.now())fail('review_unavailable');
      const {grant}=this.#grant(mcp,pending.grantId,current);
      if(current.diskVersion!==pending.baseVersion){this.#discardReview(value.reviewId);fail('version_conflict');}
      const library=Content.unpack(current.library),before=library.maps.find(map=>map.id===pending.mapId);
      if(!before)fail('scope_changed');
      const prepared=applyToMap(clone(before),grant,pending.actions,pending.operationId,true);
      const patches=nodePatch(before,prepared.map),approvalToken=randomBytes(32).toString('base64url');
      const expiresAt=this.now()+APPROVAL_LIFETIME;
      for(const [token,ticket] of this.reviewTickets)if(ticket.reviewId===pending.reviewId)this.reviewTickets.delete(token);
      this.reviewTickets.set(approvalToken,{reviewId:pending.reviewId,grantId:pending.grantId,
        operationId:pending.operationId,requestHash:pending.requestHash,version:current.diskVersion,expiresAt});
      const changes=pending.actions.map((change,index)=>{
        const from=change.type==='move'?Core.parentOf(before,change.nodeId):null;
        return {type:change.type,index,nodeId:change.nodeId||null,nodeTitle:change.nodeId?before.nodes[change.nodeId]?.title||'':null,
          fromParentId:from?.id||null,fromParentTitle:from?.title||null,parentId:change.parentId||null,
          parentTitle:change.parentId?before.nodes[change.parentId]?.title||null:null};
      });
      return {status:'ready',reviewId:pending.reviewId,mapId:pending.mapId,rootId:pending.rootId,
        version:current.diskVersion,approvalToken,expiresAt,
        changes,diff:patchReview({patches},prepared.map)};
    });
  }

  async approveReview(value){
    if(!exact(value,['approvalToken'],['approvalToken'])||typeof value.approvalToken!=='string')fail('invalid_request');
    this.#pruneReviews();
    const ticket=this.reviewTickets.get(value.approvalToken);this.reviewTickets.delete(value.approvalToken);
    if(!ticket||ticket.expiresAt<=this.now())fail('approval_expired');
    const pending=this.pendingReviews.get(ticket.reviewId);
    if(!pending||pending.grantId!==ticket.grantId||pending.requestHash!==ticket.requestHash)fail('review_unavailable');
    try{
      const result=await this.#apply({grantId:pending.grantId,operationId:pending.operationId,
        baseVersion:ticket.version,changes:pending.actions},ticket);
      this.#discardReview(ticket.reviewId);
      return result;
    }catch(error){
      const code=error?.mcpCode||error?.rejection;
      if(!['input_active','window_unavailable'].includes(code))this.#discardReview(ticket.reviewId);
      throw error;
    }
  }

  async cancelReview(value){
    if(!exact(value,['reviewId'],['reviewId'])||typeof value.reviewId!=='string')fail('invalid_request');
    const exists=this.pendingReviews.has(value.reviewId);this.#discardReview(value.reviewId);
    if(!exists)fail('review_unavailable');
    return {status:'cancelled'};
  }

  async undoPreview(value){
    if(!exact(value,['operationId'],['operationId'])||typeof value.operationId!=='string')fail('invalid_request');
    await this.#assertWindow();
    const snapshot=await this.store.withMcpState(async({current,mcp})=>{
      await this.#assertWindow();
      const state=stateOf(mcp),op=state.operations.find(row=>row.operationId===value.operationId);
      if(!op)fail('operation_unavailable');verifyOperation(op);
      if(op.undoneAt)fail('operation_undone');
      const map=Content.unpack(current.library).maps.find(m=>m.id===op.mapId);if(!map||!map.nodes[op.rootId])fail('operation_unavailable');
      const diff=patchReview(op,map,true),hasConflict=diff.some(row=>row.fields.some(field=>field.conflict));
      if(hasConflict)return {status:'conflict',operationId:op.operationId,version:current.diskVersion,diff};
      const token=randomBytes(32).toString('base64url'),expiresAt=this.now()+60_000;
      for(const [id,ticket] of this.undoTickets)
        if(ticket.expiresAt<=this.now()||ticket.operationId===op.operationId)this.undoTickets.delete(id);
      this.undoTickets.set(token,{operationId:op.operationId,version:current.diskVersion,expiresAt});
      return {status:'ready',operationId:op.operationId,version:current.diskVersion,approvalToken:token,diff};
    });
    return snapshot;
  }

  async undo(value){
    if(!exact(value,['approvalToken'],['approvalToken'])||typeof value.approvalToken!=='string')fail('invalid_request');
    const ticket=this.undoTickets.get(value.approvalToken);this.undoTickets.delete(value.approvalToken);
    if(!ticket||ticket.expiresAt<=this.now())fail('approval_expired');
    await this.#assertWindow();
    const start=await this.store.withMcpState(async({current,mcp})=>{
      await this.#assertWindow();
      if(current.diskVersion!==ticket.version)fail('version_conflict');
      const state=stateOf(mcp),op=state.operations.find(row=>row.operationId===ticket.operationId);
      if(!op||op.undoneAt)fail('operation_unavailable');verifyOperation(op);
      const library=Content.unpack(current.library),map=library.maps.find(m=>m.id===op.mapId);
      if(!map)fail('operation_unavailable');
      const next=inverseMap(clone(map),op);
      library.maps=library.maps.map(m=>m.id===map.id?next:m);
      const req={libraryId:this.libraryId,opId:'mcp-undo-'+digest(value.approvalToken).slice(0,36),
        baseVersion:current.diskVersion,libraryText:Core.serializeLibrary(library),putIds:[map.id],deleteIds:[],shared:[]};
      return {op,req,current};
    });
    const result=await this.store.commit('documents',start.req,{
      validate:async({current,record})=>{
        await this.#assertWindow();
        if(current.diskVersion!==ticket.version)fail('version_conflict');
        const state=stateOf(record.mcp),op=state.operations.find(row=>row.operationId===ticket.operationId);
        if(!op||op.undoneAt)fail('operation_unavailable');verifyOperation(op);
        const actual=Content.unpack(current.library).maps.find(m=>m.id===op.mapId);
        if(!actual||patchReview(op,actual,true).some(row=>row.fields.some(field=>field.conflict)))fail('undo_conflict');
        return op;
      },
      beforePublish:async({current,record})=>{
        await this.#assertWindow();
        if(current.diskVersion!==ticket.version)fail('version_conflict');
        const state=stateOf(record.mcp),op=state.operations.find(row=>row.operationId===ticket.operationId);
        if(!op||op.undoneAt)fail('operation_unavailable');verifyOperation(op);
        const actual=Content.unpack(current.library).maps.find(m=>m.id===op.mapId);
        if(!actual||patchReview(op,actual,true).some(row=>row.fields.some(field=>field.conflict)))fail('undo_conflict');
      },
      applied:({record,projected,version})=>{
        const state=stateOf(record.mcp),op=state.operations.find(row=>row.operationId===ticket.operationId);
        if(!op||op.undoneAt)fail('operation_unavailable');
        op.undoneAt=this.now();op.undoVersion=version;
        const grant=state.grants.find(row=>row.id===op.grantId&&row.status==='active');
        if(grant){
          const map=Content.unpack(projected).maps.find(row=>row.id===op.mapId);
          if(!map)fail('operation_unavailable');
          // Removing our own additions can shrink a grant. A newly attached
          // human subtree has never been authorized by the user.
          const allowed=new Set(grant.scopeIds);
          grant.scopeIds=descendants(map,op.rootId).filter(id=>allowed.has(id));
        }
        return {mcp:state};
      }
    });
    if(result.status==='conflict')fail('version_conflict');
    if(result.status!=='applied'&&result.status!=='duplicate')fail('undo_conflict');
    if(result.status==='applied')this.publish('documents',result);
    return {status:'undone',operationId:ticket.operationId,version:result.diskVersion};
  }

  async recoveryCopy(value){
    if(!exact(value,['operationId'],['operationId'])||typeof value.operationId!=='string')fail('invalid_request');
    await this.#assertWindow();
    return this.store.withMcpState(async({current,mcp})=>{
      await this.#assertWindow();
      const state=stateOf(mcp),op=state.operations.find(row=>row.operationId===value.operationId);
      if(!op)fail('operation_unavailable');verifyOperation(op);
      return {status:'ready',...restoreCopy(current,op)};
    });
  }

  async toolCall(value){
    if(!exact(value,['name','arguments'],['name','arguments'])||typeof value.name!=='string')fail('invalid_request');
    switch(value.name){
      case 'qisi_prepare_branch': return this.prepare(value.arguments);
      case 'qisi_apply_branch_changes': return this.apply(value.arguments);
      case 'qisi_review_operation': return this.review(value.arguments);
      default: fail('tool_unavailable');
    }
  }

  async uiCall(route,value){
    switch(route){
      case 'window': return this.heartbeat(value);
      case 'state': return this.uiState();
      case 'grant': return this.createGrant(value);
      case 'revoke': return this.revoke(value);
      case 'review-preview': return this.reviewPreview(value);
      case 'review-approve': return this.approveReview(value);
      case 'review-cancel': return this.cancelReview(value);
      case 'undo-preview': return this.undoPreview(value);
      case 'undo': return this.undo(value);
      case 'recovery': return this.recoveryCopy(value);
      default: fail('ui_route_unavailable');
    }
  }
}

export function mcpErrorCode(error){
  const code=error?.mcpCode||error?.rejection;
  if(code==='op_id_reused')return 'operation_id_reused';
  const known=new Set(['invalid_request','state_unavailable','scope_changed','scope_too_large','grant_revoked','grant_expired',
    'grant_limit','action_not_allowed','human_review_required','unsupported_action','id_collision','version_conflict',
    'operation_id_reused','operation_unavailable','operation_tampered','operation_undone','approval_expired','review_unavailable',
    'review_queue_full','undo_conflict','unsupported_action',
    'input_active','window_unavailable','tool_unavailable','request_rejected','invalid_library','unknown_field_change','rich_title_requires_editor',
    'wrong_library','mcp_history_full']);
  return known.has(code)?code:'service_unavailable';
}
