// Runs only on the local server. Remove the bootstrap before portable export.
(() => {
'use strict';
const host = window.__qisiLocalHost || {};
if(!host.openFolder && navigator.platform.startsWith('Win'))host.openFolder=async()=>{
  try{
    const r=await fetch('/api/qisi/open-maps-folder',{method:'POST',headers:{'X-Qisi-Folder':'open'}});
    if(!r.ok)throw Error();
  }catch{api.toast('无法打开导图文件夹，请检查栖思是否正在运行。',true);}
};
delete window.__qisiLocalHost;
const updater = window.__qisiUpdate;
delete window.__qisiUpdate;
const state = document.getElementById('qisi-disk-state');
const initialPayload = JSON.parse(state.textContent);
state.remove();
document.currentScript.remove();
const QISI_KEY = 'zhijian:v1:' + JSON.parse(initialPayload.libraryText).libraryId;
const QISI_PREV_KEY = QISI_KEY + ':previous';
const mem = new Map([[QISI_KEY, initialPayload.libraryText]]);
const {getItem:origGet,setItem:origSet,removeItem:origRemove} = Storage.prototype;

const prefix = QISI_KEY + ':draft:v1:';
const ownKey = prefix + crypto.randomUUID();
const byId = id => document.getElementById(id);
let api, inline, tables, pillEl, draftsButton;
let knownDiskVersion = initialPayload.diskVersion;
let confirmed = initialPayload.libraryText, localConfirmed = confirmed;
let latestPending = null, inFlight = null, uncertain = null;
let disconnected = false, diskOutdated = false, flushError = false, checking = false, reconciling = false;
let generation = 0, reloading = false, retryRequested = false;
let journal = null, durable = true, unavailable = false, sequence = 0;
let pendingWrite = Promise.resolve(), useDatabase = false;
let restored = null;

// Small entries survive even synchronous close. Large/image-heavy ones use a strict
// IndexedDB transaction; do not permit an intentional reload before it commits.
const dbPromise = new Promise((resolve, reject) => {
  const open = indexedDB.open('qisi-recovery-v1', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('drafts', {keyPath:'key'});
  open.onsuccess = () => resolve(open.result);
  open.onerror = open.onblocked = () => reject(Error('draft store unavailable'));
}).catch(() => null);

async function transaction(mode, run) {
  const db = await dbPromise;
  if (!db) throw Error('draft store unavailable');
  return new Promise((resolve, reject) => {
    const tx = db.transaction('drafts', mode, {durability:'strict'});
    const req = run(tx.objectStore('drafts'));
    tx.oncomplete = () => resolve(req?.result);
    tx.onabort = () => reject(tx.error);
  });
}

function persist(next) {
  if (!unavailable && journal?.text === next?.text && journal?.extras === next?.extras &&
      journal?.against === next?.against) return;
  const seq = ++sequence;
  journal = next && {...next, key:ownKey, seq, at:Date.now()};
  durable = false;
  unavailable = false;
  const row = journal;
  if (!useDatabase) {
    try {
      if (row) origSet.call(localStorage, ownKey, JSON.stringify(row));
      else origRemove.call(localStorage, ownKey);
      durable = true;
      return;
    } catch { useDatabase = true; }
  }
  // Never let an earlier async completion erase a later draft or mark it safe.
  pendingWrite = pendingWrite.then(async () => {
    if (seq !== sequence) return;
    try {
      await transaction('readwrite', store => row ? store.put(row) : store.delete(ownKey));
      try { origRemove.call(localStorage, ownKey); } catch {}
      if (seq === sequence) durable = true;
    } catch {
      if (seq === sequence) unavailable = !!row;
    }
    paint();
  });
}

async function recoverable(baseText, verified = true) {
  const all = new Map();
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix) || key === ownKey) continue;
      try { const row = JSON.parse(origGet.call(localStorage,key)); if (row.key === key) all.set(key,row); } catch {}
    }
  } catch {}
  try {
    for (const row of await transaction('readonly', store => store.getAll())) {
      if (row.key.startsWith(prefix) && row.key !== ownKey && (!all.has(row.key) || all.get(row.key).seq < row.seq)) all.set(row.key,row);
    }
  } catch {}
  if (!all.size) return [];
  const base = unpack(baseText);
  const rows = [];
  for (const row of all.values()) {
    try {
      // Legacy entries included the active map even for just a camera move.
      // Only compare maps this window protected, not the rest of an old library.
      const receiptKey = QISI_KEY + ':matched:' + row.key.slice(prefix.length);
      const receipt = row.at + '/' + row.seq;
      try { if (origGet.call(localStorage,receiptKey) === receipt) continue; } catch {}
      const snapshot = unpack(row.text);
      const candidates = snapshot.maps.filter(m => row.ids.includes(m.id));
      const maps = changedMaps({maps:candidates},base);
      const shared = (row.shared || ['templates','docs','snapshots']).filter(k =>
        !equal(sharedValue(snapshot,k),sharedValue(base,k)));
      if (maps.length || shared.length || row.extras) {
        rows.push({...row,ids:maps.map(m => m.id),shared,maps});
      } else if (verified && !row.pendingUndo && candidates.length === row.ids.length) {
        // A later edit on disk must not resurrect an already-matched old view.
        // Leave the stored draft untouched; another write has a different sequence.
        try { origSet.call(localStorage,receiptKey,receipt); } catch {}
      }
    } catch {
      // Never discard a damaged or newer-format record on a failed comparison.
      rows.push({...row,unreadable:true});
    }
  }
  return rows.sort((a,b) => b.at-a.at);
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(k => [k, stable(value[k])]));
}
const equal = (a,b) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));
const unpack = text => ZContent.unpack(JSON.parse(text));
function mapContent({view,updatedAt,...rest}) { return rest; }
function changedMaps(lib, base) {
  const prior = new Map(base.maps.map(m => [m.id,m]));
  return lib.maps.filter(m => !prior.has(m.id) || !equal(mapContent(m),mapContent(prior.get(m.id))));
}

// Keep recoverable whole-library operations, but never call a switch of
// active tab, a viewport, a timestamp or a transport revision a content edit.
const sharedFields = {docs:'参考资料',templates:'模板',snapshots:'历史快照',order:'图库顺序或移除的导图'};
function sharedValue(lib,key) {
  if (key === 'order') return lib.maps.map(m => m.id);
  if (key === 'snapshots') return (lib.snapshots || []).filter(s => s.reason === '手动快照');
  return lib[key] || [];
}
function draftChanges(snapshot,base) {
  const ids = changedMaps(snapshot,base).map(m => m.id);
  const shared = Object.keys(sharedFields).filter(k => {
    if (k !== 'order') return !equal(sharedValue(snapshot,k),sharedValue(base,k));
    const old = new Set(base.maps.map(m => m.id));
    return !equal(sharedValue(snapshot,k).filter(id => old.has(id)),sharedValue(base,k));
  });
  return {ids,shared};
}

function editing() {
  return api?.state.editing || byId('relation-label-editor')?.hidden === false || tables?.size;
}
function busy() {
  const s = api?.state;
  return s && (s.pastePending || s.contentBusy || s.inlineBusy);
}
function dirty() {
  // capture() includes the live editor and undo state, even before autosave.
  return !!(journal || unavailable || busy());
}

// Snapshot the live model, including content that has not reached the engine's
// 350 ms save timer. Never commit/blur a field merely to read a draft.
function capture() {
  if (!api || api.state.loading || reloading) return;
  try {
    const lib = api.getLibrary();
    let text = mem.get(QISI_KEY);
    const extras = tables?.size ? JSON.stringify([...tables]) : '';
    const edit = api.state.editing;
    const label = byId('relation-label-editor');
    if (api.state.dirty || edit || !label.hidden) {
      const copy = edit || !label.hidden ? ZCore.clone(lib) : lib;
      const m = copy.maps.find(item => item.id === copy.activeId);
      if (edit) {
        const node = m.nodes[edit.id], model = inline.read();
        node.title = model.title;
        for (const field of ['inlineImages','textRuns']) {
          if (model[field]) node[field] = model[field];
          else delete node[field];
        }
        m.title = ZCore.label(m.nodes[m.rootId],'未命名导图');
      }
      if (!label.hidden) {
        const relation = m.relations.find(r => r.id === api.state.relationId);
        if (relation) relation.label = label.value;
      }
      text = ZCore.serializeLibrary(copy);
    }
    if (!text) throw Error('missing draft');
    const needsCopy = extras || text !== localConfirmed || inFlight || latestPending || uncertain;
    const against = knownDiskVersion + ':' + generation;
    if (!needsCopy) persist(null);
    else if (journal?.text !== text || journal.extras !== extras || journal.against !== against || unavailable) {
      const snapshot = unpack(text);
      const {ids,shared} = draftChanges(snapshot,unpack(confirmed));
      // Undo may have returned one map to the old baseline while its earlier
      // revision is still being written and a different map has changed.
      const pending = inFlight || uncertain;
      if (pending && pending !== text) {
        const prior = draftChanges(snapshot,unpack(pending));
        for (const id of prior.ids) if (!ids.includes(id)) ids.push(id);
        for (const key of prior.shared) if (!shared.includes(key)) shared.push(key);
      }
      persist(ids.length || extras || shared.length ? {text,ids,shared,extras,against,pendingUndo:!!pending && pending !== text} : null);
    }
    paint();
  } catch {
    unavailable = true;
    durable = false;
    paint();
  }
}

let slowTimer,slowWrite=false;
function paint() {
  if (!pillEl) return;
  // A remote read never implies a local write. Do not flash a second
  // message for fast saves. Keep draft/error signals and expose busy state.
  const writing=!!(inFlight || latestPending);
  const waiting=writing && !flushError && !diskOutdated && !unavailable && !disconnected;
  const busyValue=String(waiting);
  if(pillEl.getAttribute('aria-busy')!==busyValue)pillEl.setAttribute('aria-busy',busyValue);
  if(!waiting){
    clearTimeout(slowTimer);slowTimer=null;slowWrite=false;
  }else if(!slowTimer && !slowWrite){
    slowTimer=setTimeout(()=>{slowTimer=null;slowWrite=true;paint();},700);
  }
  const notice = (text,kind,hint) => {
    const cls='qisi-disk-pill' + (kind ? ' is-'+kind : '');
    if(pillEl.className!==cls)pillEl.className=cls;
    if (pillEl.textContent !== text) pillEl.textContent = text;
    if(pillEl.title!==hint)pillEl.title=hint;
  };
  if (unavailable) return notice('草稿保护失败 · 请勿关闭','error','存储不可用或容量不足，请先下载备份');
  if (diskOutdated) return notice(dirty() ? '硬盘有新版 · 本地有未存改动' : '硬盘有新版 · Ctrl+R 刷新','conflict','已暂停写入。点击加载磁盘版，未保存的编辑可从草稿恢复为副本');
  if (disconnected && !flushError) return notice(dirty()?'已断开 · 本机草稿':'连接中断 · 正在重连','error','请确认栖思正在运行，重新连接后自动核对');
  if (flushError) return notice('落盘待重试 · 点击重试','error','尚未确认写入硬盘，点击重试');
  if (waiting && slowWrite) return notice('正在落盘…','saving','等待硬盘确认');
  if (waiting && pillEl.textContent && !pillEl.classList.contains('is-error')) {
    pillEl.title='正在保存，等待硬盘确认';
    return;
  }
  if (dirty()) return notice(durable && journal ? '本机草稿 · 未落盘' : '尚未保存','saving','完成编辑后自动保存');
  notice('硬盘直存 · '+JSON.parse(confirmed).maps.length+' 份导图','',host.openFolder ? '点击打开本地导图文件夹' : '点击查看本地保存说明');
}

// A read-back can acknowledge an ambiguous PUT only when its exact contents,
// including writer and revision, are present. Otherwise accept additions only.
function additions(base, remote, receipt = false) {
  for (const key of ['format','version','libraryId','docs','templates','snapshots']) {
    if (!equal(base[key],remote[key])) return null;
  }
  const ids = new Set(base.maps.map(m => m.id));
  const existing = remote.maps.filter(m => ids.has(m.id));
  if (receipt ? !equal(base.maps,existing) : !equal(base.maps.map(mapContent),existing.map(mapContent))) return null;
  const extra = remote.maps.filter(m => !ids.has(m.id));
  if (receipt && !extra.length && !equal(base,remote)) return null;
  return extra;
}

// A peer may have moved without changing content. Withhold our old camera
// from the next save unless the user has actually moved it here.
const passiveViews=new Map();
function outgoing(text) {
  if (!passiveViews.size) return text;
  const lib=JSON.parse(text);
  for(const m of lib.maps){
    const passive=passiveViews.get(m.id);
    if(!passive)continue;
    if(equal(m.view,passive.local))m.view=passive.disk;
    else passiveViews.delete(m.id);
  }
  return JSON.stringify(lib);
}
function adoptExtra(extra,base,remote) {
  const live = api.getLibrary();
  const views = new Map();
  for (const current of remote.maps) {
    const prior = base.maps.find(m => m.id === current.id);
    if (prior && !equal(current.view,prior.view)) views.set(current.id,{prior:prior.view,view:current.view});
  }
  if (!extra.length && !views.size) return;
  function updateViews(maps) {
    for (const map of maps) {
      const change = views.get(map.id);
      if (change && equal(map.view,change.prior)) map.view = ZCore.clone(change.view);
    }
  }
  function merge(lib) {
    if (lib.maps.some(m => extra.some(x => x.id === m.id))) throw Error('map id collision');
    const merged = {...lib,maps:lib.maps.concat(extra)};
    updateViews(merged.maps);
    ZCore.validateLibrary(merged);
    return ZCore.serializeLibrary(merged);
  }
  // Prepare all representations first, including any newer edit queued during GET.
  const local = merge(unpack(mem.get(QISI_KEY)));
  const queued = latestPending && merge(unpack(latestPending));
  merge(ZCore.clone(live));
  // The other window owns its camera. Keep this canvas still.
  live.maps.push(...ZCore.clone(extra));
  mem.set(QISI_KEY,local);
  latestPending = queued;
  if (!api.state.editing) api.renderAll();
}

function acknowledge(version, text) {
  generation++;
  knownDiskVersion = version;
  confirmed = localConfirmed = text;
  uncertain = null;
  flushError = false;
  if (draftsButton && !draftsButton.hidden) refreshDrafts();
  if (restored && restored.ids.every(id => JSON.parse(text).maps.some(m => m.id === id))) {
    const row = restored.row;
    restored = null;
    if (!row.extras && !row.shared.length) forget(row).catch(() => {});
  }
}

// One event is an invalidation, never an edit. Read the latest snapshot and
// compare base / this window / disk; concurrent edits to one node are atomic.
function choice(base,local,remote) {
  if (equal(local,base)) return remote;
  if (equal(remote,base) || equal(local,remote)) return local;
  throw Error('concurrent change');
}
function union(...rows) { return new Set(rows.flatMap(x=>Object.keys(x))); }
function mergeMap(base,local,remote) {
  if (!base || !local || !remote) {
    const content=m=>m && mapContent(m);
    if (equal(content(local),content(base))) return remote;
    if (equal(content(remote),content(base))) return local;
    return choice(base,local,remote);
  }
  const out={};
  for (const k of union(base,local,remote)) {
    if (k==='nodes') {
      const nodes=Object.create(null);
      for (const id of union(base.nodes,local.nodes,remote.nodes)) {
        const n=choice(base.nodes[id],local.nodes[id],remote.nodes[id]);
        if(n) nodes[id]=n;
      }
      out.nodes=nodes;
    } else if (k==='view') out.view=local.view;
    else if (k==='updatedAt') out[k]=[local[k],remote[k]].sort().pop();
    else out[k]=choice(base[k],local[k],remote[k]);
  }
  return out;
}
function mergeLibrary(base,local,remote) {
  if (base.libraryId!==remote.libraryId || local.libraryId!==remote.libraryId) throw Error('library replaced');
  const byId=lib=>new Map(lib.maps.map(m=>[m.id,m]));
  const b=byId(base),l=byId(local),r=byId(remote);
  const oldOrder=lib=>lib.maps.map(m=>m.id).filter(k=>b.has(k));
  const order=choice(oldOrder(base),oldOrder(local),oldOrder(remote));
  const ids=new Set([...order,...r.keys(),...l.keys(),...b.keys()]);
  const maps=[...ids].map(id=>mergeMap(b.get(id),l.get(id),r.get(id))).filter(Boolean);
  const out={...local,maps,activeId:maps.some(m=>m.id===local.activeId)?local.activeId:remote.activeId};
  for (const key of ['docs','templates']) out[key]=choice(base[key],local[key],remote[key]);
  // Snapshots are append-only with a rolling limit of eight.
  if (equal(local.snapshots,base.snapshots)) out.snapshots=remote.snapshots;
  else if(!equal(remote.snapshots,base.snapshots)){
    const old=new Map(base.snapshots.map(s=>[s.id,s])),combined=new Map(remote.snapshots.map(s=>[s.id,s]));
    for(const item of local.snapshots) {
      if(old.has(item.id) && equal(old.get(item.id),item)) continue;
      if(combined.has(item.id) && !equal(combined.get(item.id),item)) throw Error('snapshot conflict');
      combined.set(item.id,item);
    }
    out.snapshots=[...combined.values()].slice(-8);
  }
  const validated=ZCore.validateLibrary(out);
  if (!equal(validated.maps.map(mapContent),maps.map(mapContent))) throw Error('incompatible merge');
  return validated;
}
function occupied(allowTitle=false) {
  const s=api?.state;
  return !s || s.loading || s.pointer || s.pinch || (s.canvasTrial && !s.editing) || s.nodeWidthDragging ||
    s.relationDragging || s.linkFrom || s.fileWriting || s.filePending || busy() || (editing() && !(allowTitle && s.editing)) ||
    (document.activeElement?.matches('input,textarea,[contenteditable=true]') &&
      !(allowTitle && s.editing && document.activeElement===byId('inline-editor'))) ||
    document.querySelector('dialog[open]');
}
function integrate(base,remote) {
  const live=api.getLibrary();
  const next=mergeLibrary(base,live,remote);
  const saved=mergeLibrary(base,unpack(mem.get(QISI_KEY)),remote);
  const pending=latestPending && ZCore.serializeLibrary(mergeLibrary(base,unpack(latestPending),remote));
  const text=ZCore.serializeLibrary(saved);
  // Undo snapshots contain whole maps. Rebase them too, or an ordinary undo
  // would silently revert someone else's edit. Stop at the first unsafe entry.
  const histories=new Map();
  for (const [id,h] of api.state.histories) {
    const before=base.maps.find(m=>m.id===id), after=remote.maps.find(m=>m.id===id);
    if (!after) continue;
    if (!before || equal(mapContent(before),mapContent(after))) { histories.set(id,h);continue; }
    function rebase(stack) {
      const safe=[];
      for(const entry of [...stack].reverse()) {
        try {
          const map=mergeMap(before,entry.map,after);
          ZCore.validateLibrary({...next,maps:next.maps.map(m=>m.id===id?map:m)});
          safe.unshift({...entry,map:ZCore.clone(map)});
        } catch { break; }
      }
      return safe;
    }
    histories.set(id,{undo:rebase(h.undo),redo:rebase(h.redo),group:null,at:0});
  }
  api.syncLibrary(next,histories);
  mem.set(QISI_KEY,text);
  latestPending=pending;
}
let pendingSignal=false, wakeTimer, blockedEdit;
function wake(version=true) {
  pendingSignal=version;
  if (wakeTimer || reloading || diskOutdated) return;
  const pump=()=>{
    wakeTimer=null;
    if (!pendingSignal || diskOutdated || reloading) return;
    if (pendingSignal===knownDiskVersion) {pendingSignal=false;return;}
    if (inFlight || reconciling || checking || occupied(true) || api.state.dirty ||
        (blockedEdit && api.state.editing===blockedEdit)) {
      wakeTimer=setTimeout(pump,180);return;
    }
    pendingSignal=false;
    readBack();
  };
  wakeTimer=setTimeout(pump,16);
}
function subscribe() {
  if (!window.EventSource) return;
  const stream=new EventSource('/api/qisi/events');
  stream.onerror=()=>{ disconnected=true;paint(); };
  stream.onopen=()=>{ if(disconnected)checkDiskVersion(); };
  stream.onmessage=e=>{if(e.data && e.data!==knownDiskVersion) wake(e.data);};
  window.addEventListener('pagehide',()=>stream.close(),{once:true});

}
// WebView shutdown does not run beforeunload. Confirm even large IndexedDB
// writes before allowing the native window to disappear.
if (window.__QISI_DESKTOP_HOST__ && window.chrome?.webview) {
  host.openFolder=()=>window.chrome.webview.postMessage({type:'qisi-folder'});
  window.__qisiCloseReady=()=>{
    if (!api || busy() || api.state.fileWriting || api.state.filePending) return false;
    if (api.state.editing) { api.finishEdit(); return false; }
    capture();
    if (api.state.dirty || api.state.viewTimer || api.state.fileError) return false;
    return durable && !unavailable && !inFlight && !reconciling &&
      (!latestPending || diskOutdated || flushError);
  };
}

async function readBack() {
  if (reconciling || inFlight || reloading || diskOutdated) return;
  reconciling = true;
  paint();
  try {
    const res = await fetch('/api/qisi/library',{cache:'no-store',signal:AbortSignal.timeout(15000)});
    if (!res.ok) throw Error('readback failed');
    const {library,diskVersion} = await res.json();
    if (reloading || !diskVersion || !library) throw Error('no revision');
    if (diskVersion === knownDiskVersion) {
      // No server change yet. Keep the failed request available for explicit retry.
      if (uncertain) { flushError = true; uncertain = null; }
      return;
    }
    const remote = ZContent.unpack(library);
    let extra = null, written = false;
    if (uncertain) {
      const sent = unpack(uncertain);
      if (sent.writer && sent.revision && sent.writer === remote.writer && sent.revision === remote.revision &&
          sent.updatedAt === remote.updatedAt && sent.activeId === remote.activeId) {
        extra = additions(sent,remote,true);
        written = extra !== null;
      }
    }
    const base = unpack(written ? uncertain : confirmed);
    if (!written) extra = additions(base,remote);
    if (!extra && (occupied(true) || api.state.dirty)) {wake(diskVersion); return;}
    if (!extra && api.state.editing) {
      const id=api.getLibrary().activeId, node=api.state.editing.id;
      const prior=base.maps.find(m=>m.id===id), next=remote.maps.find(m=>m.id===id);
      // Never replace the node under an active editor or detach its IME.
      if (!next || !prior || !equal(prior.nodes[node],next.nodes[node])) {
        blockedEdit=api.state.editing;wake(diskVersion);return;
      }
    }
    if (!extra) {
      try { integrate(base,remote); }
      catch {diskOutdated=true;refreshDrafts(JSON.stringify(library));return;}
    }
    try {
      if (written && latestPending === uncertain) latestPending = null;
      if (extra) adoptExtra(extra,base,remote);
    } catch { diskOutdated = true; return; }
    for(const m of api.getLibrary().maps){
      const disk=remote.maps.find(x=>x.id===m.id);
      const old=base.maps.find(x=>x.id===m.id);
      if(disk && old && !equal(old.view,disk.view) &&
          (equal(m.view,old.view)||equal(m.view,passiveViews.get(m.id)?.local)))
        passiveViews.set(m.id,{local:{...m.view},disk:{...disk.view}});
    }
    acknowledge(diskVersion,JSON.stringify(library));
    if (!latestPending && !api.state.dirty) {
      // Acknowledgement may repack assets or change top-level key order.
      // Keep the editor's revision intact even if another writer added a map.
      localConfirmed = mem.get(QISI_KEY);
    }
  } catch {
    if (uncertain) flushError = true;
  } finally {
    reconciling = false;
    capture();
    const resume = retryRequested;
    retryRequested = false;
    if (!flushError || (resume && !uncertain)) flushNext();
  }
}

async function flushNext() {
  if (diskOutdated || inFlight || reconciling || !latestPending || reloading || uncertain) return;
  const payload = outgoing(latestPending);
  latestPending = null;
  inFlight = payload;
  flushError = false;
  generation++;
  paint();
  try {
    if (!knownDiskVersion) throw Error('missing version');
    const res = await fetch('/api/qisi/library',{
      method:'PUT',headers:{'Content-Type':'text/plain;charset=utf-8','X-Qisi-Base-Version':knownDiskVersion,
        ...(updater ? {'X-Qisi-Client':updater.version} : {})},
      body:payload, signal:AbortSignal.timeout(20000)
    });
    if (res.status===412) {
      inFlight=null;
      latestPending ??= payload;
      diskOutdated=true;
      capture();
      return;
    }
    if (!res.ok) throw Error('save rejected');
    const data = await res.json();
    if (!data.ok || !data.diskVersion) throw Error('missing acknowledgement');
    acknowledge(data.diskVersion,payload);
    inFlight = null;
    capture();
    flushNext();
  } catch {
    inFlight = null;
    uncertain = payload;
    retryRequested = !!latestPending;
    latestPending ??= payload;
    flushError = true;
    capture();
    await readBack();
  }
}

function retry() {
  if (reconciling) { retryRequested = true; return; }
  if (uncertain && !diskOutdated && !inFlight && !reconciling) {
    // A previous reply might be missing. A later request must not displace
    // that receipt before we have checked which payload actually reached disk.
    retryRequested = true;
    readBack();
  } else flushNext();
}

async function checkDiskVersion() {
  if (checking || reconciling || reloading || diskOutdated || !knownDiskVersion) return;
  checking = true;
  const started = generation;
  try {
    const res = await fetch('/api/qisi/version',{cache:'no-store',signal:AbortSignal.timeout(12000)});
    if (!res.ok) throw Error('not ready');
    const data = await res.json();
    if (!data.diskVersion) throw Error('no version');
    const recovered=disconnected;
    disconnected=false;
    if (recovered)paint();
    if (started !== generation || inFlight) return;
    if (data.diskVersion === knownDiskVersion) {
      if (recovered && flushError && latestPending && !diskOutdated) retry();
      return;
    }
    if (!uncertain && (editing() || api?.state.dirty || latestPending)) return;
    await readBack();
  } catch { disconnected=true;paint(); }
  finally { checking = false; }
}

Storage.prototype.getItem = function(key) {
  if (this === localStorage && (key === QISI_KEY || key === QISI_PREV_KEY)) return mem.get(key) ?? null;
  return origGet.call(this,key);
};
Storage.prototype.setItem = function(key,value) {
  if (this !== localStorage || (key !== QISI_KEY && key !== QISI_PREV_KEY)) return origSet.call(this,key,value);
  mem.set(key,String(value));
  if (key !== QISI_KEY) return;
  latestPending = String(value);
  if (reloading) return;
  capture();
  retry();
};
Storage.prototype.removeItem = function(key) {
  if (this === localStorage && (key === QISI_KEY || key === QISI_PREV_KEY)) mem.delete(key);
  else origRemove.call(this,key);
};

async function forget(row) {
  // Other tabs may still be editing. Never clear a later revision.
  try {
    if (JSON.parse(origGet.call(localStorage,row.key) || 'null')?.seq === row.seq)
      origRemove.call(localStorage,row.key);
  } catch {}
  try {
    await transaction('readwrite', store => {
      const request = store.get(row.key);
      request.onsuccess = () => {
        if (request.result?.seq === row.seq) store.delete(row.key);
      };
      return request;
    });
  } catch {}
  await refreshDrafts();
}

let draftRefresh = 0;
async function refreshDrafts(baseText = confirmed) {
  if (!draftsButton) return;
  const request = ++draftRefresh;
  const rows = await recoverable(baseText,!diskOutdated && !inFlight);
  if (request !== draftRefresh) return;
  draftsButton.hidden = !rows.length;
  draftsButton.textContent = '草稿 · '+rows.length;
}

function restore(row,dialog) {
  capture();
  if (diskOutdated || dirty() || restored || editing() || api.state.dirty || inFlight || latestPending) {
    api.toast('请先处理当前编辑或刷新到硬盘最新版，再恢复草稿。',true);
    return;
  }
  try {
    const raw = ZCore.validateLibrary(JSON.parse(row.text));
    const copies = raw.maps.filter(m => row.ids.includes(m.id));
    if (!copies.length) throw Error('没有可恢复的导图');
    const active = copies.find(m => m.id === raw.activeId) || copies[0];
    for (const m of copies) m.id = ZCore.uid('map');
    const live = api.getLibrary();
    const next = {...live,maps:live.maps.concat(copies)};
    ZCore.validateLibrary(next);
    ZCore.serializeLibrary(next);
    live.maps.push(...copies);
    restored = {row,ids:copies.map(m => m.id)};
    api.switchMap(active.id);
    dialog.close();
    api.toast('已打开独立副本，原图保留。');
  } catch (err) { alert('无法加入当前图库，草稿仍保留。可下载备份。'+err.message); }
}

function comparison(parent, before, after, make, source) {
  const panel = make(parent,'div','');
  panel.className = 'qisi-draft-comparison';
  make(panel,'strong',after.title || '未命名导图');
  const a = before?.nodes || {}, b = after.nodes;
  const keys = [...new Set([...Object.keys(b),...Object.keys(a)])];
  const changed = keys.filter(id => !equal(a[id],b[id]));
  const added = changed.filter(id => !a[id]).length;
  const removed = changed.filter(id => !b[id]).length;
  const modified = changed.length-added-removed;
  const summary = [];
  if (!before) summary.push('仅草稿中有这张图');
  if (added) summary.push('多 '+added+' 个节点');
  if (removed) summary.push('少 '+removed+' 个节点');
  if (modified) summary.push(modified+' 个节点有改动');
  if (before && !equal(before.relations,after.relations)) summary.push('关系线不同');
  make(panel,'p',summary.join(' · ') || '布局或导图属性不同');

  // Values below are user data, including Markdown. Only render as text.
  let count = 0;
  const block = (name,oldValue,newValue) => {
    const box = make(panel,'details','');
    box.open = ++count <= 3;
    make(box,'summary',name);
    const pair = make(box,'div','');
    pair.className = 'qisi-versions';
    for (const [label,value] of [[source,oldValue],['草稿',newValue]]) {
      const part = make(pair,'div','');
      make(part,'small',label);
      make(part,'div',value === undefined ? '无' : value === '' ? '（空）' : describeValue(value));
    }
  };
  const name = n => n?.title || '无标题节点';
  const marks = {todo:'待办',done:'已完成',star:'星标'};
  const labels = {title:'文字',note:'备注',children:'子节点顺序',mark:'标记',table:'表格',images:'图片',inlineImages:'内嵌图片',collapsed:'分支展开状态',
    color:'分支颜色',textRuns:'局部文字样式',fontSize:'字号',fontWeight:'字重',textColor:'文字颜色',shape:'形状',nodeWidth:'节点宽度',side:'分支方向',
    fontItalic:'斜体',fontUnderline:'下划线',fontFamily:'字体',fillColor:'填充颜色',borderColor:'边框颜色',from:'起点',to:'终点',start:'起点',end:'终点',style:'样式',
    layoutMode:'布局',nodeShape:'形状',background:'背景',lineStyle:'线条',lineWidth:'线宽',lineOpacity:'不透明度',horizontalGap:'水平间距',verticalGap:'垂直间距'};
  function describeValue(value) {
    if (typeof value === 'boolean') return value ? '是' : '否';
    if (Array.isArray(value)) return value.map(describeValue).join('、');
    if (value && typeof value === 'object') return Object.entries(value).map(([k,v]) =>
      (labels[k] || k)+' '+describeValue(v)).join(' · ');
    return value;
  }
  function field(node,k,nodes) {
    if (!node) return undefined;
    const v = node[k];
    if (k === 'children') return (v || []).map(id => name(nodes[id])).join('、');
    if (k === 'collapsed') return v ? '折叠' : '展开';
    if (k === 'mark') return marks[v] || '无标记';
    if (k === 'images' || k === 'inlineImages') return (v || []).map(im => (im.alt || '图片')+' · 宽 '+im.width).join('、') || '无图片';
    if (k === 'table') return v && v.markdown+'\n'+[v.theme,v.width,v.fontSize].filter(Boolean).join(' · ');
    if (v && typeof v === 'object') return describeValue(v);
    return v;
  }
  for (const id of changed) {
    const old = a[id], next = b[id];
    const tag = !old ? '草稿多出的节点' : !next ? '草稿中缺少的节点' : name(old);
    if (!old || !next) {
      const describe = n => n && [name(n),n.note,n.table?.markdown].filter(Boolean).join('\n');
      block(tag,describe(old),describe(next));
      continue;
    }
    for (const k of new Set([...Object.keys(next),...Object.keys(old)])) {
      if (equal(old[k],next[k])) continue;
      const left = field(old,k,a), right = field(next,k,b);
      const note = left === right ? '（内容或属性不同）' : '';
      block(tag+' · '+(labels[k] || '节点属性')+note,left,right);
    }
  }
  if (!before) return;
  if (!equal(before.relations,after.relations)) {
    const lines = m => m.relations.map(r => name(m.nodes[r.from])+' → '+name(m.nodes[r.to])+' '+r.label).join('\n');
    block('关系线或样式',lines(before),lines(after));
  }
  const meta = {title:'图名',roots:'主题顺序',rootPositions:'主题位置',layout:'布局',appearance:'画布外观'};
  for (const k of Object.keys(meta)) {
    const display = m => k === 'roots' ? m.roots?.map(id=>name(m.nodes[id])).join('、') :
      k === 'rootPositions' ? Object.entries(m[k] || {}).map(([id,pos])=>name(m.nodes[id])+' '+describeValue(pos)).join('\n') : m[k];
    if (!equal(before[k],after[k])) block(meta[k],display(before),display(after));
  }
}

async function showDrafts() {
  if (byId('qisi-drafts-dialog')) return;
  const dialog = document.createElement('dialog');
  dialog.id = 'qisi-drafts-dialog';
  const make = (parent,tag,text) => {
    const el = document.createElement(tag);
    el.textContent = text;
    parent.append(el);
    return el;
  };
  make(dialog,'h3','本机草稿');
  const note = make(dialog,'p','正在核对硬盘内容…');
  const content = make(dialog,'div','');
  make(dialog,'button','关闭').onclick = () => dialog.close();
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();

  let baseText = confirmed, source = '上次读取';
  try {
    const res = await fetch('/api/qisi/library',{cache:'no-store',signal:AbortSignal.timeout(5000)});
    if (!res.ok) throw Error('read failed');
    const {library,diskVersion} = await res.json();
    if (library.libraryId !== JSON.parse(confirmed).libraryId || !diskVersion) throw Error('wrong library');
    ZContent.unpack(library);
    baseText = JSON.stringify(library);
    source = '硬盘';
  } catch { /* Offline comparison must be explicitly labelled. */ }
  if (!dialog.open) return;
  const base = unpack(baseText);
  const rows = await recoverable(baseText,source === '硬盘');
  if (!dialog.open) return;
  note.textContent = (source === '硬盘' ? '' : '未能读取硬盘，以下仅与上次读取的版本对比。') +
    (rows.length ? '请核对差异。恢复会新建副本，保留原图。' : '没有发现需要恢复的内容差异。');
  if (source === '硬盘' && !rows.length) draftsButton.hidden = true;
  for (const row of rows) {
    const entry = make(content,'section','');
    make(entry,'small','记录时间 '+new Date(row.at).toLocaleString());
    if (row.unreadable) make(entry,'p','无法核对这份记录，请先下载备份。');
    else {
      for (const map of row.maps) comparison(entry,base.maps.find(m => m.id === map.id),map,make,source);
      if (row.shared.length) make(entry,'p','整库备份另有差异（'+row.shared.map(k=>sharedFields[k]).join('、')+'），恢复导图不会替换这些资料。');
      if (row.extras) {
        make(entry,'p','未提交的表格原文，可复制保留');
        for (const [,draft] of JSON.parse(row.extras)) make(entry,'textarea',draft.text).readOnly = true;
      }
    }
    if (row.maps?.length) {
      const copy = make(entry,'button','恢复为副本');
      copy.dataset.restoreDraft = '';
      copy.onclick = () => restore(row,dialog);
    }
    make(entry,'button','下载整库备份').onclick = () => api.download(row.text,'栖思草稿-'+row.at+'.zhijian.json','application/json;charset=utf-8');
    make(entry,'button','移除草稿').onclick = async () => {
      if (!confirm('仅移除此份本机草稿？未写入硬盘的内容将无法再从这里恢复。')) return;
      await forget(row);
      dialog.close();
    };
  }
}

async function requestManualRefresh() {
  if (reloading) return;
  capture();
  if (busy()) { api.toast('正在处理图片，请稍后刷新。',true); return; }
  if (dirty()) {
    if (!confirm('还有未写入硬盘的编辑。确定后将保留本机草稿并刷新，可点击“草稿”恢复为副本。取消可继续编辑。')) return;
    capture();
    const before = sequence;
    if (!durable) await pendingWrite;
    if (!durable || unavailable || !journal || before !== sequence || busy()) {
      api.toast('最新草稿尚未安全保存，已阻止刷新。',true);
      return;
    }
  }
  reloading = true;
  // A separate native beforeunload prompt (e.g. an incomplete table) may
  // cancel the navigation after our confirmation. Never strand the page.
  window.setTimeout(() => {
    if (!reloading || document.hidden) return;
    reloading = false;
    capture();
    if (latestPending) retry();
  },1500);
  window.location.reload();
}

window.addEventListener('keydown',e => {
  if (e.altKey || !((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r' || e.key === 'F5')) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (!e.isComposing) requestManualRefresh();
},true);

window.addEventListener('beforeunload',e => {
  capture();
  if (!reloading && (unavailable || busy() || (!durable && dirty()))) {
    e.preventDefault();
    e.returnValue = '';
  }
});
window.addEventListener('pagehide',capture);
window.addEventListener('pageshow',e => {
  if(e.persisted)subscribe();
  reloading = false;
  capture();
  if (latestPending) retry();
  checkDiskVersion();
});
document.addEventListener('visibilitychange',() => {
  if (document.hidden) capture();
  else checkDiskVersion();
});
window.addEventListener('online',retry);
window.addEventListener('focus',checkDiskVersion);
setInterval(() => { if (!document.hidden) checkDiskVersion(); },4000);

// Called by a self-removing adapter immediately before the editor captures its
// portable template. Use the existing factories; no personal data in exports.
window.__qisiConnect = () => {
  delete window.__qisiConnect;
  const create = ZFeatures.create, createInline = ZInlineEditor.create;
  ZFeatures.create = args => {
    api = args;
    return create(args);
  };
  ZInlineEditor.create = args => (inline = createInline(args));
  let scheduled = false;
  function scheduleCapture() {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => { scheduled = false; capture(); });
  }
  const observer = new MutationObserver(scheduleCapture);
  for (const id of ['save-status','inline-editor','qisi-table-draft-status']) {
    const el = byId(id);
    if (el) observer.observe(el,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['hidden']});
  }
  for (const event of ['input','compositionend','change','focusout']) {
    document.addEventListener(event,scheduleCapture,true);
  }
};
window.__qisiTableDrafts = value => { tables = value; delete window.__qisiTableDrafts; };

// The installed update host owns the action, version checks and trial flow.
// Keep its original button and handlers, but mount it in the settings panel.
function settingsMenu(pill,update,actions,menu) {
  const panel=document.createElement('div');
  panel.id='qisi-settings-panel';
  panel.setAttribute('popover','auto');
  panel.setAttribute('aria-label','栖思设置');
  panel.setAttribute('role','group');
  const heading=document.createElement('div');
  heading.textContent='栖思设置';
  const version=document.createElement('small');
  version.textContent=updater?'v'+updater.version:'';
  heading.append(version);
  panel.append(heading);
  const native=!!window.__QISI_DESKTOP_HOST__;
  if(native){
    const client=document.createElement('button');
    client.type='button';
    client.textContent='启动与托盘设置';
    client.onclick=()=>{
      panel.hidePopover();
      window.chrome.webview.postMessage({type:'qisi-win-cmd',cmd:'settings'});
    };
    panel.append(client);
  }
  const folder=document.createElement('button');
  folder.type='button';
  folder.id='qisi-folder';
  folder.textContent=host.openFolder?'打开导图文件夹':'查看保存位置';
  folder.onclick=()=>{panel.hidePopover();openFolder();};
  panel.append(folder);
  if(update)panel.append(update);
  const status=document.createElement('small');
  status.id='qisi-save-status';
  const sync=()=>{
    status.textContent=pill.getAttribute('aria-busy')==='true'?'正在落盘…':pill.textContent;
    status.title=pill.title;
  };
  new MutationObserver(sync).observe(pill,{childList:true,attributes:true,attributeFilter:['aria-busy','title']});
  sync();
  panel.append(status);
  document.body.append(panel);
  update?.addEventListener('click',()=>panel.hidePopover(),true);
  const attach=button=>{
    button.id='qisi-settings';
    button.setAttribute('aria-controls',panel.id);
    button.setAttribute('aria-expanded','false');
    const badge=()=>{
      const available=update?.classList.contains('available');
      button.classList.toggle('has-update',available);
      button.title=available?'设置 · '+update.textContent:'设置';
      button.setAttribute('aria-label',button.title);
    };
    if(update)new MutationObserver(badge).observe(update,{attributes:true,attributeFilter:['class'],childList:true});
    badge();
    const position=()=>{
      const rect=button.getBoundingClientRect();
      panel.style.top=(rect.bottom+5)+'px';
      panel.style.right=Math.max(8,Math.min(innerWidth-235,innerWidth-rect.right))+'px';
    };
    button.addEventListener('mousedown',e=>e.preventDefault());
    button.addEventListener('click',e=>{
      e.stopImmediatePropagation();
      position();
      panel.togglePopover();
      if(!e.detail && panel.matches(':popover-open'))panel.querySelector('button').focus();
    },true);
    panel.addEventListener('toggle',()=>button.setAttribute('aria-expanded',String(panel.matches(':popover-open'))));
    panel.addEventListener('keydown',e=>{if(e.key==='Escape'){panel.hidePopover();button.focus();}});
    window.addEventListener('resize',position);
  };
  if(native){
    const find=()=>document.querySelector('#qisi-win-controls [aria-label="设置"]');
    if(find())return attach(find());
    const observer=new MutationObserver(()=>{const b=find();if(b){observer.disconnect();attach(b);}});
    observer.observe(document.querySelector('.topbar'),{childList:true,subtree:true});
  }else{
    const button=document.createElement('button');
    button.className='icon-button';
    button.type='button';
    button.innerHTML='<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" fill="none"><path d="M3 5h3m5 0h10M3 12h10m5 0h3M3 19h5m5 0h8"/><circle cx="8.5" cy="5" r="2.4"/><circle cx="15.5" cy="12" r="2.4"/><circle cx="10.5" cy="19" r="2.4"/></svg>';
    actions.insertBefore(button,menu?.parentNode===actions?menu:null);attach(button);
  }
}

function openFolder(){
  if(host.openFolder)host.openFolder();
  else api.toast('导图默认保存在用户主目录的 Qisi/maps 中。迁移前请先确认所有编辑已落盘。');
}
function installDiskControls(btn) {
  pillEl = btn;
  draftsButton = document.createElement('button');
  draftsButton.id = 'qisi-drafts-btn';
  draftsButton.type = 'button';
  draftsButton.className = 'qisi-disk-pill is-conflict';
  draftsButton.hidden = true;
  draftsButton.onclick = showDrafts;
  btn.before(draftsButton);
  btn.onclick = () => {
    if (diskOutdated) requestManualRefresh();
    else if (disconnected) checkDiskVersion();
    else if (flushError) retry();
    else openFolder();
  };
  const css = document.createElement('style');
  css.textContent = '.qisi-disk-pill[hidden]{display:none!important}#qisi-drafts-dialog{width:min(440px,90vw);max-height:75vh;overflow:auto;padding:22px;border:1px solid #ddd;border-radius:14px;color:#292b29}#qisi-drafts-dialog h3{margin:0}#qisi-drafts-dialog p{font-size:14px;color:#595f59;line-height:1.6}#qisi-drafts-dialog section{border-top:1px solid #ddd;padding:12px 0;overflow-wrap:anywhere}#qisi-drafts-dialog textarea{width:100%}#qisi-drafts-dialog button{padding:7px 10px;margin:4px 6px 0 0;border:1px solid #ddd;border-radius:7px;background:#fff;cursor:pointer}#qisi-drafts-dialog [data-restore-draft]{background:#215845;color:white}#qisi-drafts-dialog::backdrop{background:#0003}@media(max-width:640px){#qisi-drafts-btn,#qisi-disk-pill.is-conflict,#qisi-disk-pill.is-error{display:inline-flex;max-width:25vw;overflow:hidden}}';
  css.textContent += `
    #qisi-drafts-dialog {width:min(660px,94vw); max-height:82vh; color:#24332f}
    #qisi-drafts-dialog small {color:#606d69; font-size:13px}
    .qisi-draft-comparison {margin:10px 0 14px}
    .qisi-draft-comparison p {margin:4px 0 10px}
    .qisi-draft-comparison summary {cursor:pointer; overflow-wrap:anywhere; font-size:14px; padding:6px 0}
    .qisi-versions {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-bottom:8px}
    .qisi-versions>div {border-radius:8px;background:#f4f5f4;padding:10px;min-width:0}
    .qisi-versions>div+div {background:#edf7f2}
    .qisi-versions>div>div {white-space:pre-wrap;overflow-wrap:anywhere;max-height:180px;overflow:auto;font-size:14px;line-height:1.6;margin-top:4px;user-select:text}
    @media(max-width:520px){.qisi-versions{grid-template-columns:1fr}#qisi-drafts-dialog{padding:14px}}
  `;
  document.head.append(css);
  capture();
  refreshDrafts();
}

window.addEventListener('load', () => {
  const actions = document.querySelector('.qisi-top-actions');
  const pill = document.createElement('button');
  pill.id = 'qisi-disk-pill';
  pill.type = 'button';
  const menu = byId('app-menu-button');
  // Keep urgent actions reachable even when the settings panel is closed.
  const alerts=document.createElement('div');
  alerts.id='qisi-save-alerts';
  alerts.setAttribute('aria-live','polite');
  alerts.append(pill);
  document.body.append(alerts);
  const style = document.createElement('style');
  style.textContent = `
    .qisi-disk-pill {border:1px solid #dde5e0;border-radius:15px;background:white;color:#31544b;
      font:12px/26px system-ui;padding:0 10px;white-space:nowrap;cursor:pointer}
    #qisi-save-alerts{position:fixed;bottom:24px;left:50%;transform:translateX(-50%);display:flex;flex-wrap:wrap;justify-content:center;gap:8px;z-index:80;pointer-events:none;width:max-content;max-width:94vw}
    #qisi-save-alerts .qisi-disk-pill{pointer-events:auto;box-shadow:0 2px 9px #142a2314}
    #qisi-save-alerts #qisi-disk-pill:not(.is-error):not(.is-conflict){display:none!important}
    #qisi-settings-panel #qisi-save-status{display:block;font-size:12px;line-height:18px;padding:10px 11px 5px;margin-top:4px;border-top:1px solid #edf0ee}
    @media(max-width:640px){#qisi-save-alerts{bottom:60px}#qisi-save-alerts button.qisi-disk-pill{max-width:90vw!important;white-space:normal}}
    #qisi-settings{position:relative}
    #qisi-settings.has-update::after{content:"";position:absolute;width:6px;height:6px;border-radius:50%;background:#22865e;top:19%;right:17%}
    #qisi-settings-panel{position:fixed;inset:auto;margin:0;width:220px;max-width:calc(100vw - 16px);background:white;color:#263d34;border:1px solid #e0e7e4;border-radius:12px;box-shadow:0 8px 30px #1b38251c;padding:6px;font:14px system-ui}
    #qisi-settings-panel>div{display:flex;justify-content:space-between;align-items:center;padding:9px 11px 12px;margin-bottom:4px;border-bottom:1px solid #edf0ee;font-weight:600}
    #qisi-settings-panel small{color:#76817a;font-weight:400}
    #qisi-settings-panel button,#qisi-settings-panel #qisi-update{display:block;width:100%;max-width:none;text-align:left;padding:9px 11px;font:14px system-ui;border:0;border-radius:7px;cursor:pointer;background:transparent;color:inherit;box-shadow:none}
    #qisi-settings-panel button:hover,#qisi-settings-panel #qisi-update:hover{background:#eff6f2}
    #qisi-settings-panel #qisi-update.available{color:#14704f;font-weight:600}
    #qisi-settings-panel #qisi-update:disabled{opacity:.65}
    .qisi-disk-pill.is-error {color:#91382b;border-color:#c96559}
    .qisi-disk-pill.is-conflict {color:#92400e;border-color:#d97706;background:#fffbeb}
    @media(max-width:640px){.qisi-disk-pill{padding:0 5px;max-width:25vw;overflow:hidden;text-overflow:ellipsis}}
  `;
  document.head.append(style);
  installDiskControls(pill);
  subscribe();
  if (!window.__QISI_DESKTOP_HOST__) {
    const link=document.createElement('link');
    link.rel='manifest';link.href='/qisi/manifest.webmanifest';document.head.append(link);
    navigator.serviceWorker?.register('/qisi/sw.js',{scope:location.pathname==='/'?'/':'/qisi'}).catch(()=>{});
  }
  updater?.mount(pill, () => {
    capture();
    if (!api || api.state.dirty || api.state.viewTimer || api.state.pointer || editing() ||
        dirty() || !durable || reloading || diskOutdated || flushError || inFlight || latestPending ||
        uncertain || reconciling || document.querySelector('dialog[open]')) return null;
    return sequence + ':' + generation + ':' + knownDiskVersion;
  });
  const update=byId('qisi-update');
  settingsMenu(pill,update,actions,menu);
},{once:true});
})();
