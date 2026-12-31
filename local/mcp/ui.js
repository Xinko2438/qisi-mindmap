(() => {
  'use strict';
  const route='/api/qisi/mcp/ui/';
  const reads=[['notes','备注'],['attachments','附件图片'],['tables','表格'],['styles','节点样式'],['relations','分支内关联']];
  const actions=[['add','新增'],['rename','改名'],['organize','分支内整理']];
  const qisiWindowId='qisi-mcp-window:'+crypto.randomUUID();
  let attached=false;
  async function request(name,data={}){
    const response=await fetch(route+name,{method:'POST',headers:{'Content-Type':'application/json','X-Qisi-MCP-Protocol':'1'},
      body:JSON.stringify(data),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});
    const result=await response.json().catch(()=>null);
    if(!response.ok||!result?.ok)throw Error(result?.code||'service_unavailable');
    return result.value;
  }
  function make(parent,tag,text){const el=document.createElement(tag);if(text!==undefined)el.textContent=text;parent.append(el);return el;}
  function field(parent,labelText,control){const row=make(parent,'label');row.className='qisi-mcp-field';make(row,'span',labelText);row.append(control);return row;}
  function checkbox(parent,key,labelText,group,checked=false,disabled=false){
    const row=make(parent,'label');row.className='qisi-mcp-check';const input=make(row,'input');input.type='checkbox';input.dataset[group]=key;input.checked=checked;input.disabled=disabled;make(row,'span',labelText);return input;
  }
  function styles(){
    if(document.getElementById('qisi-mcp-style'))return;
    const style=make(document.head,'style');style.id='qisi-mcp-style';style.textContent=`
      #qisi-mcp-dialog{width:min(680px,94vw);max-height:84vh;overflow:auto;border:1px solid #d9e2dd;border-radius:14px;padding:20px;color:#263b33;background:#fff;font:14px/1.55 system-ui}
      #qisi-mcp-dialog h3{margin:0 0 12px;font-size:18px}#qisi-mcp-dialog h4{margin:18px 0 8px;font-size:14px}
      #qisi-mcp-dialog p{margin:7px 0;color:#58655e}#qisi-mcp-dialog button,#qisi-mcp-dialog select{font:inherit}
      #qisi-mcp-dialog button{border:1px solid #d7dfda;background:#fff;color:#2d5144;border-radius:7px;padding:7px 11px;cursor:pointer;margin:4px 6px 0 0}
      #qisi-mcp-dialog button[data-primary]{background:#205b46;color:#fff;border-color:#205b46}#qisi-mcp-dialog button:disabled{opacity:.5;cursor:not-allowed}
      #qisi-mcp-dialog .qisi-mcp-warning{padding:10px 12px;background:#fff8e9;border:1px solid #ead7a8;border-radius:8px;color:#694f1e}
      #qisi-mcp-dialog .qisi-mcp-field{display:grid;grid-template-columns:118px minmax(0,1fr);align-items:center;gap:10px;margin:8px 0}
      #qisi-mcp-dialog select{width:100%;min-width:0;border:1px solid #ccd7d1;border-radius:7px;padding:7px;background:white;color:inherit}
      #qisi-mcp-dialog .qisi-mcp-options{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
      #qisi-mcp-dialog .qisi-mcp-option-group{display:flex;flex-direction:column;gap:5px;min-width:0}
      #qisi-mcp-dialog .qisi-mcp-check{display:flex;align-items:center;gap:7px;color:#3b5148}
      #qisi-mcp-dialog .qisi-mcp-row{border-top:1px solid #edf0ee;padding:10px 0;overflow-wrap:anywhere}
      #qisi-mcp-dialog .qisi-mcp-row small{display:block;color:#69766f}#qisi-mcp-dialog code{display:block;word-break:break-all;padding:8px;background:#f2f5f3;border-radius:6px;margin:8px 0}
      #qisi-mcp-dialog .qisi-mcp-diff{white-space:pre-wrap;background:#f5f7f6;border-radius:8px;padding:10px;margin:10px 0;color:#37463f}
      #qisi-mcp-dialog::backdrop{background:#0004}@media(max-width:540px){#qisi-mcp-dialog{padding:14px}.qisi-mcp-options{grid-template-columns:1fr!important}.qisi-mcp-field{grid-template-columns:1fr!important;gap:3px!important}}
    `;
  }
  function branchOptions(map){
    if(!map)return[];
    const parents=new Map();for(const node of Object.values(map.nodes||{}))for(const child of node.children||[])parents.set(child,node.id);
    const pathFor=id=>{const labels=[],seen=new Set();let current=id;while(current&&map.nodes[current]&&!seen.has(current)){seen.add(current);labels.unshift(map.nodes[current].title||'（空标题）');current=parents.get(current);}return labels.join(' › ');};
    const ids=[],visit=id=>{if(!map.nodes[id])return;ids.push(id);for(const child of map.nodes[id].children||[])visit(child);};
    for(const id of map.roots||[map.rootId])visit(id);
    return ids.map(id=>({id,label:pathFor(id)+'  ·  '+id}));
  }
  function download(name,text){
    const a=document.createElement('a'),url=URL.createObjectURL(new Blob([text],{type:'application/json;charset=utf-8'}));
    a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function mount(panel,{state}){
    if(attached)return;attached=true;styles();
    const open=make(panel,'button','外部 AI（MCP）');open.type='button';open.id='qisi-mcp-open';
    let until=0, heartbeatTimer, last='', serial=Promise.resolve();
    open.onclick=async()=>{await activity(Math.max(until,Date.now()+9000));await openDialog(state,sendWindow);};
    const sendWindow=async()=>{
      if(until<=Date.now()){clearInterval(heartbeatTimer);return;}
      let info={dirty:true,editing:false,busy:false};
      try{const s=state();info={dirty:!!s.dirty,editing:!!s.editing,busy:!!s.busy};}catch{}
      const key=JSON.stringify(info);
      if(last===key)return serial;
      last=key;
      serial=serial.then(()=>request('window',{windowId:qisiWindowId,...info})).catch(()=>{last='';});
      return serial;
    };
    // Keep ordinary editing completely quiet. A settings visit or active
    // grant wakes connected editors via the existing local event stream.
    function activity(deadline){
      clearInterval(heartbeatTimer);until=deadline;last='';
      if(!Number.isFinite(deadline)||deadline<=Date.now())return;
      heartbeatTimer=setInterval(()=>{last='';sendWindow();},900);
      return sendWindow();
    }
    window.__qisiMcpUI.activity=activity;
    const pill=document.getElementById('qisi-disk-pill');
    if(pill)new MutationObserver(()=>{if(until>Date.now())sendWindow();})
      .observe(pill,{attributes:true,attributeFilter:['aria-busy','class']});
    window.addEventListener('pageshow',()=>activity(until));
    for(const event of ['input','change','compositionstart','compositionend','focusin','focusout','keydown','pointerup'])
      document.addEventListener(event,()=>{if(until>Date.now())queueMicrotask(sendWindow);},true);
    window.addEventListener('pagehide',()=>clearInterval(heartbeatTimer));
  }
  async function openDialog(getState,sendWindow){
    if(document.getElementById('qisi-mcp-dialog'))return;
    const dialog=make(document.body,'dialog');dialog.id='qisi-mcp-dialog';
    make(dialog,'h3','外部 AI（本机 MCP）');
    make(dialog,'p','默认关闭。先在栖思选定一张导图和一个分支，再选可读取字段与允许动作。授权只按导图 ID 和分支 ID 生效，同名不会混用。');
    make(dialog,'p','客户端可能把授权范围内的资料发给云端模型，也可能产生费用。栖思不控制客户端的数据去向；如需不发往外网，请主动关闭客户端联网并核对其设置。');
    const msg=make(dialog,'p','');msg.id='qisi-mcp-message';
    const consent=make(dialog,'div','');consent.className='qisi-mcp-warning';
    make(consent,'strong','需要你确认的操作');make(consent,'p','批量改名或更换父节点前，请在此核对影响并确认。删除、覆盖整支请回到画布操作。扩大读取范围需要重新授权。');
    const snapshot=(()=>{try{return getState();}catch{return null;}})();
    const lib=snapshot?.library;
    const form=make(dialog,'section','');make(form,'h4','本次授权');
    const mapSelect=document.createElement('select');mapSelect.id='qisi-mcp-map';mapSelect.setAttribute('aria-label','选择导图');mapSelect.append(new Option('选择导图…',''));
    for(const map of lib?.maps||[])mapSelect.append(new Option(`${map.title||'（空标题）'}  ·  ${map.id}`,map.id));
    field(form,'导图',mapSelect);
    const branchSelect=document.createElement('select');branchSelect.id='qisi-mcp-branch';branchSelect.setAttribute('aria-label','选择分支');branchSelect.append(new Option('先选择导图…',''));
    field(form,'分支',branchSelect);
    const options=make(form,'div','');options.className='qisi-mcp-options';
    const readGroup=make(options,'div','');readGroup.className='qisi-mcp-option-group';make(readGroup,'strong','可读取');
    const actionGroup=make(options,'div','');actionGroup.className='qisi-mcp-option-group';make(actionGroup,'strong','可执行');
    for(const [key,label] of reads)checkbox(readGroup,key,label,'read',false);
    for(const [key,label] of actions)checkbox(actionGroup,key,label,'action',false);
    make(form,'small','默认只读标题与结构。新增只接受标题。允许改名后，可直接修改一个普通标题，批量改名需要确认。带图片或局部格式的标题请在画布中编辑。');
    const grantButton=make(dialog,'button','创建 1 小时授权');grantButton.type='button';grantButton.id='qisi-mcp-grant';grantButton.dataset.primary='';
    const currentInfo=make(dialog,'p','');currentInfo.id='qisi-mcp-current-info';
    const grantBox=make(dialog,'div','');grantBox.id='qisi-mcp-issued';
    const active=make(dialog,'section','');make(active,'h4','当前授权');const activeRows=make(active,'div','');activeRows.id='qisi-mcp-active';
    const pending=make(dialog,'section','');make(pending,'h4','等待本机确认');const pendingRows=make(pending,'div','');pendingRows.id='qisi-mcp-pending';
    const history=make(dialog,'section','');make(history,'h4','最近整理与撤回');const historyRows=make(history,'div','');historyRows.id='qisi-mcp-history';
    const close=make(dialog,'button','关闭');close.type='button';close.onclick=()=>dialog.close();
    let stateTimer,guardTimer,issuing=false;
    dialog.onclose=()=>{clearInterval(stateTimer);clearInterval(guardTimer);dialog.remove();};document.body.append(dialog);dialog.showModal();

    function fillBranches(){
      const map=(lib?.maps||[]).find(row=>row.id===mapSelect.value);branchSelect.replaceChildren(new Option(map?'选择分支…':'先选择导图…',''));
      for(const row of branchOptions(map))branchSelect.append(new Option(row.label,row.id));
      currentInfo.textContent='';grantBox.replaceChildren();
    }
    mapSelect.onchange=fillBranches;
    branchSelect.onchange=()=>{
      const map=(lib?.maps||[]).find(row=>row.id===mapSelect.value),node=map?.nodes?.[branchSelect.value];
      currentInfo.textContent=node?`本机范围：${map.title||'（空标题）'} / ${node.title||'（空标题）'}。授权按 ID 绑定。`:'';
    };
    const isBlocked=()=>{
      let s;try{s=getState();}catch{}
      return !s||s.blocked||!!s.dirty||!!s.editing||!!s.busy;
    };
    if(!lib||!lib.maps?.length){msg.textContent='暂时无法读取图库，请确认保存服务已就绪。';grantButton.disabled=true;}
    else if(isBlocked()){msg.textContent='检测到输入、未保存内容或同步未完成。请先完成保存，再创建授权。';grantButton.disabled=true;}
    else msg.textContent='授权和撤权由栖思窗口处理；跨父节点移动须在此查看影响并确认，客户端没有确认工具。';
    // Initial fit and autosave can temporarily be busy. A transient condition
    // must not leave this dialog permanently disabled.
    const ready=()=>!!lib?.maps?.length&&!issuing&&!isBlocked();
    guardTimer=setInterval(()=>{grantButton.disabled=!ready();},150);
    grantButton.onclick=async()=>{
      if(isBlocked()){msg.textContent='当前窗口有输入或待保存内容，未创建授权。';return;}
      if(!mapSelect.value||!branchSelect.value){msg.textContent='请明确选择导图和分支。';return;}
      issuing=grantButton.disabled=true;msg.textContent='正在核对图库并创建授权…';
      const readsValue=Object.fromEntries(reads.map(([key])=>[key,!!form.querySelector(`[data-read="${key}"]`)?.checked]));
      const actionsValue=Object.fromEntries(actions.map(([key])=>[key,!!form.querySelector(`[data-action="${key}"]`)?.checked]));
      try{
        const mapId=mapSelect.value,rootId=branchSelect.value;
        await sendWindow();
        if(!dialog.open||isBlocked()||mapId!==mapSelect.value||rootId!==branchSelect.value)throw Error('input_active');
        const issued=await request('grant',{mapId,rootId,baseVersion:snapshot.version,reads:readsValue,actions:actionsValue});
        grantBox.replaceChildren();make(grantBox,'p','已创建 1 小时授权。复制编号并手动提供给 MCP 客户端；撤回可随时在此完成。');
        const code=make(grantBox,'code',issued.grantId);code.dataset.qisiGrantId='';
        const copy=make(grantBox,'button','复制授权编号');copy.type='button';copy.onclick=async()=>{try{await navigator.clipboard.writeText(issued.grantId);msg.textContent='授权编号已复制。';}catch{msg.textContent='复制失败，请手动复制上方编号。';}};
        msg.textContent='授权已创建。客户端可按“准备 → 执行 → 复盘”使用工具。';await refreshUI();
      }catch(e){msg.textContent=friendly(e.message);}
      issuing=false;grantButton.disabled=!ready();
    };
    let refreshing=false,openDetail=null;
    await refreshUI();stateTimer=setInterval(()=>{if(dialog.open)refreshUI();},3000);
    async function refreshUI(){
      if(refreshing)return;refreshing=true;
      try{
        const data=await request('state');activeRows.replaceChildren();
        if(!data.grants.length)make(activeRows,'p','没有活动授权。');
        for(const grant of data.grants){
          const row=make(activeRows,'div','');row.className='qisi-mcp-row';
          make(row,'strong',`${grant.mapTitle} / ${grant.rootTitle}`);
          make(row,'small',`读取：${[...(grant.reads.notes?['备注']:[]),...(grant.reads.attachments?['附件']:[]),...(grant.reads.tables?['表格']:[]),...(grant.reads.styles?['样式']:[]),...(grant.reads.relations?['关联']:[])].join('、')||'标题和结构'}；动作：${actions.filter(([key])=>grant.actions[key]).map(([,label])=>label).join('、')||'只读'}；到期 ${new Date(grant.expiresAt).toLocaleTimeString()}`);
          const revoke=make(row,'button','撤回授权');revoke.type='button';revoke.onclick=async()=>{
            if(!confirm('撤回后，后续工具读取、排队写入和重试都会被拒绝。已写入内容不会自动回滚。确定撤回？'))return;
            revoke.disabled=true;try{await request('revoke',{grantId:grant.grantId});msg.textContent='授权已撤回。';await refreshUI();}
            catch(e){msg.textContent=friendly(e.message);revoke.disabled=false;}
          };
        }
        if(openDetail?.type!=='pending'){
          pendingRows.replaceChildren();
          if(!data.pendingReviews.length)make(pendingRows,'p','没有等待确认的操作。');
          for(const review of data.pendingReviews){
            const row=make(pendingRows,'div','');row.className='qisi-mcp-row';row.dataset.mapId=review.mapId;
            make(row,'strong',`${review.mapTitle} / ${review.rootTitle}`);
            const types=review.changes.map(change=>({move:'跨父节点移动',add:'新增',rename:'改名'}[change.type]||'整理'));
            make(row,'small',`${types.join('、')}；${new Date(review.createdAt).toLocaleString()}；${review.stale?'版本已变化，请取消并重新准备':'等待你查看影响并确认'}`);
            const preview=make(row,'button',review.stale?'查看变更':'查看影响');preview.type='button';
            preview.dataset.qisiReviewPreview=review.reviewId;preview.disabled=review.stale;
            preview.onclick=()=>showReviewPreview(review.reviewId,row);
            const cancel=make(row,'button','取消');cancel.type='button';cancel.dataset.qisiReviewCancel=review.reviewId;
            cancel.onclick=async()=>{cancel.disabled=true;try{await request('review-cancel',{reviewId:review.reviewId});
              if(openDetail?.id===review.reviewId)openDetail=null;msg.textContent='待确认操作已取消。';await refreshUI();}
              catch(e){msg.textContent=friendly(e.message);cancel.disabled=false;}};
          }
        }
        if(openDetail?.type!=='undo'){
          historyRows.replaceChildren();
          if(!data.operations.length)make(historyRows,'p','还没有 MCP 整理记录。');
          for(const op of data.operations){
            const row=make(historyRows,'div','');row.className='qisi-mcp-row';row.dataset.mapId=op.mapId;
            make(row,'strong',`${op.mapTitle} / ${op.rootTitle}`);
            make(row,'small',`${op.changes.map(change=>({add:'新增',rename:'改名',move:'移动'}[change.type]||'整理')).join('、')||'整理'}；${new Date(op.at).toLocaleString()}；${op.undone?'已撤回':'未撤回'}`);
            const preview=make(row,'button',op.undone?'查看记录':'复核 / 撤回');preview.type='button';preview.dataset.qisiUndoPreview=op.operationId;
            preview.onclick=()=>showPreview(op.operationId,row);
          }
        }
      }catch(e){activeRows.replaceChildren();historyRows.replaceChildren();make(activeRows,'p','暂时无法读取授权与操作记录。');msg.textContent=friendly(e.message);}
      finally{refreshing=false;}
    }

    async function showPreview(operationId,row){
      for(const old of row.querySelectorAll('.qisi-mcp-diff,.qisi-mcp-confirm,.qisi-mcp-recovery,.qisi-mcp-close'))old.remove();
      openDetail={type:'undo',id:operationId,row};
      try{
        const preview=await request('undo-preview',{operationId}),box=make(row,'div','');box.className='qisi-mcp-diff';
        const currentLibrary=(()=>{try{return getState()?.library;}catch{return null;}})();
        const titles=new Map();
        const selectedMap=currentLibrary?.maps?.find(item=>item.id===row.dataset.mapId);
        for(const [id,node] of Object.entries(selectedMap?.nodes||{}))titles.set(id,node.title||'（空标题）');
        for(const item of preview.diff||[])for(const field of item.fields||[])for(const value of [field.before,field.after])
          if(value&&typeof value==='object'&&!Array.isArray(value)&&typeof value.title==='string'&&value.id)titles.set(value.id,value.title||'（空标题）');
        const lines=[];
        for(const item of preview.diff||[])for(const field of item.fields||[]){
          const value=v=>v===null?'（无）':Array.isArray(v)?(v.length?v.map(id=>`${titles.get(id)||'已移除'} · ${id}`).join(' → '):'（空）'):
            v&&typeof v==='object'&&typeof v.title==='string'?`${v.title||'（空标题）'} · ${v.id||''}`:typeof v==='object'?JSON.stringify(v):String(v);
          lines.push(`${field.label} · ${item.nodeId}\n操作前：${value(field.before)}\n操作后：${value(field.after)}${preview.status==='conflict'?`\n当前：${value(field.current)}`:''}`);
        }
        box.textContent=(preview.status==='conflict'?'发现后续变化，未撤回。\n':'将恢复这些字段。请核对后确认。\n')+lines.join('\n\n');
        if(preview.status==='ready'){
          const confirmButton=make(row,'button','确认撤回');confirmButton.type='button';confirmButton.className='qisi-mcp-confirm';confirmButton.dataset.qisiUndoConfirm='';
          confirmButton.onclick=async()=>{
            confirmButton.disabled=true;try{await request('undo',{approvalToken:preview.approvalToken});openDetail=null;msg.textContent='整理已撤回。';await refreshUI();}
            catch(e){msg.textContent=friendly(e.message);confirmButton.disabled=false;}
          };
        }else{
          const backup=make(row,'button','下载分支恢复副本');backup.type='button';backup.className='qisi-mcp-recovery';
          backup.onclick=async()=>{backup.disabled=true;try{const result=await request('recovery',{operationId});
            const lib=JSON.parse(result.libraryText);
            download(result.fileName,ZPortableMap.fromLibrary(lib,lib.activeId));}
            catch(e){msg.textContent=friendly(e.message);}finally{backup.disabled=false;}};
        }
        const close=make(row,'button','收起详情');close.type='button';close.className='qisi-mcp-close';
        close.onclick=()=>{openDetail=null;refreshUI();};
      }catch(e){msg.textContent=friendly(e.message);}
    }

    async function showReviewPreview(reviewId,row){
      for(const old of row.querySelectorAll('.qisi-mcp-diff,.qisi-mcp-review-approve,.qisi-mcp-close'))old.remove();
      openDetail={type:'pending',id:reviewId,row};
      try{
        const preview=await request('review-preview',{reviewId}),box=make(row,'div','');box.className='qisi-mcp-diff';
        const currentLibrary=(()=>{try{return getState()?.library;}catch{return null;}})();
        const selectedMap=currentLibrary?.maps?.find(item=>item.id===preview.mapId),titles=new Map();
        for(const [id,node] of Object.entries(selectedMap?.nodes||{}))titles.set(id,node.title||'（空标题）');
        for(const item of preview.diff||[])for(const field of item.fields||[])for(const value of [field.before,field.after])
          if(value&&typeof value==='object'&&!Array.isArray(value)&&typeof value.title==='string'&&value.id)titles.set(value.id,value.title||'（空标题）');
        const value=v=>v===null?'（无）':Array.isArray(v)?(v.length?v.map(id=>`${titles.get(id)||'已移除'} · ${id}`).join(' → '):'（空）'):
          v&&typeof v==='object'&&typeof v.title==='string'?`${v.title||'（空标题）'} · ${v.id||''}`:typeof v==='object'?JSON.stringify(v):String(v);
        const lines=[];
        for(const item of preview.diff||[])for(const field of item.fields||[])lines.push(`${field.label} · ${item.nodeId}\n操作前：${value(field.before)}\n操作后：${value(field.after)}`);
        const moves=(preview.changes||[]).filter(change=>change.type==='move');
        const moveText=moves.map(move=>`${move.nodeTitle||titles.get(move.nodeId)||move.nodeId}：${move.fromParentTitle||titles.get(move.fromParentId)||move.fromParentId} → ${move.parentTitle||titles.get(move.parentId)||move.parentId}`).join('\n');
        const prompt=moves.length?'确认前请检查移动影响':'确认前请检查每个标题的修改';
        box.textContent=`${prompt}。点击确认后才会写入。\n${moveText}\n\n${lines.join('\n\n')}`;
        const approve=make(row,'button','确认执行这次整理');approve.type='button';approve.className='qisi-mcp-review-approve';approve.dataset.qisiReviewApprove='';
        approve.onclick=async()=>{
          approve.disabled=true;try{const result=await request('review-approve',{approvalToken:preview.approvalToken});
            openDetail=null;msg.textContent=result.status==='applied'?'已按你的确认执行。':'该请求已处理。';await refreshUI();}
          catch(e){openDetail=null;msg.textContent=friendly(e.message);await refreshUI();}
        };
        const close=make(row,'button','取消');close.type='button';close.className='qisi-mcp-close';
        close.onclick=async()=>{try{await request('review-cancel',{reviewId});}catch{}openDetail=null;await refreshUI();};
      }catch(e){openDetail=null;msg.textContent=friendly(e.message);await refreshUI();}
    }
  }
  function friendly(code){
    return ({input_active:'检测到输入或未完成保存，操作已暂停。',window_unavailable:'栖思窗口未就绪，请重新打开后再操作。',
      grant_revoked:'授权已撤回或已过期。',scope_changed:'分支结构已变化，请在栖思重新选择并授权。',
      version_conflict:'导图版本已变化，请重新准备分支后再执行。',service_unavailable:'本机服务暂不可用，未确认操作结果。',
      grant_limit:'活动授权已达上限，请先撤回旧授权。',review_queue_full:'待确认提案已满，请先处理或取消已有提案。',
      approval_expired:'确认已过期，请重新查看影响。',review_unavailable:'提案已取消或过期，请重新准备。'}[code]||'请求未执行，请在栖思检查授权、输入状态和版本。');
  }
  window.__qisiMcpUI={mount};
})();
