// This function is embedded before the editor and removed from portable exports.
function qisiUpdate(config) {
  'use strict';
  document.currentScript.remove();
  const trial=config.trial;
  const entry=location.pathname==='/'?'/':'/qisi';
  let mounted=false, settled=false, checking=false, installing=false, showWhenReady=false;
  let button, info, dialog, guard, timer;
  const reasons={
    offline:'暂时连不上 GitHub，请稍后重试。当前版本可以继续使用。',
    missing:'没有找到对应的正式发布包，已保留当前版本。',
    untrusted:'更新签名或文件校验失败，已保留当前版本。',
    invalid:'更新文件不完整或版本不匹配，已保留当前版本。',
    incompatible:'这次发布需要新版启动器，当前版本已保留。',
    protected:'本机有未发布、修改过或无法核实的文件，已阻止覆盖。',
    busy:'正在保存或已有更新在进行，请稍后重试。',
    stale:'版本已发生变化。请先保存编辑，再重新打开栖思。',
    failed:'更新没有完成，已保留原版本。请检查网络和磁盘空间。',
    editing:'正在编辑或有内容尚未落盘。请先完成编辑，确认保存后再更新。'
  };

  async function call(action,fields={},ms=35000) {
    const res=await fetch('/api/qisi/update/'+action,{
      method:'POST',cache:'no-store',credentials:'same-origin',
      headers:{'X-Qisi-Update-Key':config.key,'X-Qisi-Client':config.version,...fields},
      signal:AbortSignal.timeout(ms)
    });
    const data=await res.json();
    if (!res.ok) throw Error(data.error || 'failed');
    return data;
  }
  function message(error) {return reasons[error.message]||reasons.failed;}
  function element(parent,tag,text) {
    const el=document.createElement(tag);
    el.textContent=text;
    parent.append(el);
    return el;
  }
  function details(text,canInstall=false) {
    if (dialog?.open) dialog.close();
    const box=dialog=document.createElement('dialog');
    box.id='qisi-update-dialog';
    const heading=element(box,'h3','栖思更新');
    heading.id='qisi-update-heading';
    box.setAttribute('aria-labelledby',heading.id);
    element(box,'small','当前 v'+config.version+(config.local?' · 本地开发版':''));
    element(box,'p',text);
    if(info?.notes) element(box,'pre',info.notes);
    if (canInstall) {
      const apply=element(box,'button','立即更新');
      apply.className='apply';
      apply.onclick=()=>{ box.close(); install(); };
    }
    element(box,'button',canInstall?'稍后':'关闭').onclick=()=>box.close();
    box.onclose=()=>box.remove();
    document.body.append(box);
    box.showModal();
  }
  function paint() {
    const upgrade=info?.status==='available';
    const newer=upgrade || (info?.latest && !['current','ahead'].includes(info.status));
    button.classList.toggle('available',!!newer);
    button.disabled=checking || installing;
    button.textContent=installing?'正在校验…':checking?'检查中…':upgrade?'更新到 v'+info.latest:
      newer?'新版 · 已保护':'检查更新';
    button.title='栖思 v'+config.version+(config.local?' · 本地开发版':'')+
      (upgrade?' · 点击安装，保留导图和偏好':' · 查看更新');
  }
  async function check(manual) {
    if (installing) return;
    if (checking) {
      if (manual) {showWhenReady=true;paint();}
      return;
    }
    checking=true;
    if (manual) paint();
    try {
      info=await call('check',manual?{'X-Qisi-Manual':'1'}:{},100000);
      if(manual || showWhenReady) {
        const text=info.status==='available'?'发现新版本 v'+info.latest+'，安装后将自动重新打开。':
          info.status==='current'?(config.local?'本机与最新正式版版本号相同，保留本机内容。':'已经是最新正式版。'):
          info.status==='ahead'?'本机版本高于正式版 v'+info.latest+'，不会降级。':reasons[info.status]||reasons.failed;
        details(text,info.status==='available');
      }
    } catch (e) {if(manual || showWhenReady) details(message(e));}
    finally {checking=false;showWhenReady=false;paint();}
  }
  async function install() {
    if (installing || checking || info?.status!=='available') return;
    const stamp=guard();
    if (!stamp) return details(reasons.editing);
    installing=true;
    paint();
    try {
      const staged=await call('install',{'X-Qisi-Target':info.latest},135000);
      if (stamp!==guard()) {
        await call('cancel',{'X-Qisi-Trial':staged.trial}).catch(()=>{});
        details('下载期间编辑内容有变化，已暂停切换。请在保存后重新点击更新。');
        return;
      }
      location.replace(entry+'?trial='+encodeURIComponent(staged.trial));
    } catch (e) {
      info=null;
      details(message(e));
    } finally {installing=false;paint();}
  }

  function fallback() {
    if (settled) return;
    settled=true;
    clearTimeout(timer);
    try {sessionStorage.setItem('qisi:update-fallback',config.version);} catch {}
    call('cancel',{'X-Qisi-Trial':trial},2500).catch(()=>{}).finally(()=>location.replace(entry));
  }
  if (trial) {
    timer=setTimeout(fallback,20000);
    window.addEventListener('error',e=>{if(e.error)fallback();});
    window.addEventListener('unhandledrejection',fallback);
    document.addEventListener('DOMContentLoaded',()=>{document.body.inert=true;},{once:true});
  } else if (new URLSearchParams(location.search).has('trial')) {
    history.replaceState(null,'',entry);
  }

  window.__qisiUpdate={version:config.version,async mount(pill,ready) {
    if (mounted || settled) return;
    mounted=true;
    guard=ready;
    const style=document.createElement('style');
    style.textContent=`
      #qisi-update{border:0;background:transparent;padding:5px 8px;font-size:12px;color:#53625c;cursor:pointer;white-space:nowrap}
      #qisi-update.available,#qisi-update-dialog .apply{background:#215845;color:#fff;border-radius:8px}
      #qisi-update:hover{box-shadow:0 0 0 1px #bccdc6 inset;border-radius:8px}
      #qisi-update-dialog{width:min(420px,88vw);max-height:75vh;overflow:auto;overflow-wrap:anywhere;padding:22px;border:1px solid #ddd;border-radius:14px;color:#24332f}
      #qisi-update-dialog h3{margin:0 0 6px}#qisi-update-dialog small{color:#56625c}
      #qisi-update-dialog p,#qisi-update-dialog pre{font:14px/1.6 system-ui;white-space:pre-wrap}
      #qisi-update-dialog button{padding:7px 14px;border:1px solid #ddd;background:#fff;border-radius:7px;cursor:pointer;margin-right:8px}
      #qisi-update-dialog::backdrop{background:#0003}
      @media(max-width:760px){#qisi-update{max-width:22vw;overflow:hidden;text-overflow:ellipsis}body.qisi-v2 .document-head{min-width:0;flex-shrink:1}}
    `;
    document.head.append(style);
    button=document.createElement('button');
    button.id='qisi-update';
    button.type='button';
    button.onmousedown=e=>e.preventDefault();
    button.onclick=()=>info?.status==='available'?install():check(true);
    pill.before(button);
    paint();
    if (trial) {
      try {
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        if (settled || !window.QisiApp || !window.Zhijian || !document.querySelector('.map-node') ||
            !document.getElementById('qisi-disk-pill') || !Zhijian.getDocument().maps.length) return fallback();
        const ack=await call('confirm',{'X-Qisi-Trial':trial},12000);
        if (ack.current!==config.version || settled) return fallback();
        settled=true;
        clearTimeout(timer);
        history.replaceState(null,'',entry);
        document.body.inert=false;
        button.textContent='已更新至 v'+config.version;
        setTimeout(paint,6000);
      } catch {fallback();return;}
    } else {
      let failed=false;
      try { failed=!!sessionStorage.getItem('qisi:update-fallback');sessionStorage.removeItem('qisi:update-fallback'); } catch {}
      if (failed || config.rolledBack) details('新版未能正常启动，已回到可用版本。');
    }
    setTimeout(()=>check(false),1200);
    setInterval(()=>{if(!document.hidden)check(false);},6*60*60*1000);
  }};
}
