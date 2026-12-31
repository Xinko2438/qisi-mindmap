// Host protocol v2. A serialized library is a source for named changes, never
// permission to replace the rest of the library. Work with expanded image data.
import {isDeepStrictEqual as same} from 'node:util';
import model from './model.cjs';
import Visual from '../src/visual-core.js';
const { Core, Content } = model;
const id = v => typeof v === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(v)
  && !['constructor','prototype','__proto__'].includes(v);
const unique = (a, valid=id) => Array.isArray(a) && a.every(valid) && new Set(a).size===a.length;
const hash = v => typeof v==='string' && /^[0-9a-f]{64}$/.test(v);
const fields = (v, allowed) => v && typeof v==='object' && !Array.isArray(v)
  && Object.keys(v).every(k=>allowed.includes(k));
const sharedKeys = ['docs','templates','snapshots','mapOrder'];

export function check(value, code='invalid_scope') {
  if (!value) throw Object.assign(Error(code),{rejection:code});
}
export function validateEnvelope(req) {
  check(id(req?.libraryId) && id(req.opId) && typeof req.baseVersion==='string' &&
    req.baseVersion.length>0 && req.baseVersion.length<=128,'invalid_operation');
}
// A historic note may exceed the interactive limit. Validate only a short
// projection, without rewriting the original. A request must not introduce
// new over-limit text, including through a template or an undo snapshot.
function oversized(lib) {
  const rows=[];
  for (const m of Content.mapList(lib)) for (const n of Object.values(m.nodes||{}))
    if (typeof n?.note==='string' && n.note.length>Core.LIMITS.note) rows.push(n);
  return rows;
}
export function validateArchive(lib, trusted=lib) {
  const notes=oversized(lib);
  if (!notes.length) return Core.validateLibrary(lib);
  if (lib!==trusted) {
    const allowed=new Set(oversized(trusted).map(n=>n.note));
    check(notes.every(n=>allowed.has(n.note)),'note_too_long');
  }
  const copy=structuredClone(lib);
  for (const n of oversized(copy)) n.note=n.note.slice(0,Core.LIMITS.note);
  return Core.validateLibrary(copy);
}

// Even if the client uses an older validator, never acknowledge a projection
// which silently discarded an extension of the same map or surviving node.
function checkExtensions(before,after) {
  if (!before || !after || before.id!==after.id) return;
  function retained(old,next,kind) {
    for (const key of Core.extensionKeys(old,kind))
      check(Object.hasOwn(next,key) && same(old[key],next[key]),'unknown_field_change');
  }
  retained(before,after,'map');
  for(const [id,node] of Object.entries(before.nodes)) {
    if(Object.hasOwn(after.nodes,id)) retained(node,after.nodes[id],'node');
  }
}

export function project(current, req, maxBytes, validatedCurrent) {
  const {putIds,deleteIds,shared,mode='edit',libraryText}=req;
  check(['edit','replace'].includes(mode) && unique(putIds) && unique(deleteIds)
    && unique(shared,k=>sharedKeys.includes(k)));
  check(typeof libraryText==='string' && Buffer.byteLength(libraryText)<=maxBytes,'invalid_library');
  const data=JSON.parse(libraryText);
  check(data.libraryId===current.libraryId,'wrong_library');
  check(data.format===current.format && data.version===current.version,'invalid_library');
  // Reject a future editor schema before requiredEditor can recompute it.
  validateArchive(data,current);
  // unpack returns its input unchanged when there are no pooled images.
  // Keep the before-image immutable even for a text-only library.
  const input=Content.unpack(data), base={...Content.unpack(current)};
  // The writer has already compared baseVersion under the document lock.
  // Reuse unchanged snapshots from that exact generation, never from a
  // client cache or by matching a title. Reject an incomplete manifest.
  if(Object.hasOwn(req,'snapshotOrder')) {
    const order=req.snapshotOrder;
    check(mode==='edit' && shared.includes('snapshots') && unique(order) &&
      order.length<=8 && Array.isArray(input.snapshots),'invalid_snapshots');
    const changed=new Map(input.snapshots.map(s=>[s.id,s]));
    const old=new Map((base.snapshots||[]).map(s=>[s.id,s]));
    check(changed.size===input.snapshots.length && old.size===(base.snapshots||[]).length &&
      [...changed.keys()].every(id=>order.includes(id)),'invalid_snapshots');
    input.snapshots=order.map(id=>{
      check(changed.has(id)||old.has(id),'invalid_snapshots');
      return changed.get(id)||old.get(id);
    });
  }
  const source=new Map(input.maps.map(m=>[m.id,m]));
  check(source.size===input.maps.length && input.maps.every(m=>id(m.id)));
  const maps=new Map(base.maps.map(m=>[m.id,m]));
  // A request may omit unrelated maps but must not smuggle changes outside
  // its write set. Validate BEFORE rotating a backup or recording a receipt.
  // The editor normalizes old maps on read. Accept that exact representation
  // too, without treating a legacy projection (e.g. a shortened note) as data.
  const baseline=oversized(current).length?base:(validatedCurrent||validateArchive(current));
  const canonical=new Map(baseline.maps.map(m=>[m.id,m]));
  const content=({view,updatedAt,...rest})=>rest;
  const changed=new Set();
  for (const [key,map] of source) {
    const before=maps.get(key);
    if (putIds.includes(key)) checkExtensions(before,map);
    if (!before || (!same(content(map),content(before)) &&
        !same(content(map),content(canonical.get(key))))) {
      check(putIds.includes(key),'undeclared_change');
      changed.add(key);
    }
  }
  let effective=changed.size>0 || deleteIds.length>0;
  for (const key of ['docs','templates','snapshots']) {
    if (!Object.hasOwn(input,key)) continue;
    if (!same(input[key],base[key]??[]) && !same(input[key],baseline[key]??[])) {
      check(shared.includes(key),'undeclared_change');
      effective=true;
    }
  }
  // Compare only the order of submitted ids. A partial payload is not a
  // request to reorder absent maps. New ids append unless mapOrder is explicit.
  const supplied=[...source.keys()];
  const implicit=[...maps.keys()].filter(k=>source.has(k)).concat(putIds.filter(k=>!maps.has(k)));
  if (!same(supplied,implicit)) {
    check(shared.includes('mapOrder'),'undeclared_change');
    effective=true;
  }
  for (const key of deleteIds) {
    check(maps.has(key) && !source.has(key),'invalid_delete');
    maps.delete(key);
  }
  for (const key of putIds) {
    const map=source.get(key);
    check(map);
    if (!changed.has(key) && mode==='edit') continue;
    // Never publish another window's camera over an existing map.
    maps.set(key, maps.has(key) && mode==='edit' ? {...map,view:maps.get(key).view} : map);
  }
  // Replacement still requires explicit enumeration of removals.
  if (mode==='replace') check(putIds.length===source.size && shared.length===sharedKeys.length);
  if (shared.includes('mapOrder') || mode==='replace') {
    check(source.size===maps.size && [...maps.keys()].every(k=>source.has(k)),'incomplete_order');
    base.maps=[...source.keys()].map(key=>maps.get(key));
  } else base.maps=[...maps.values()];
  check(base.maps.length>0,'empty_library');
  if (mode==='replace' || !maps.has(base.activeId))
    base.activeId=maps.has(input.activeId)?input.activeId:base.maps[0].id;
  for (const key of shared) {
    if (key==='mapOrder') continue;
    check(Array.isArray(input[key]));
    if (key==='templates' || key==='snapshots') {
      const old=new Map((base[key]||[]).map(row=>[row.id,row.map]));
      for (const row of input[key]) checkExtensions(old.get(row.id),row.map);
    }
    base[key]=input[key];
  }
  for (const key of ['revision','writer','updatedAt']) {
    check(typeof input[key]==='string','invalid_library');
    base[key]=input[key];
  }
  // Validate the reconstructed whole, including retained maps and attachments.
  const text=Core.serializeLibrary(base);
  const packed=JSON.parse(text);
  const valid=validateArchive(packed,current);
  check(valid.docs.length===(base.docs||[]).length && valid.snapshots.length===(base.snapshots||[]).length,
    'invalid_shared_data');
  return effective ? packed : null;
}

export const emptyStyles = () => ({
  schemaVersion:2,items:[],defaultId:null,sources:{},defaultCandidates:[],defaultResolved:false
});
export function upgradeStyles(state) {
  validateStyles(state,true);
  return {...state,schemaVersion:2,items:state.items.map(t=>({...t,kind:'theme'}))};
}

export function validateStyles(state,legacy=false) {
  check(fields(state,Object.keys(emptyStyles())) && state.schemaVersion===(legacy?1:2) &&
    Array.isArray(state.items) && typeof state.defaultResolved==='boolean' &&
    state.sources && typeof state.sources==='object' && !Array.isArray(state.sources),'invalid_styles');
  const ids=new Set(),themes=new Set();
  for (const t of state.items) {
    check(t && id(t.id) && !ids.has(t.id) && typeof t.name==='string' && t.name.length<=40,'invalid_styles');
    ids.add(t.id);
    if (!legacy && t.kind==='levels') {
      check(fields(t,['id','name','kind','levelStyles']) && t.levelStyles,'invalid_levels');
    } else {
      const keys=['id','name','layout','appearance'];
      if (!legacy) keys.push('kind','levelStyles');
      check(fields(t,keys) && (legacy || t.kind==='theme') && ['both','left','right'].includes(t.layout)
        && t.appearance && typeof t.appearance==='object','invalid_theme');
      const normalized=Visual.normalizeAppearance(t.appearance);
      check(fields(t.appearance,[...Object.keys(normalized),'fontFamily']),'invalid_appearance');
      themes.add(t.id);
    }
    if (t.levelStyles!==undefined) Visual.validateLevelStyles(t.levelStyles);
  }
  check((state.defaultId===null || themes.has(state.defaultId)) &&
    unique(state.defaultCandidates,k=>themes.has(k)) &&
    (!state.defaultResolved || !state.defaultCandidates.length),'invalid_default');
  for (const [key,source] of Object.entries(state.sources)) {
    // Deleted styles keep their original fingerprint mapping to prevent revival.
    check(id(key) && fields(source,['fingerprint','entries']) && hash(source.fingerprint)
      && Array.isArray(source.entries) && source.entries.every(entry=>
        fields(entry,['id','fingerprint']) && id(entry.id) && hash(entry.fingerprint)),'invalid_source');
  }
}

export const emptySections=()=>({schemaVersion:1,sections:[],membership:{}});
const cleanName=value=>typeof value==='string'?value.trim().normalize('NFC'):'';
export function validateSections(state) {
  check(fields(state,Object.keys(emptySections())) && state.schemaVersion===1 &&
    Array.isArray(state.sections) && state.membership && typeof state.membership==='object' &&
    !Array.isArray(state.membership),'invalid_sections');
  const ids=new Set(),names=new Set();
  for(const row of state.sections) {
    check(fields(row,['id','name']) && id(row.id) && !ids.has(row.id),'invalid_section');
    check(row.name && row.name===cleanName(row.name),'invalid_name');
    const name=row.name.toLowerCase();
    check(!names.has(name),'duplicate_name');
    ids.add(row.id);names.add(name);
  }
  for(const [mapId,sectionId] of Object.entries(state.membership))
    check(id(mapId) && ids.has(sectionId),'invalid_membership');
}

// Membership is keyed only by durable map id. Never derive a document removal
// from a missing row. Stale links are invisible and pruned on the next change.
export function visibleSections(state,files) {
  const membership=Object.fromEntries(Object.entries(state.membership).filter(([key])=>files.has(key)));
  return {...state,membership};
}
export function applySection(state,action,files) {
  const next=structuredClone(visibleSections(state,files));
  const {type,id:key,name,mapId,sectionId}=action||{};
  const byId=k=>next.sections.find(s=>s.id===k);
  if (type==='assign') {
    check(fields(action,['type','mapId','sectionId']) && id(mapId),'invalid_action');
    check(files.has(mapId),'missing_map');
    if (sectionId===null) delete next.membership[mapId];
    else {
      check(id(sectionId) && byId(sectionId),'missing_section');
      next.membership[mapId]=sectionId;
    }
  } else {
    check(id(key) && fields(action,type==='remove'?['type','id']:['type','id','name']),'invalid_action');
    const found=byId(key);
    if (type==='create') {
      check(!found,'duplicate_id');
      next.sections.push({id:key,name:cleanName(name)});
    } else if (type==='rename') {
      check(found,'missing_section');
      found.name=cleanName(name);
    } else if (type==='remove') {
      check(found,'missing_section');
      next.sections=next.sections.filter(s=>s.id!==key);
      for(const [k,v] of Object.entries(next.membership)) if(v===key) delete next.membership[k];
    } else check(false,'invalid_action');
  }
  validateSections(next);
  return next;
}
