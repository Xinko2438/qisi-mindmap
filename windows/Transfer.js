// Executed only in two empty in-memory documents in the same WebView profile.
// Read a single library's settings and recovery records. Never overwrite them.
async function transfer(id, incoming) {
  const prefix='zhijian:v1:'+id+':';
  const marker=prefix+'profile-import-v1';
  if (incoming && localStorage.getItem(marker)) return true;
  const keys=Object.keys(localStorage).filter(k=>k.startsWith(prefix) && k!==prefix+'previous' && k!==marker);
  const exists=(await indexedDB.databases()).some(d=>d.name==='qisi-recovery-v1');
  const records=async callback=>{
    const db=await new Promise((ok,fail)=>{
      const req=indexedDB.open('qisi-recovery-v1',1);
      req.onupgradeneeded=()=>req.result.createObjectStore('drafts',{keyPath:'key'});
      req.onsuccess=()=>ok(req.result);
      req.onerror=req.onblocked=()=>fail(Error('database unavailable'));
    });
    try {
      return await new Promise((ok,fail)=>{
        const tx=db.transaction('drafts',incoming?'readwrite':'readonly',{durability:'strict'});
        const store=tx.objectStore('drafts');
        const req=store.getAll();
        req.onsuccess=()=>callback(store,req.result);
        tx.oncomplete=()=>ok(req.result.filter(r=>r.key.startsWith(prefix+'draft:v1:')));
        tx.onabort=()=>fail(Error('transfer failed'));
      });
    } finally {db.close();}
  };
  if(!incoming) return {prefs:keys.map(k=>[k,localStorage.getItem(k)]),rows:exists?await records(()=>{}):[]};
  for(const [k,v] of incoming.prefs) {
    if(k.startsWith(prefix)&&localStorage.getItem(k)===null)localStorage.setItem(k,v);
  }
  if(incoming.rows.length) await records((store,rows)=>{
    const seen=new Set(rows.map(r=>r.key));
    for (const row of incoming.rows) if(row.key.startsWith(prefix+'draft:v1:')&&!seen.has(row.key))store.add(row);
  });
  if(localStorage.getItem(prefix+'full-layouts')===null)localStorage.setItem(prefix+'full-layouts','true');
  localStorage.setItem(marker,'1');
  return true;
}