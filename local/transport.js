// This script exists only on a disk-backed page. No host, state or URL is
// captured by portable HTML export.
(() => {
  'use strict';
  const {libraryId,client}=JSON.parse(document.getElementById('qisi-disk-state').textContent);
  const archive=new Set();
  function rememberLongNotes(library) {
    for (const m of [...library.maps,...(library.templates||[]).map(t=>t.map),...(library.snapshots||[]).map(s=>s.map)])
      for (const n of Object.values(m?.nodes||{}))
        if (typeof n?.note==='string' && n.note.length>100000) archive.add(n.note);
  }
  rememberLongNotes(JSON.parse(document.getElementById('seed').textContent));
  const docs=new Set(),styles=new Set(),sections=new Set();
  let stream;
  function emit(list,data) {
    for (const cb of list) queueMicrotask(()=>{ if (list.has(cb)) cb(data); });
  }
  function connect() {
    if (stream || !window.EventSource || !(docs.size || styles.size || sections.size)) return;
    stream=new EventSource('/api/qisi/events');
    stream.onmessage=e=>emit(docs,{diskVersion:e.data});
    stream.addEventListener('styles',e=>emit(styles,{version:e.data}));
    stream.addEventListener('sections',e=>emit(sections,{version:e.data}));
    stream.addEventListener('mcp',e=>window.__qisiMcpUI?.activity(Number(e.data)));
  }
  function disconnect() { stream?.close();stream=null; }
  function subscribe(list,cb) {
    list.add(cb);
    connect();
    return ()=>{list.delete(cb);if (!docs.size && !styles.size && !sections.size) disconnect();};
  }
  window.addEventListener('pagehide',disconnect);
  window.addEventListener('pageshow',connect);

  async function request(route,req,signal) {
    const headers={'X-Qisi-Protocol':'2','X-Qisi-Client':client,'X-Qisi-Library':libraryId};
    if (req) {
      if (req.libraryId!==libraryId) return {status:'rejected',code:'wrong_library',message:'图库已更换'};
      headers['X-Qisi-Base-Version']=req.baseVersion;
      headers['Content-Type']='application/json';
    }
    const response=await fetch('/api/qisi/'+route,{
      method:req?'PUT':'GET',headers,body:req?JSON.stringify(req):undefined,
      cache:'no-store',redirect:'error',signal:signal || AbortSignal.timeout(20000)
    });
    if (response.headers.get('X-Qisi-Protocol')!=='2') throw Error('Incompatible Qisi service');
    const data=await response.json();
    if (req && [409,412,413,422,428].includes(response.status) &&
        ['conflict','rejected'].includes(data.status)) return data;
    if (!response.ok || data.libraryId!==libraryId) throw Error('Qisi request unconfirmed');
    if (req && (data.opId!==req.opId || !['applied','duplicate','unchanged'].includes(data.status)))
      throw Error('Missing Qisi receipt');
    return data;
  }
  window.__qisiHostV2={
    legacyNote:note=>archive.has(note),
    documents:{
      scopedSnapshots:true,
      version:signal=>request('version',null,signal),
      async read() {
        const {library,diskVersion}=await request('library');
        if (library?.libraryId!==libraryId || !diskVersion) throw Error('Unexpected library');
        rememberLongNotes(library);
        return {libraryId,diskVersion,libraryText:JSON.stringify(library)};
      },
      commit:req=>request('library',req),
      receipt:opId=>request('receipt/'+encodeURIComponent(opId)),
      subscribe:cb=>subscribe(docs,cb)
    },
    sections:{
      read:()=>request('sections'),
      commit:req=>request('sections',req),
      subscribe:cb=>subscribe(sections,cb)
    },
    styles:{
      read:()=>request('styles'),
      commit:req=>request('styles',req),
      subscribe:cb=>subscribe(styles,cb)
    }
  };
})();
