// Build in memory. A deterministic documents host lets us delay replies *after*
// a commit and interleave writes from an independent window. No installed app.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import http from 'node:http';
import {readFileSync} from 'node:fs';
const transport=readFileSync(new URL('../local/transport.js',import.meta.url),'utf8');
import {once} from 'node:events';
import {render} from '../local/library.mjs';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_PATH || 'playwright');
const Core=require('../src/core.js');
const {library,fromSpec}=require('../src/reuse.js');
const html=require('../v2/build.cjs').render();
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,label) {
  for(let i=0;i<160;i++) { if(await fn())return; await pause(50); }
  throw Error('timeout: '+label);
}
const errors=[];
const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH||undefined,
  args:['--disable-background-networking','--proxy-server=http://127.0.0.1:0','--proxy-bypass-list=127.0.0.1']});
const server=http.createServer((req,res)=>{res.writeHead(404);res.end();});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port;
assert(![4380,4393,47831].includes(server.address().port));

async function fixture(count=2) {
  let disk=library(fromSpec({title:'主图',children:['甲','乙']}));
  for(let i=1;i<count;i++)disk.maps.push(fromSpec({title:'图'+i,children:['丙']}));
  for(const m of disk.maps)m.view={x:610,y:370,k:1};
  disk.revision='r0';
  const [one,two]=disk.maps;
  const [x,y]=one.nodes[one.rootId].children,z=two.nodes[two.rootId].children[0];
  let version=1;
  const current=()=>({libraryId:disk.libraryId,diskVersion:'v'+version,libraryText:Core.serializeLibrary(disk)});
  const calls=[],receipts=new Map(),peers=new Set();
  const notify=()=>Promise.all([...peers].map(p=>p.evaluate(diskVersion=>window.signal?.({diskVersion}),'v'+version).catch(()=>{})));
  const ctx=await browser.newContext({viewport:{width:1360,height:860},serviceWorkers:'block'});
  ctx.setDefaultTimeout(8000);
  await ctx.route('**/*',route=> {
    const request=route.request();
    if(request.url()===origin+'/')return route.fulfill({contentType:'text/html',body:render(html,{library:disk,diskVersion:current().diskVersion}).replace(transport,'')});
    if(!request.url().startsWith(origin+'/qisi/'))errors.push('unexpected request '+request.url());
    return route.abort();
  });
  async function open(options={}) {
    const p=await ctx.newPage();
    const f={p,offline:false,readCount:0,lookups:0};
    p.on('pageerror',e=>errors.push(e.stack));
    p.on('close',()=>peers.delete(p));
    await p.exposeFunction('rpc',async(method,q)=>{
      if(method==='commit')calls.push({f,q});
      if(f.offline)throw Error('offline');
      if(method==='read'){
        f.readCount++;
        const result=current();
        await f.onRead?.(result);
        return result;
      }
      if(method==='receipt'){
        f.lookups++;
        return await f.onReceipt?.(q) || receipts.get(q) || {status:'unknown',opId:q};
      }
      const {libraryId,opId,baseVersion,libraryText,putIds,deleteIds,shared,mode}=q;
      assert.equal(libraryId,disk.libraryId);
      assert.match(opId,/^[a-f0-9-]{36}$/i);
      await f.before?.(q);
      if(receipts.has(opId))return {...receipts.get(opId),status:'duplicate'};
      if(baseVersion!==current().diskVersion)return {status:'conflict',diskVersion:current().diskVersion};
      if(f.reject)return {status:'rejected',code:'blocked',message:'模拟拒绝'};
      const input=Core.validateLibrary(JSON.parse(libraryText));
      if(mode==='replace')disk=input;
      else{
        assert.equal(mode,'edit');
        const rows=new Map(disk.maps.map(m=>[m.id,m]));
        for(const id of putIds) {
          const map=input.maps.find(m=>m.id===id);
          assert(map);
          if(rows.has(id))map.view=rows.get(id).view;
          rows.set(id,map);
        }
        for(const id of deleteIds)rows.delete(id);
        for(const key of shared){
          assert(['snapshots','templates','docs','mapOrder'].includes(key));
          if(key!=='mapOrder')disk[key]=input[key];
        }
        disk.maps=shared.includes('mapOrder') ? input.maps.map(m=>rows.get(m.id)) : [...rows.values()];
        assert.equal(disk.maps.length,rows.size);
        disk=Core.validateLibrary(disk);
      }
      const reply={status:'applied',opId,diskVersion:'v'+(++version)};
      receipts.set(opId,reply);
      void notify();
      await f.after?.(q);
      return reply;
    });
    await p.addInitScript(opts=>{
      if(opts.block){
        const set=Storage.prototype.setItem;
        Storage.prototype.setItem=function(k,v){if(k.includes(':draft:'))throw Error('quota');return set.call(this,k,v)};
        Object.defineProperty(window,'indexedDB',{value:undefined});
      }
      window.__qisiHostV2={documents:{
        read:()=>rpc('read'),commit:q=>rpc('commit',q),receipt:id=>rpc('receipt',id),
        subscribe:cb=>{window.signal=cb;return ()=>{window.signal=null};}
      }};
    },options);
    peers.add(p);
    await p.goto(origin+'/');
    await p.locator('#qisi-disk-pill').waitFor({state:'attached'});
    await until(()=>f.readCount>0,'initial documents.read');
    return Object.assign(f,{
      title:(id=x)=>nodeText(p,id),
      edit:(id,title,finish=true)=>edit(p,id,title,finish),
      key:key=>p.locator('#canvas').press(key),
      switch:id=>p.evaluate(id=>{
        const button=document.createElement('button');button.dataset.map=id;
        document.body.append(button);button.click();button.remove();
      },id),
      idle:async()=>{
        try{await p.waitForFunction(()=>document.querySelector('#qisi-disk-pill[aria-busy="false"]')?.textContent.includes('硬盘直存'));}
        catch(e){
          console.error(await p.locator('#qisi-disk-pill').textContent(),await f.drafts().then(rows=>rows.map(({ids,shared,request})=>({ids,shared,op:request?.opId}))));
          throw e;
        }
      },
      drafts:()=>p.evaluate(()=>Object.entries(localStorage).filter(([k])=>k.includes(':draft:')).map(([,v])=>JSON.parse(v))),
      close:()=>p.close()
    });
  }
  return {one,two,x,y,z,open,notify,calls,receipts,get disk(){return disk;},
    node:id=>disk.maps.find(m=>m.nodes[id])?.nodes[id],close:()=>ctx.close()};
}
const selector=id=>'.map-node[data-id="'+id+'"]';
const nodeText=(p,id)=>p.evaluate(id=>Zhijian.getDocument().maps.find(m=>m.nodes[id])?.nodes[id].title,id);
async function edit(p,id,title,finish=true) {
  await p.locator(selector(id)).dblclick();
  await p.locator('#inline-editor').fill(title);
  if(finish)await p.locator('#inline-editor').press('Enter');
}
function gate(){
  let release;
  const wait=new Promise(resolve=>release=resolve);
  return {release,wait};
}
const cases={
  async failedBackup({open,x,calls,node}) {
    const a=await open();
    const backup=library(fromSpec({title:'整库恢复不应执行'}));
    await a.p.locator('#import-input').setInputFiles({name:'recover.zhijian.json',mimeType:'application/json',buffer:Buffer.from(Core.serializeLibrary(backup))});
    await a.p.getByRole('button',{name:'恢复整个资料库'}).click();
    await a.p.evaluate(()=>{
      const prior=ZCore.serializeLibrary;
      ZCore.serializeLibrary=(value,space)=>{
        if(space===2){ZCore.serializeLibrary=prior;throw Error('模拟备份失败');}
        return prior(value,space);
      };
    });
    await a.p.getByRole('button',{name:'备份并恢复'}).click();
    await a.p.getByText(/整库恢复未执行/).waitFor();
    assert.equal(await a.title(),'甲');
    await a.edit(x,'普通后续编辑');
    await until(()=>node(x).title==='普通后续编辑','ordinary save');
    assert.equal(calls.length,1);
    assert.equal(calls[0].q.mode,'edit');
    assert.deepEqual(calls[0].q.deleteIds,[]);
  },
  async replace({open,one,two,calls}) {
    const a=await open();
    const restore=library(fromSpec({title:'从整库备份恢复',children:['恢复内容']}));
    await a.p.locator('#import-input').setInputFiles({name:'recover.zhijian.json',mimeType:'application/json',buffer:Buffer.from(Core.serializeLibrary(restore))});
    await a.p.getByRole('button',{name:'恢复整个资料库'}).click();
    const download=a.p.waitForEvent('download');
    await a.p.getByRole('button',{name:'备份并恢复'}).click();
    const stream=await (await download).createReadStream();
    let text='';stream.setEncoding('utf8');
    for await(const chunk of stream)text+=chunk;
    assert.deepEqual(Core.validateLibrary(JSON.parse(text)).maps.map(m=>m.id),[one.id,two.id]);
    await until(()=>calls.length>0,'whole library restore');
    await a.idle();
    assert.equal(calls[0].q.mode,'replace');
    assert.deepEqual(calls[0].q.deleteIds,[one.id,two.id]);
    assert.deepEqual(calls[0].q.putIds,restore.maps.map(m=>m.id));
    assert.deepEqual(calls[0].q.shared,['docs','templates','snapshots','mapOrder']);
    assert.equal(JSON.parse(calls[0].q.libraryText).maps[0].title,'从整库备份恢复');
  },
  async lostConflict({open,x,y,one,node,calls,receipts}) {
    const a=await open(), b=await open(), hold=gate();
    a.after=async()=>{a.after=null;await hold.wait;throw Error('ambiguous')};
    a.onReceipt=b.onReceipt=async opId=>({status:'unknown',opId});
    await a.edit(x,'未核对的旧文字');
    await until(()=>node(x).title==='未核对的旧文字','applied');
    await a.key('Control+z');
    await b.edit(y,'对端追加');
    await until(()=>node(y).title==='对端追加','peer after undo');
    // Deliberately inconsistent host. Even a missing receipt followed by
    // a version rejection must not let the earlier write consume an undo.
    const opId=calls[0].q.opId;
    const receipt=receipts.get(opId);
    receipts.delete(opId);
    hold.release();
    await until(()=>calls.filter(c=>c.f===a).length>=2,'retry against stale version');
    await pause(400);
    assert.equal(await a.title(),'甲');
    assert((await a.drafts()).some(row=>row.ids.includes(one.id) && row.request?.opId===opId));
    receipts.set(opId,receipt);
    a.onReceipt=null;
    await a.p.evaluate(()=>window.dispatchEvent(new Event('online')));
    await until(()=>node(x).title==='甲','late receipt wakes undo');
    assert.equal(node(y).title,'对端追加');
  },
  async reloadUndo({open,x,y,node}) {
    const a=await open(), b=await open(), hold=gate();
    // Both pages share the same recovery store. Neither can verify the
    // operation yet, even if the other page scans drafts in the meantime.
    a.onReceipt=b.onReceipt=async opId=>({status:'unknown',opId});
    a.after=async()=>{await hold.wait;throw Error('late failure');};
    await a.edit(x,'已写入但未收到回包');
    await until(()=>node(x).title==='已写入但未收到回包','commit without receipt');
    await a.key('Control+z');
    const rows=await a.drafts();
    assert(rows.some(row=>row.request && JSON.parse(row.text).maps[0].nodes[x].title==='甲'));
    await b.edit(y,'另一端追加');
    await until(()=>node(y).title==='另一端追加','later peer edit');
    a.p.once('dialog',d=>d.accept());
    await Promise.all([a.p.waitForEvent('load'),a.p.keyboard.press('F5')]);
    hold.release();
    await a.p.locator('#qisi-drafts-btn').click();
    await a.p.getByText(/回执待核对/).waitFor();
    assert.equal(await a.p.locator('[data-restore-draft]').count(),0);
    assert((await a.drafts()).some(row=>row.request));
    await a.p.keyboard.press('Escape');
    a.onReceipt=null;
    a.after=null;
    await a.p.locator('#qisi-drafts-btn').click();
    await a.p.locator('[data-restore-draft]').click();
    await until(async()=>await a.p.evaluate(()=>Zhijian.getDocument().maps.length===3),'recover last undo');
    await a.idle();
    const copy=await a.p.evaluate(()=>Zhijian.getDocument().maps.at(-1));
    assert.equal(copy.nodes[x].title,'甲');
    assert.equal(copy.nodes[y].title,'另一端追加');
    assert.equal(node(y).title,'另一端追加');
    assert.equal(node(x).title,'已写入但未收到回包');
  },
  async stale({open,x,node}) {
    const a=await open(), b=await open(), hold=gate();
    a.after=async()=>hold.wait;
    await a.edit(x,'已确认旧稿');
    await until(()=>node(x).title==='已确认旧稿','applied');
    await a.close();
    hold.release();
    await until(async()=>await b.title()==='已确认旧稿','peer sees applied');
    await b.edit(x,'实际最新版');
    await until(()=>node(x).title==='实际最新版','new edit');
    await b.idle();
    const reopened=await open();
    await until(()=>reopened.lookups>0 || b.lookups>0,'check prior receipt');
    await pause(350);
    assert.equal(await reopened.p.locator('#qisi-drafts-btn').isVisible(),false);
    assert.equal(await reopened.title(),'实际最新版');
    assert.equal(node(x).title,'实际最新版');
  },
  async duplicate({open,x,y,node,calls,receipts}) {
    const a=await open(), b=await open(), hold=gate();
    a.after=async()=>{a.after=null;await hold.wait;throw Error('ambiguous')};
    a.onReceipt=async opId=>({status:'unknown',opId});
    await a.edit(x,'第一稿');
    await until(()=>node(x).title==='第一稿','applied');
    await a.key('Control+z');
    await b.edit(x,'对端改同处');
    await until(()=>node(x).title==='对端改同处','peer on same node');
    hold.release();
    await a.p.locator('#qisi-disk-pill.is-conflict').waitFor();
    assert.deepEqual(calls.filter(c=>c.f===a).map(c=>c.q),[calls[0].q,calls[0].q]);
    assert.equal(receipts.size,2);
    assert.equal(node(x).title,'对端改同处');
    assert.equal(await a.title(),'甲');
    assert((await a.drafts()).some(row=>!row.request && JSON.parse(row.text).maps[0].nodes[x].title==='甲'));
    assert.equal(node(y).title,'乙');
  },
  async staleRead({open,x,y,node,calls}) {
    const a=await open(), b=await open(), hold=gate();
    let held=false;
    a.onRead=async()=>{a.onRead=null;held=true;await hold.wait;};
    await a.p.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await until(()=>held,'held old read');
    await b.edit(y,'新版到达');
    await until(()=>node(y).title==='新版到达','peer landed');
    await a.edit(x,'阅读时编辑');
    await pause(500);
    assert.equal(calls.filter(c=>c.f===a).length,0);
    hold.release();
    await until(()=>node(x).title==='阅读时编辑','latest adopted');
    assert.equal(node(y).title,'新版到达');
    assert.equal(await a.title(y),'新版到达');
    await a.p.evaluate(()=>window.signal({diskVersion:'v1'}));
    await pause(300);
    assert.equal(await a.title(),'阅读时编辑');
  },
  async missingStyles({open,calls}) {
    const a=await open();
    await a.p.locator('[data-action="new-map"]').first().evaluate(el=>el.click());
    const input=a.p.locator('#prompt-input');
    await input.fill('等候样式');
    await input.press('Enter');
    await a.p.locator('[data-new-map-style="retry"]').waitFor();
    assert.equal(await input.inputValue(),'等候样式');
    assert.equal(calls.length,0,'a documents-only host cannot confirm a default');
    await a.p.locator('[data-new-map-style="builtin"]').click();
    await until(()=>calls.length===1,'explicit built-in map saved');
    await a.idle();
    const map=await a.p.evaluate(()=>Zhijian.getDocument().maps.at(-1));
    assert.equal(map.title,'等候样式');
    assert.deepEqual(calls[0].q.putIds,[map.id]);
    assert.deepEqual(calls[0].q.deleteIds,[]);
  },
  async scope({open,x,node,one,two,calls}) {
    const a=await open();
    await a.key('1');
    await a.switch(two.id);
    await pause(850);
    assert.equal(calls.length,0,'window navigation has no commit');
    await a.switch(one.id);
    await a.p.evaluate(()=>{
      window.sampleStyle={layout:'right',appearance:{lineWidth:2.5,background:'#feeedd'}};
      window.defaultCalls=0;
      // Blank creation checks the shared catalog before handing the choice
      // to forNewMap. Keep the real handoff and model a confirmed style.
      const libraryId=Zhijian.getDocument().libraryId;
      const theme={id:'sample',name:'sample',kind:'theme',...window.sampleStyle};
      window.__qisiHostV2.styles={
        read:async()=>({libraryId,version:'s1',state:{
          ...QisiStyleDefaultsCore.empty(),items:[theme],defaultId:theme.id,defaultResolved:true
        }}),
        subscribe:()=>()=>{}
      };
      const original=window.QisiStyleDefaults.forNewMap;
      window.QisiStyleDefaults.forNewMap=async()=>{window.defaultCalls++;return original();};
      document.querySelector('[data-action="new-map"]').click();
    });
    await a.p.locator('#prompt-input').fill('使用默认');
    await a.p.locator('#prompt-input').press('Enter');
    await until(()=>calls.length===1,'blank map saved');
    await a.idle();
    const fresh=await a.p.evaluate(()=>{
      window.sampleStyle.appearance.lineWidth=5;
      return Zhijian.getDocument().maps.at(-1);
    });
    assert.equal(fresh.layout,'right');
    assert.equal(fresh.appearance.lineWidth,2.5);
    assert.deepEqual(calls[0].q.putIds,[fresh.id]);
    assert.deepEqual(calls[0].q.deleteIds,[]);
    assert.equal(node(x).title,'甲');
    const menu=async(label,id)=>{
      await a.p.evaluate(id=>{
        const button=document.createElement('button');button.dataset.mapMenu=id;
        document.body.append(button);button.click();button.remove();
      },id);
      await a.p.locator('#popup-menu').getByText(label).click();
    };
    await menu('创建副本',one.id);
    await until(()=>calls.length===2,'copy');
    await a.idle();
    assert.equal(await a.p.evaluate(()=>window.defaultCalls),1);
    assert.equal(await a.p.evaluate(()=>Zhijian.getDocument().maps.at(-1).layout),one.layout);
    await menu('删除导图',two.id);
    await a.p.locator('#modal').getByRole('button',{name:'删除导图'}).click();
    await until(()=>calls.some(c=>c.q.deleteIds.length),'explicit delete');
    assert.deepEqual(calls.at(-1).q.deleteIds,[two.id]);
    assert.equal(calls.at(-1).q.mode,'edit');
  },
  async rejected({open,x,node,calls}) {
    const a=await open();
    a.reject=true;
    await a.edit(x,'拒绝后仍保留');
    await a.p.locator('#qisi-disk-pill.is-error').waitFor();
    assert.equal(node(x).title,'甲');
    assert((await a.drafts()).some(row=>row.text.includes('拒绝后仍保留')));
    await a.p.locator('#qisi-disk-pill').click();
    await a.p.getByText('下载整库备份',{exact:true}).waitFor();
    a.reject=false;
    await a.p.getByText('重新核对并保存').click();
    await until(()=>node(x).title==='拒绝后仍保留','retry after explicit rejection');
    assert.deepEqual(calls[0].q,calls[1].q);
  },
  async input({open,x,y,node}) {
    const a=await open(), b=await open();
    await a.edit(x,'未上屏',false);
    const editor=a.p.locator('#inline-editor');
    await editor.dispatchEvent('compositionstart');
    await editor.fill('中文输入');
    const before=await a.p.evaluate(()=>Zhijian.getState());
    await b.edit(y,'对端内容');
    await until(()=>node(y).title==='对端内容','peer while composing');
    await pause(400);
    assert.equal(await editor.textContent(),'中文输入');
    assert(await editor.evaluate(e=>e===document.activeElement));
    assert.equal(await a.p.evaluate(()=>window.__qisiCloseReady()),false);
    assert.equal(node(x).title,'甲');
    const after=await a.p.evaluate(()=>Zhijian.getState());
    assert.deepEqual(after.view,before.view);
    assert.equal(after.selectedId,x);
    await editor.dispatchEvent('compositionend');
    await until(async()=>await a.title(y)==='对端内容','distinct update while typing');
    assert.equal(await editor.textContent(),'中文输入');
    assert(await editor.evaluate(e=>e===document.activeElement));
    assert.deepEqual(await a.p.evaluate(()=>Zhijian.getState().view),before.view);
    await editor.press('Enter');
    await until(()=>node(x).title==='中文输入','finish IME');
    await until(async()=>await b.title()==='中文输入','peer received IME');
    await a.key('Control+z');
    await until(()=>node(x).title==='甲','undo typed text');
    assert.equal(node(y).title,'对端内容');
    await a.key('Control+Shift+z');
    await until(()=>node(x).title==='中文输入','redo typed text');
    assert.equal(node(y).title,'对端内容');
  },
  async siblings({open,one,node,calls}) {
    const a=await open(), b=await open(), hold=gate();
    a.before=async()=>{a.before=null;await hold.wait;};
    const add=async(p,title)=>{
      await p.locator(selector(one.rootId)).click();
      await p.keyboard.press('Tab');
      await p.locator('#inline-editor').fill(title);
      await p.locator('#inline-editor').press('Enter');
    };
    const titles=()=>node(one.rootId).children.map(id=>node(id).title);
    await add(a.p,'本地新分支');
    await until(()=>calls.length===1,'first user waiting for write');
    await add(b.p,'另一端分支');
    await until(()=>titles().includes('另一端分支'),'peer insert');
    hold.release();
    await until(()=>titles().length===4,'merge concurrent inserts');
    assert.deepEqual(titles(),['甲','乙','另一端分支','本地新分支']);
    await a.key('Control+z');
    await until(()=>!titles().includes('本地新分支'),'undo rename');
    if(titles().length===4)await a.key('Control+z');
    await until(()=>titles().length===3,'undo add');
    assert.deepEqual(titles(),['甲','乙','另一端分支']);
    await a.key('Control+Shift+z');
    await until(()=>titles().length===4,'redo add');
    if(!titles().includes('本地新分支'))await a.key('Control+Shift+z');
    await until(()=>titles().includes('本地新分支'),'redo rename');
    assert.deepEqual(titles(),['甲','乙','另一端分支','本地新分支']);
  },
  async isolation({one,two,x,z,open,node,calls}) {
    const a=await open(), b=await open();
    await a.edit(x,'本地待核',false);
    await b.edit(x,'另一端已保存');
    await until(()=>node(x).title==='另一端已保存','same-node peer');
    await a.p.locator('#inline-editor').press('Enter');
    await a.p.locator('#qisi-disk-pill.is-conflict').waitFor();
    assert.equal(await a.title(),'本地待核');
    await a.switch(two.id);
    await a.edit(z,'不受冲突影响');
    await until(()=>node(z).title==='不受冲突影响','unaffected map can save');
    assert.equal(node(x).title,'另一端已保存');
    const last=calls.at(-1).q;
    assert.deepEqual(last.putIds,[two.id]);
    assert.deepEqual(last.deleteIds,[]);
    assert.equal(JSON.parse(last.libraryText).maps.find(m=>m.id===one.id).nodes[x].title,'另一端已保存');
    await a.p.locator('#qisi-disk-pill').click();
    const diff=a.p.locator('#qisi-drafts-dialog').first();
    await diff.getByText('本地待核',{exact:true}).waitFor();
    assert.match(await diff.innerText(),/另一端已保存/);
    await a.close();
    const reopened=await open();
    assert.equal(await reopened.title(),'另一端已保存');
    await reopened.p.locator('#qisi-drafts-btn').click();
    await reopened.p.locator('[data-restore-draft]').first().click();
    await until(()=>JSON.parse(calls.at(-1).q.libraryText).maps.length===3,'recover as copy');
    await reopened.idle();
    assert.equal(node(x).title,'另一端已保存');
    assert.equal((await reopened.p.evaluate(()=>Zhijian.getDocument().maps.at(-1))).nodes[x].title,'本地待核');
  },
  async history({open,x,y,node,calls}) {
    const a=await open(), b=await open();
    await a.edit(x,'早先修改');
    await until(async()=>await b.title()==='早先修改','sync');
    await a.edit(y,'稍后修改');
    await until(async()=>await b.title(y)==='稍后修改','sync again');
    await b.edit(x,'当前另一端成果');
    await until(async()=>await a.title()==='当前另一端成果','unsafe inverse detected');
    await a.key('Control+z');
    await until(()=>node(y).title==='乙','undo safe newer step');
    await a.idle();
    const n=calls.length;
    await a.key('Control+z');
    await pause(600);
    assert.equal(calls.length,n);
    assert.equal(node(x).title,'当前另一端成果');
    assert.equal(await a.title(),'当前另一端成果');
    assert.match(await a.p.locator('#toasts').innerText(),/另一端/);
    await a.p.locator('#qisi-drafts-btn').click();
    await a.p.getByText(/撤销.*目标版本/).waitFor();
    assert.match(await a.p.locator('.qisi-draft-comparison').innerText(),/当前另一端成果/);
  },
  async retry({open,x,y,node,calls,receipts}) {
    const a=await open(), hold=gate();
    a.before=async()=>{a.before=null;await hold.wait;throw Error('not delivered');};
    await a.edit(x,'第一笔');
    await until(()=>calls.length===1,'first request');
    await a.edit(x,'第二笔');
    await a.edit(y,'第三笔');
    await pause(550);
    hold.release();
    await until(()=>node(y).title==='第三笔','queued edits landed');
    await a.idle();
    assert.equal(node(x).title,'第二笔');
    assert.deepEqual(calls[0].q,calls[1].q);
    assert.notEqual(calls[1].q.opId,calls[2].q.opId);
    assert.equal(receipts.size,2);
    assert.equal(calls.length,3);
  },
  async quota({open,x,node}) {
    const a=await open({block:true});
    a.offline=true;
    await a.edit(x,'空间不足也能备份');
    await a.p.locator('#qisi-disk-pill.is-error').waitFor();
    assert.equal(await a.p.evaluate(()=>__qisiCloseReady()),false);
    await a.p.keyboard.press('F5');
    await pause(500);
    assert.equal(await a.title(),'空间不足也能备份');
    assert.equal(await a.p.evaluate(()=>__qisiCloseReady()),false);
    await a.p.locator('#qisi-disk-pill').click();
    const download=a.p.waitForEvent('download');
    await a.p.getByText('下载整库备份',{exact:true}).click();
    const stream=await (await download).createReadStream();
    let buf='';
    stream.setEncoding('utf8');
    for await(const chunk of stream)buf+=chunk;
    const lib=Core.validateLibrary(JSON.parse(buf));
    assert.equal(lib.maps.length,40);
    assert.equal(lib.maps[0].nodes[x].title,'空间不足也能备份');
    assert.equal(node(x).title,'甲');
    await a.p.keyboard.press('Escape');
    a.offline=false;
    await a.p.evaluate(()=>window.dispatchEvent(new Event('online')));
    await until(()=>node(x).title==='空间不足也能备份','reconnected');
    await a.idle();
    await until(()=>a.p.evaluate(()=>__qisiCloseReady()),'controllable close after ack');
  },
  async receipt({open,x,y,node,calls,receipts}) {
    const a=await open(), b=await open(), hold=gate();
    const base=node(x).title;
    a.after=async()=>{a.after=null;await hold.wait;throw Error('lost reply')};
    await a.edit(x,'不应复活');
    await until(()=>node(x).title==='不应复活','applied before loss');
    await a.key('Control+z');
    await until(async()=>await a.title()===base,'local undo');
    await b.edit(y,'对端新字');
    await until(()=>node(y).title==='对端新字','peer edit');
    hold.release();
    await until(()=>node(x).title===base,'undo after lost reply');
    await a.idle();
    assert.equal(node(y).title,'对端新字');
    assert(a.lookups>=1);
    assert.equal(receipts.size,3);
    assert.equal(new Set(calls.filter(c=>c.f===a).map(c=>c.q.opId)).size,2);
    await a.p.reload();
    await a.idle();
    assert.equal(await a.title(),base);
    assert.equal(await a.title(y),'对端新字');
    assert.equal((await a.drafts()).length,0);
  }
};
try{
  for(const name of process.argv.length>2?process.argv.slice(2):Object.keys(cases)){
    const data=await fixture(name==='quota'?40:2);
    try{await cases[name](data);assert.deepEqual(errors,[]);console.log('PASS',name);}
    catch(err){console.error('FAIL',name,errors.splice(0),data.calls.map(({q})=>[q.baseVersion,q.putIds.length,q.deleteIds.length,q.shared]),err.stack);process.exitCode=1;}
    finally{await data.close();}
  }
} finally {await browser.close();server.close();}
