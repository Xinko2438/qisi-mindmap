/* Application extensions: templates, bulk entry, command/search palette, task marks. */
(function(global){
'use strict';
function create(api){
 const C=global.ZCore,R=global.ZReuse,$=id=>document.getElementById(id),esc=C.esc;
 const {state,map,commit,dialog,closeModal,toast,finishEdit,scheduleSave,select,switchMap,renderAll,download}=api;
 function guarded(fn){try{if(state.conflict)throw Error('请先处理另一个窗口的更新。');fn();}catch(e){toast(e.message,true);}}
 function replace(lib){api.replaceLibrary(C.validateLibrary(lib));scheduleSave();}
 function addMap(m){guarded(()=>{const lib=C.clone(api.getLibrary());lib.maps.push(m);replace(lib);closeModal();switchMap(m.id);state.tab='outline';renderAll();});}
 function preview(m){const l=C.layout(m),b=l.bounds;return `<svg class="template-preview" viewBox="${b.x} ${b.y} ${b.w} ${b.h}" aria-hidden="true">${l.edges.map(e=>`<path d="${C.edgePath(l.byId[e.from],l.byId[e.to],m.appearance)}" fill="none" stroke="#afbfcd" stroke-width="5"/>`).join('')}${l.nodes.map(n=>`<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="9" fill="${n.d===0?'#adc2dd':'#e2e9e5'}"/>`).join('')}</svg>`;}
 function templates(){
  const items=[...R.BUILTINS,...api.getLibrary().templates],user=new Set(api.getLibrary().templates.map(t=>t.id));
  dialog('从一个结构开始',`<p class="modal-small">模板只创建新导图，不会覆盖已有内容。自定义模板会随 JSON 与便携 HTML 一起备份。</p><div class="template-grid">${items.map(t=>{const m=t.spec?R.fromSpec(t.spec):t.map;return `<section class="template-card"><button class="template-use" data-template-use="${t.id}">${preview(m)}<strong>${esc(t.name)}</strong><span>${esc(t.description)}</span><small>${Object.keys(m.nodes).length} 个节点 · ${user.has(t.id)?'我的模板':'内置模板'}</small></button>${user.has(t.id)?`<div class="template-tools"><button data-template-export="${t.id}">导出模板</button><button data-template-delete="${t.id}">删除</button></div>`:''}</section>`;}).join('')}</div>`,[{label:'保存当前图为模板',run:saveAsTemplate},{label:'导入模板',run:()=>$('template-input').click()},{label:'关闭',run:closeModal}],'模板库 / 可持续复用');
 }
 function useTemplate(id){const t=R.BUILTINS.find(t=>t.id===id)||api.getLibrary().templates.find(t=>t.id===id);if(!t)return;
  api.promptDialog('新导图名称',t.spec?.title||t.map.title,title=>guarded(()=>addMap(R.instantiate(t,title))),'创建导图');
 }
 function saveAsTemplate(){finishEdit();const original=C.clone(map());
  dialog('保存为可复用模板',`<label class="form-label">模板名称<input id="template-name" class="modal-input" maxlength="80" value="${esc(original.title.slice(0,80))}"></label><label class="template-option"><input type="checkbox" id="template-notes">包含备注与来源</label><p class="modal-small">默认保存结构、样式、标记、关系线，以及节点中已有的图片与表格（可能含私人内容）。勾选后会复制全部节点备注，分享模板前请检查私人内容。独立参考资料不包含在模板中。</p>`,[{label:'取消',run:closeModal},{label:'保存模板',class:'primary',run:()=>guarded(()=>{const source=C.clone(original);if(!$('template-notes').checked)for(const n of Object.values(source.nodes))n.note='';const lib=C.clone(api.getLibrary());lib.templates.push(R.saveTemplate(source,$('template-name').value));replace(lib);templates();toast('模板已保存，以后可以重复创建新导图。');})}]);
 }
 async function importTemplate(file){try{if(!file)return;if(file.size>C.LIMITS.file)throw Error('模板文件超过 6 MB。');const t=R.parseTemplate(await file.text());
  api.confirmDialog('导入模板？',`${esc(t.name)} · ${Object.keys(t.map.nodes).length} 个节点。模板可能包含备注，导入只添加到模板库。`,()=>guarded(()=>{const lib=C.clone(api.getLibrary());t.id=C.uid('tpl');lib.templates.push(t);replace(lib);templates();}),'添加模板');
 }catch(e){toast('模板导入失败：'+e.message,true);}finally{$('template-input').value='';}}
 function bulk(){finishEdit();const mapId=map().id,id=state.sel;
  dialog('批量添加子节点',`<p class="modal-small">添加到「${esc(map().nodes[id].title)}」下面。每行一个节点，用两个空格或 Tab 缩进一级。提交后可一次撤销。</p><textarea class="bulk-editor" id="bulk-input" spellcheck="false" placeholder="第一条思路\n  补充一点\n第二条思路" aria-label="批量大纲"></textarea><p id="bulk-preview" class="modal-small" aria-live="polite">输入后预览节点数量</p>`,[{label:'取消',run:closeModal},{label:'添加到导图',class:'primary',run:()=>guarded(()=>{if(map().id!==mapId||!map().nodes[id])throw Error('目标导图已改变。');const text=$('bulk-input').value;R.outline(text);let result;const ok=commit(m=>{result=R.addOutline(m,id,text);},'批量添加节点');if(ok){closeModal();select(id,{center:true});toast('已添加 '+result.count+' 个节点，可用 Ctrl Z 一次撤销。');}})}]);
  const input=$('bulk-input');input.focus();input.addEventListener('input',()=>{try{$('bulk-preview').textContent='将添加 '+R.outline(input.value).count+' 个节点，不替换原内容。';}catch(e){$('bulk-preview').textContent=e.message;}});
  input.addEventListener('keydown',e=>{if(e.key==='Tab'&&!e.isComposing){e.preventDefault();const start=input.selectionStart,end=input.selectionEnd;input.setRangeText('  ',start,end,'end');input.dispatchEvent(new Event('input'));}});
 }
 function mark(value){commit(m=>{if(value)m.nodes[state.sel].mark=value;else delete m.nodes[state.sel].mark;},'修改节点标记');if(state.detail?.type==='node')api.showDetail(state.sel);}
 function palette(){finishEdit();let items=[],cursor=0;
  const commands=[['toggle-inspector','收起或展开右侧编辑器','F4'],['new-root','新建独立主题','双击空白 / Ctrl Enter'],['detach-root','分离为独立主题','Ctrl Alt Enter'],['arrange-roots','整理独立主题位置','排列同画布的多棵主题树'],['node-images','添加或编辑图片','上传本地图片到选中节点'],['node-table','添加或编辑表格','Markdown 表格直接显示在节点'],['node-content','图片与表格','节点多媒体内容'],['app-menu','总菜单','全部文件、视图与资料操作'],['node-menu','节点右键菜单','编辑、组织与关系'],['link-node','建立关系线','Ctrl L：无需命名，点击目标节点'],['relation-settings','关系线样式与说明','选中关系线后可调整'],['undo','撤销','Ctrl Z'],['redo','重做','Ctrl Shift Z'],['note','查看节点备注','N'],['level-menu','展开层级','折叠与展开'],['view-menu','视图与布局','左右布局与导航图'],['export-menu','导出与备份','JSON HTML SVG PNG'],['references','参考资料','原有资料'],['toggle-sidebar','显示收起侧栏','B'],['toggle-minimap','显示隐藏导航图','导航小地图'],['zoom-in','放大画布','画布缩放'],['zoom-out','缩小画布','画布缩放'],['zoom-reset','实际大小','100% 视角'],['center-selection','居中选中节点','2'],['save-details','保存与备份状态','区分浏览器暂存和本地文件'],['appearance','外观设置','背景、线条、字体与节点形状'],['node-appearance','节点文字样式','字号、字色与作用范围'],['templates','模板库','从模板新建导图'],['new-map','新建空白导图','仅中心主题'],['save-template','保存为模板','复用当前结构'],['bulk-entry','批量添加节点','粘贴缩进大纲'],['mark-todo','标记为待办','给选中节点加待办'],['mark-done','标记为完成','给选中节点加完成'],['mark-star','标记为重点','强调选中节点'],['mark-clear','清除标记','恢复普通节点'],['share-map','只导出当前导图','单图 JSON 或独立网页 HTML'],['save','保存文件','保存完整资料库'],['export-json','下载 JSON 备份','可靠的数据交换'],['import','导入导图','Markdown / JSON / OPML'],['history','版本与恢复','恢复历史副本'],['fit','适合窗口','回到全图'],['help','使用帮助','快捷键与数据边界']];
  dialog('查找与命令',`<input class="modal-input" id="command-input" autocomplete="off" placeholder="查找全部导图的节点与备注，或输入操作名称…" aria-label="全库查找与命令" role="combobox" aria-controls="command-results" aria-expanded="true"><div id="command-results" role="listbox" class="command-results"></div><p class="modal-small">↑ ↓ 选择 · Enter 执行 · Esc 关闭。搜索包含所有导图及折叠节点的备注。</p>`,[{label:'关闭',run:closeModal}],'Ctrl K / 全库查找');
  const input=$('command-input'),list=$('command-results');
  function draw(){const q=input.value.trim().toLocaleLowerCase(),activeCommands=global.QisiApp?commands.filter(c=>c[0]!=='save-details'):commands;items=activeCommands.filter(c=>!q||(c[1]+c[2]).toLocaleLowerCase().includes(q)).map(([action,title,detail])=>({title,detail,run:()=>api.action(action)}));
   if(q){
    const hits=global.ZWorkspace?.findHits?.(api.getLibrary(),q)??R.search(api.getLibrary(),q);
    items.push(...hits.map(hit=>({title:hit.title,detail:hit.mapTitle+' · '+hit.excerpt,
     run:()=>api.locate(hit.mapId,hit.nodeId)})));
   }
   cursor=0;list.innerHTML=items.length?items.map((c,i)=>`<button id="command-${i}" role="option" aria-selected="${i===0}" tabindex="-1" data-command-index="${i}"><strong>${esc(c.title)}</strong><small>${esc(c.detail)}</small></button>`).join(''):'<p class="empty-text">没有匹配内容</p>';paint();
  }
  function paint(){const opts=[...list.querySelectorAll('[role=option]')];opts.forEach((el,i)=>{el.classList.toggle('active',i===cursor);el.setAttribute('aria-selected',String(i===cursor));});input.setAttribute('aria-activedescendant',opts[cursor]?.id||'');list.querySelector('.active')?.scrollIntoView({block:'nearest'});}
  function run(i){const item=items[i];if(!item)return;closeModal();item.run();}
  input.oninput=draw;input.onkeydown=e=>{if(e.isComposing)return;const opts=[...list.querySelectorAll('[role=option]')];if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();const count=opts.length||items.length;if(count)cursor=(cursor+(e.key==='ArrowDown'?1:-1)+count)%count;paint();}else if(e.key==='Enter'){e.preventDefault();const opt=opts[cursor];run(opt&&opt.dataset.commandIndex!==undefined?Number(opt.dataset.commandIndex):cursor);}};
  list.onclick=e=>{const b=e.target.closest('[data-command-index]');if(b)run(Number(b.dataset.commandIndex));};draw();input.focus();
 }
 document.addEventListener('click',e=>{const use=e.target.closest('[data-template-use]');if(use){useTemplate(use.dataset.templateUse);return;}const exp=e.target.closest('[data-template-export]');if(exp){const t=api.getLibrary().templates.find(t=>t.id===exp.dataset.templateExport);download(R.templateText(t),'枝间模板_'+t.name.replace(/[<>:"/\\|?*]/g,'_')+'.json','application/json');toast('已导出模板；分享前请检查备注。');return;}const del=e.target.closest('[data-template-delete]');if(del)api.confirmDialog('删除这个模板？','只删除模板库中的副本，已经创建的导图不会受到影响。',()=>guarded(()=>{const lib=C.clone(api.getLibrary());lib.templates=lib.templates.filter(t=>t.id!==del.dataset.templateDelete);replace(lib);templates();}),'删除模板',true);});
 $('template-input').addEventListener('change',e=>importTemplate(e.target.files[0]));
 const handlers={templates,'save-template':saveAsTemplate,'bulk-entry':bulk,'command-palette':palette,'mark-todo':()=>mark('todo'),'mark-done':()=>mark('done'),'mark-star':()=>mark('star'),'mark-clear':()=>mark('')};
 return {handle(name){if(!handlers[name])return false;try{handlers[name]();}catch(e){toast(e.message,true);}return true;},palette};
}
 global.ZFeatures={create};
})(window);
