/* A branch color controls outgoing edges and cascades down the edited subtree. */
(function(global){
'use strict';
function cascade(m,ids){
 // Capture explicit targets before propagation. All changes stay in the caller's
 // draft, so one color choice remains one undo step, including hidden descendants.
 const targets=new Map();
 for(const id of ids||[])if(m.nodes[id])targets.set(id,m.nodes[id].color);
 const covered=new Set();
 for(const [start,value] of targets){
  if(covered.has(start))continue;
  const stack=[[start,value]];
  while(stack.length){
   const [id,inherited]=stack.pop(),n=m.nodes[id];if(!n||covered.has(id))continue;
   covered.add(id);const color=targets.has(id)?targets.get(id):inherited;
   if(color===undefined)delete n.color;else n.color=color;
   for(const child of n.children||[])stack.push([child,color]);
  }
 }
 return m;
}
function install(C,G){
 if(!C||!G||C.__qisiOutgoingBranches)return;
 const layout=C.layout,edge=G.edgeMarkup,svg=G.svgDocument;
 C.layout=function(source,options={}){
  // Automatic palette selection is independent of manual outgoing overrides.
  const nodes={},parents={};
  for(const [id,n] of Object.entries(source.nodes)){
   nodes[id]={...n};delete nodes[id].color;
   for(const child of n.children||[])parents[child]=id;
  }
  const l=layout({...source,nodes},options),resolved=new Map();
  function outgoing(id){
   if(!id||!source.nodes[id])return undefined;
   if(resolved.has(id))return resolved.get(id);
   const value=source.nodes[id].color||outgoing(parents[id]);resolved.set(id,value);return value;
  }
  for(const b of l.nodes){
   const automatic=b.color;
   b.qisiIncomingColor=outgoing(parents[b.id])||automatic;
   b.color=outgoing(b.id)||automatic;
  }
  return l;
 };
 function incoming(m,a,b){return m.nodes[a.id]?.color||b.qisiIncomingColor||b.color;}
 G.edgeMarkup=function(m,a,b){return edge(m,a,{...b,color:incoming(m,a,b)});};
 G.svgDocument=function(m,l,showRelations=true){
  const byId={...l.byId};
  for(const e of l.edges){const a=l.byId[e.from],b=l.byId[e.to];byId[e.to]={...b,color:incoming(m,a,b)};}
  return svg(m,{...l,byId},showRelations);
 };
 Object.defineProperty(C,'__qisiOutgoingBranches',{value:true});
}
function installEditing(C,Appearance,Inspector,Preview){
 if(!C||C.__qisiCascadeEditing)return;
 function wrapCreator(plugin,kind){
  if(!plugin)return;
  const create=plugin.create;
  plugin.create=function(api){
   const commit=api.commit;
   return create({...api,commit(mutator,label,options={}){
    const group=String(options.group||'');
    const match=kind==='appearance'&&/^appearance:/.test(group)&&group.match(/:(node|branch|map|selected):color$/);
    const batch=kind==='inspector'&&/^batch:.*:color$/.test(group);
    if(!match&&!batch)return commit(mutator,label,options);
    // Use edit intent, not old/new inequality: selecting black again must also
    // update previously colored descendants when the root is already black.
    const ids=batch?[...(api.state.multiSelection||[])]:match[1]==='map'?C.rootIds(api.map()):[api.state.sel];
    return commit(m=>{mutator(m);cascade(m,ids);},label,options);
   }});
  };
 }
 wrapCreator(Appearance,'appearance');wrapCreator(Inspector,'inspector');
 if(Preview){
  const trial=Preview.trial;
  Preview.trial=function(source,spec){
   const m=trial(source,spec);
   if(spec.kind==='node'&&spec.field==='color')return C.validateMap(cascade(m,spec.ids));
   return m;
  };
 }
 Object.defineProperty(C,'__qisiCascadeEditing',{value:true});
}
const api={install,installEditing,cascade};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
else {global.QisiBranchColor=api;install(global.ZCore,global.ZGraphics);installEditing(global.ZCore,global.ZAppearance,global.ZInspector,global.ZPreviewCore);}
})(typeof globalThis!=='undefined'?globalThis:this);
