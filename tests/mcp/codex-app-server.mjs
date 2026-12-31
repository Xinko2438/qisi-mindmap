import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {setupMcp} from './fixture.mjs';
import {closeHeadlessBrowser} from './browser-close.mjs';

const required=name=>{
  const value=process.env[name];
  if(!value||!path.isAbsolute(value))throw Error(`${name} must be an absolute isolated test path`);
  return value;
};
const verifyHome=path.resolve(required('QISI_VERIFY_HOME')),homeRoot=path.resolve(required('CODEX_HOME')),codexCli=required('CODEX_CLI_JS');
if(!homeRoot.toLowerCase().startsWith((verifyHome+path.sep).toLowerCase()))throw Error('CODEX_HOME must stay inside QISI_VERIFY_HOME');
const playwrightRoot=required('PLAYWRIGHT_PATH'),browserPath=required('BROWSER_PATH');
const {chromium}=await import(pathToFileURL(path.join(playwrightRoot,'index.mjs')).href);
const projectRoot=path.resolve('.'),qisiMcp=path.join(projectRoot,'local/mcp/stdio.mjs');
const t={after(fn){this.cleanup=fn;}};
let browserServer,browser,context,page,server;

function appServerProcess(env){
  const child=spawn(process.execPath,[codexCli,'app-server','--stdio'],{cwd:projectRoot,env,
    stdio:['pipe','pipe','pipe'],windowsHide:true});
  let buffer='',nextId=1,stderrTail='';
  const pending=new Map();
  child.stderr.setEncoding('utf8');child.stderr.on('data',text=>{stderrTail=(stderrTail+text).slice(-2000);});
  child.stdout.setEncoding('utf8');child.stdout.on('data',text=>{
    buffer+=text;
    while(true){
      const end=buffer.indexOf('\n');if(end<0)break;
      const line=buffer.slice(0,end).trim();buffer=buffer.slice(end+1);if(!line)continue;
      let message;try{message=JSON.parse(line);}catch{
        for(const item of pending.values())item.reject(Error('Codex app-server emitted invalid protocol data'));
        pending.clear();continue;
      }
      if(!Object.hasOwn(message,'id'))continue;
      const item=pending.get(String(message.id));if(!item)continue;pending.delete(String(message.id));
      clearTimeout(item.timer);
      if(message.error)item.reject(Error(message.error.message||'Codex app-server request failed'));
      else item.resolve(message.result);
    }
  });
  child.once('exit',(code,signal)=>{
    for(const item of pending.values()){clearTimeout(item.timer);item.reject(Error(`Codex app-server exited (${code??signal??'unknown'})`));}
    pending.clear();
  });
  const notify=(method,params)=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',method,...(params?{params}:{})})+'\n');
  const request=(method,params={})=>new Promise((resolve,reject)=>{
    const id=String(nextId++),timer=setTimeout(()=>{pending.delete(id);reject(Error(`Codex app-server timeout: ${method}`));},30000);
    pending.set(id,{resolve,reject,timer});
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');
  });
  return {child,request,notify,stderrTail:()=>stderrTail,close:async()=>{
    child.stdin.end();
    await Promise.race([new Promise(resolve=>child.once('exit',resolve)),new Promise(resolve=>setTimeout(resolve,3000))]);
    if(child.exitCode===null)child.kill();
  }};
}

function toolText(result){
  const text=result?.content?.find(item=>item.type==='text')?.text;
  assert.equal(typeof text,'string',JSON.stringify(result));return JSON.parse(text);
}

try{
  const fx=await setupMcp(t),otherMapBefore=(await fx.bytes()).get('map-b.qisi.json');
  browserServer=await chromium.launchServer({headless:true,executablePath:browserPath,args:[
    '--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run',
    '--host-resolver-rules=MAP * 0.0.0.0,EXCLUDE 127.0.0.1'
  ]});
  browser=await chromium.connect(browserServer.wsEndpoint());
  context=await browser.newContext({serviceWorkers:'block'});page=await context.newPage();
  page.on('dialog',dialog=>dialog.accept());
  await page.goto(fx.origin+'/qisi',{waitUntil:'domcontentloaded'});
  await page.locator('#qisi-settings').waitFor({state:'visible',timeout:10000});
  await page.locator('#qisi-settings').click();await page.locator('#qisi-mcp-open').click();
  await page.locator('#qisi-mcp-dialog').waitFor({state:'visible'});
  await page.selectOption('#qisi-mcp-map','map-a');await page.selectOption('#qisi-mcp-branch','branch-a');
  await page.locator('[data-action="add"]').check();await page.locator('[data-action="rename"]').check();
  await page.locator('#qisi-mcp-grant').click();
  const grantNode=page.locator('[data-qisi-grant-id]');await grantNode.waitFor({state:'visible',timeout:10000});
  const grantId=(await grantNode.textContent()).trim();

  const homeBase=homeRoot;
  await mkdir(homeBase,{recursive:true});
  const codexHome=path.join(homeBase,'run-'+randomUUID());await mkdir(codexHome,{recursive:true});
  const isolatedTemp=path.join(homeBase,'tmp-'+randomUUID());await mkdir(isolatedTemp,{recursive:true});
  for(const dir of ['AppData/Roaming','AppData/Local'])await mkdir(path.join(codexHome,dir),{recursive:true});
  await writeFile(path.join(codexHome,'config.toml'),'[analytics]\nenabled = false\n','utf8');
  const env={PATH:process.env.PATH||process.env.Path||'',SYSTEMROOT:process.env.SYSTEMROOT||'',WINDIR:process.env.WINDIR||'',
    CODEX_HOME:codexHome,HOME:codexHome,USERPROFILE:codexHome,APPDATA:path.join(codexHome,'AppData/Roaming'),
    LOCALAPPDATA:path.join(codexHome,'AppData/Local'),TEMP:isolatedTemp,TMP:isolatedTemp,TMPDIR:isolatedTemp,
    QISI_MCP_ORIGIN:fx.origin,QISI_NO_OPEN:'1'};
  // The isolated Codex CLI writes only this temporary home; no user/client profile is touched.
  const add=spawnSync(process.execPath,[codexCli,'mcp','add','qisi','--env',`QISI_MCP_ORIGIN=${fx.origin}`,'--',process.execPath,qisiMcp],
    {cwd:projectRoot,env,encoding:'utf8',windowsHide:true,timeout:15000});
  assert.equal(add.status,0,`isolated Codex MCP registration failed (${add.status})`);
  const config=await readFile(path.join(codexHome,'config.toml'),'utf8');
  assert.match(config,/\[mcp_servers\.qisi\]/);
  assert.match(config,/stdio\.mjs/);

  server=appServerProcess(env);
  const init=await server.request('initialize',{clientInfo:{name:'qisi-phase4-verification',version:'1.0.0'},
    capabilities:{experimentalApi:true}});
  assert.equal(path.resolve(init.codexHome),codexHome);
  server.notify('initialized');
  const started=await server.request('thread/start',{cwd:projectRoot,ephemeral:true,model:'gpt-6-luna',reasoningEffort:'max',
    approvalPolicy:'never',sandbox:'read-only'});
  const threadId=started.thread.id;
  // This thread remains ephemeral. We do not issue turn/start or invoke a model.
  const catalog=await server.request('mcpServerStatus/list',{serverName:'qisi',threadId,detail:'full'});
  const registration=catalog.data.find(row=>row.name==='qisi');
  assert.ok(registration,JSON.stringify(catalog.data.map(row=>row.name)));
  assert.deepEqual(Object.keys(registration.tools).sort(),['qisi_apply_branch_changes','qisi_prepare_branch','qisi_review_operation']);

  const prepare=await server.request('mcpServer/tool/call',{server:'qisi',threadId,tool:'qisi_prepare_branch',arguments:{grantId}});
  const prepared=toolText(prepare);
  assert.equal(prepared.mapId,'map-a');assert.equal(prepared.rootId,'branch-a');
  assert.equal(JSON.stringify(prepared).includes('OUTSIDE_ONLY_a'),false);
  const operation={grantId,operationId:'codex-app-server-retry',baseVersion:prepared.version,
    changes:[{type:'rename',nodeId:'task-a',title:'Codex app-server 验证'}]};
  const applied=toolText(await server.request('mcpServer/tool/call',{server:'qisi',threadId,tool:'qisi_apply_branch_changes',arguments:operation}));
  assert.equal(applied.status,'applied');
  const retried=toolText(await server.request('mcpServer/tool/call',{server:'qisi',threadId,tool:'qisi_apply_branch_changes',arguments:operation}));
  assert.equal(retried.status,'duplicate');
  const reviewed=toolText(await server.request('mcpServer/tool/call',{server:'qisi',threadId,tool:'qisi_review_operation',
    arguments:{grantId,operationId:operation.operationId}}));
  assert.equal(reviewed.status,'recorded');
  assert.deepEqual((await fx.bytes()).get('map-b.qisi.json'),otherMapBefore);

  const revoke=page.locator('#qisi-mcp-active .qisi-mcp-row button').filter({hasText:'撤回授权'}).first();await revoke.click();
  const denied=await server.request('mcpServer/tool/call',{server:'qisi',threadId,tool:'qisi_prepare_branch',arguments:{grantId}});
  assert.equal(denied.isError,true);
  assert.match(denied.content?.find(item=>item.type==='text')?.text||'',/grant_revoked/);
  assert.equal(JSON.stringify(denied).includes('OUTSIDE_ONLY_a'),false);
  console.log(JSON.stringify({client:'Codex app-server',mcpRegistration:registration.name,
    tools:Object.keys(registration.tools).sort(),modelCalls:0,firstCall:applied.status,retry:retried.status,revoked:denied.isError,
    configHome:'isolated temporary CODEX_HOME',otherMapUnchanged:true}));
}finally{
  await context?.close().catch(()=>{});
  await closeHeadlessBrowser(browserServer,browser);
  await server?.close().catch(()=>{});
  await t.cleanup?.();
}
await new Promise(resolve=>process.stdout.write('',resolve));
process.exit(0);
