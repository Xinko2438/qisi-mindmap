/* Shared style state. No maps, DOM, storage, or host calls. */
(function(global){
'use strict';
const empty=()=>({schemaVersion:2,items:[],defaultId:null,sources:{},defaultCandidates:[],defaultResolved:false});
const validId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(id)&&!['__proto__','constructor','prototype'].includes(id);
const layoutOk=value=>['both','left','right'].includes(value);
const find=(s,id)=>s.items.find(t=>t.id===id);
const visual=typeof module!=='undefined'&&module.exports?require('../src/visual-core.js'):global.ZVisual;
const rules=t=>t.levelStyles===undefined?{}:visual.validateLevelStyles(t.levelStyles);
const styleKey=t=>JSON.stringify([t.layout,t.appearance,rulesKey(t)]);
function rulesKey(t){
 const r=rules(t);
 return JSON.stringify([r.root,r.first,r.deeper]);
}
function snapshot(t){
 const levelStyles=rules(t);
 if(t.kind==='levels')return {kind:'levels',levelStyles};
 const style={layout:t.layout,appearance:visual.normalizeAppearance(t.appearance)};
 if(Object.keys(levelStyles).length)style.levelStyles=levelStyles;
 return style;
}
function apply(map,template){
 const style=snapshot(template);
 if(style.kind!=='levels'){map.layout=style.layout;map.appearance=style.appearance;}
 if(style.levelStyles&&Object.keys(style.levelStyles).length)map.levelStyles=style.levelStyles;
 else delete map.levelStyles;
}

function create(normalize){
 // An existing v2 key is authoritative, even if empty or broken. Never revive a v1 deletion.
 function legacy(v1,v2){
  const items=[];
  let raw;
  try{raw=JSON.parse(v2===null?v1:v2);}catch{return {items,defaultId:null,invalid:true};}
  if(!Array.isArray(raw?.items))return {items,defaultId:null,invalid:v2!==null||v1!==null};
  for(const t of raw.items){
   if(!t||typeof t.id!=='string'||t.id.length>120||typeof t.name!=='string'||!layoutOk(t.layout))continue;
   try{items.push({id:t.id,name:t.name.slice(0,40)||'模板',layout:t.layout,appearance:normalize(t.appearance)});}catch{}
  }
  const defaultId=raw.defaultId&&items.some(t=>t.id===raw.defaultId)?raw.defaultId:null;
  return {items,defaultId,invalid:items.length!==raw.items.length};
 }
 function checked(state){
  if(![1,2].includes(state?.schemaVersion)||!Array.isArray(state.items)||!state.sources||typeof state.sources!=='object'||
     Array.isArray(state.sources)||!Array.isArray(state.defaultCandidates)||typeof state.defaultResolved!=='boolean')throw Error('Invalid style state');
  const ids=new Set(),themes=new Set();
  const items=state.items.map(t=>{
   if(!validId(t.id)||ids.has(t.id)||typeof t.name!=='string'||t.name.length>40)throw Error('Invalid style item');
   ids.add(t.id);
   const legacy=state.schemaVersion===1,kind=legacy?'theme':t.kind;
   const allowed=kind==='levels'?['id','name','kind','levelStyles']:['id','name','layout','appearance',...(legacy?[]:['kind','levelStyles'])];
   if(Object.keys(t).some(key=>!allowed.includes(key)))throw Error('Unknown style field');
   if(kind==='levels'&&t.levelStyles)return {id:t.id,name:t.name,...snapshot(t)};
   if(kind!=='theme'||!layoutOk(t.layout))throw Error('Invalid theme');
   themes.add(t.id);
   return {id:t.id,name:t.name,kind,...snapshot(t)};
  });
  if((state.defaultId!==null&&!themes.has(state.defaultId))||state.defaultCandidates.some(id=>!themes.has(id)))throw Error('Unknown default style');
  return {...state,schemaVersion:2,items};
 }
 function forNewMap(s){
  const t=find(s,s.defaultId);
  return t&&t.kind!=='levels'?snapshot(t):null;
 }
 return {legacy,checked,forNewMap};
}

// Digest only validated fields. Including id and name preserves intentional copies.
async function source(sourceId,old,digest){
 if(!validId(sourceId))throw Error('Invalid style source');
 const entries=await Promise.all(old.items.map(async item=>({item,fingerprint:await digest(JSON.stringify(item))})));
 const fingerprint=await digest(JSON.stringify([old.defaultId,entries.map(e=>e.fingerprint)]));
 return {sourceId,entries,fingerprint,defaultId:old.defaultId};
}
function uniqueName(name,names){
 if(!names.has(name))return name;
 for(let n=2;;n++){
  const suffix='（'+n+'）',next=name.slice(0,40-suffix.length)+suffix;
  if(!names.has(next))return next;
 }
}
function migrate(state,src){
 if(!src||state.sources[src.sourceId]?.fingerprint===src.fingerprint)return state;
 const items=state.items.slice(),ids=new Set(items.map(t=>t.id)),names=new Set(items.map(t=>t.name));
 // Keep old mappings after deletion: changed snapshots and delayed peers cannot resurrect them.
 const known=new Map(),own=new Map();
 for(const [sourceId,record] of Object.entries(state.sources)){
  for(const {id,fingerprint} of record.entries){
   known.set(fingerprint,id);ids.add(id);
   if(sourceId===src.sourceId)own.set(fingerprint,id);
  }
 }
 let candidate=null;
 for(const {item,fingerprint} of src.entries){
  let id=known.get(fingerprint);
  if(!id){
   id=item.id;
   if(!validId(id)||ids.has(id)){
    id='style-'+fingerprint;
    for(let n=2;ids.has(id);n++)id='style-'+fingerprint+'-'+n;
   }
   const name=uniqueName(item.name,names);
   items.push({...item,id,name,kind:'theme'});ids.add(id);names.add(name);known.set(fingerprint,id);
  }
  own.set(fingerprint,id);
  if(!candidate&&item.id===src.defaultId)candidate=id;
 }
 const entries=Array.from(own,([fingerprint,id])=>({fingerprint,id}));
 const sources={...state.sources,[src.sourceId]:{fingerprint:src.fingerprint,entries}};
 const next={...state,items,sources},item=find(next,candidate);
 if(!item||state.defaultResolved)return next;
 if(!state.defaultId)return {...next,defaultId:candidate};
 const choices=state.defaultCandidates.length?state.defaultCandidates:[state.defaultId];
 if(choices.some(id=>styleKey(find(next,id))===styleKey(item)))return next;
 return {...next,defaultCandidates:[...choices,candidate]};
}

// Keeping the provisional default can resolve a disagreement without changing
// defaultId. A click made before that decision must not silently supersede it.
const decisionKey=s=>JSON.stringify([s.defaultResolved,s.defaultCandidates]);
function sameDefault(s,action){
 return s.defaultId===action.expectedDefault&&
  (action.expectedDecision===undefined||action.expectedDecision===decisionKey(s));
}
function sameTarget(s,action){
 const item=find(s,action.id);
 return !!item&&item.kind!=='levels'&&
  (action.expectedStyle===undefined||styleKey(item)===action.expectedStyle);
}
// A reply may be lost after the host has applied the operation. Match the
// original id and snapshot, never just the name or the current canvas.
function satisfied(s,action){
 const {type,id}=action;
 if(type==='save'||type==='saveDefault'){
  const item=find(s,id);
  return !!item&&styleKey(item)===styleKey(action.style)&&(type==='save'||s.defaultId===id&&s.defaultResolved);
 }
 if(type==='choose'||type==='resolve')return s.defaultResolved&&s.defaultId===id&&sameTarget(s,action);
 if(type==='clear')return s.defaultResolved&&s.defaultId===null;
 return false;
}

// Replay intent on the latest state. A stale click must never toggle a newer decision.
function change(s,action){
 const {type,id}=action;
 if(type==='save'||type==='saveDefault'){
  if(type==='saveDefault'&&(action.style.kind==='levels'||!sameDefault(s,action)))return s;
  if(!validId(id)||find(s,id))throw Error('Style id already used');
  const names=new Set(s.items.map(t=>t.name));
  const kind=action.style.kind==='levels'?'levels':'theme',prefix=kind==='levels'?'层级 ':'模板 ';
  let n=1;while(names.has(prefix+n))n++;
  const t={id,name:prefix+n,kind,...snapshot(action.style)};
  return {...s,items:[...s.items,t],...(type==='saveDefault'?{defaultId:id,defaultCandidates:[],defaultResolved:true}:{})};
 }
 if(!find(s,id))return s;
 if(type==='remove'){
  const items=s.items.filter(t=>t.id!==id);
  if(s.defaultId===id)return {...s,items,defaultId:null,defaultCandidates:[],defaultResolved:true};
  const rest=s.defaultCandidates.filter(x=>x!==id);
  if(rest.length===1)return {...s,items,defaultCandidates:[],defaultResolved:true};
  return {...s,items,defaultCandidates:rest};
 }
 if(type==='resolve'&&(!s.defaultCandidates.includes(id)||s.defaultResolved))return s;
 if(type==='resolve'||type==='choose'||type==='clear'){
  if(!sameTarget(s,action)||!sameDefault(s,action)||type==='clear'&&s.defaultId!==id)return s;
  return {...s,defaultId:type==='clear'?null:id,defaultCandidates:[],defaultResolved:true};
 }
 throw Error('Invalid style action');
}
const api={empty,create,source,migrate,change,satisfied,styleKey,rulesKey,snapshot,apply,validId,decisionKey,sameDefault,sameTarget};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
else global.QisiStyleDefaultsCore=api;
})(typeof globalThis!=='undefined'?globalThis:this);
