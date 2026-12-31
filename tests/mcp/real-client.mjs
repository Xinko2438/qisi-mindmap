import assert from 'node:assert/strict';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {setupMcp} from './fixture.mjs';
import {closeHeadlessBrowser} from './browser-close.mjs';

const required=name=>{
  const value=process.env[name];
  if(!value||!path.isAbsolute(value))throw Error(`${name} must be an absolute local test path`);
  return value;
};
const sdkRoot=required('MCP_SDK_PATH'),playwrightRoot=required('PLAYWRIGHT_PATH'),browserPath=required('BROWSER_PATH');
const {Client}=await import(pathToFileURL(path.join(sdkRoot,'dist/esm/client/index.js')).href);
const {StdioClientTransport}=await import(pathToFileURL(path.join(sdkRoot,'dist/esm/client/stdio.js')).href);
const {chromium}=await import(pathToFileURL(path.join(playwrightRoot,'index.mjs')).href);
const serverPath=path.resolve('local/mcp/stdio.mjs');
const decode=result=>{
  const text=result?.content?.find(item=>item.type==='text')?.text;
  assert.equal(typeof text,'string',JSON.stringify(result));return JSON.parse(text);
};

const t={after(fn){this.cleanup=fn;}};
let browserServer,browser,context,page,client,client2;
try{
  const fx=await setupMcp(t),otherFileBefore=(await fx.bytes()).get('map-b.qisi.json');
  browserServer=await chromium.launchServer({headless:true,executablePath:browserPath,args:[
    '--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run',
    '--host-resolver-rules=MAP * 0.0.0.0,EXCLUDE 127.0.0.1'
  ]});
  browser=await chromium.connect(browserServer.wsEndpoint());
  context=await browser.newContext({serviceWorkers:'block'});page=await context.newPage();
  page.on('response',async r=>{
    if(!r.url().includes('/api/qisi/mcp/ui/'))return;
    const action=r.url().split('/').pop();
    const body=await r.json().catch(()=>({}));
    if(body.ok===false)console.log('UI request declined',action,body.code);
    if(action==='window') {
      const {dirty,editing,busy}=r.request().postDataJSON();
      if(dirty||editing||busy)console.log('editor not ready',dirty,editing,busy);
    }
  });
  page.on('dialog',dialog=>dialog.accept());
  await page.goto(fx.origin+'/qisi',{waitUntil:'domcontentloaded'});
  await page.locator('#qisi-settings').waitFor({state:'visible',timeout:10000});
  await page.locator('#qisi-settings').click();
  await page.locator('#qisi-mcp-open').click();
  await page.locator('#qisi-mcp-dialog').waitFor({state:'visible'});
  await page.selectOption('#qisi-mcp-map','map-a');
  await page.selectOption('#qisi-mcp-branch','branch-a');
  await page.locator('[data-action="add"]').check();
  await page.locator('[data-action="rename"]').check();
  await page.locator('[data-action="organize"]').check();
  await page.locator('#qisi-mcp-grant').click();
  const grantNode=page.locator('[data-qisi-grant-id]');
  await grantNode.waitFor({state:'visible',timeout:10000});
  const grantId=(await grantNode.textContent()).trim();
  assert.ok(grantId.length>=32&&grantId.length<=64);

  const safeEnv={PATH:process.env.PATH||process.env.Path||'',SYSTEMROOT:process.env.SYSTEMROOT||'',
    TEMP:process.env.TEMP,TMP:process.env.TMP,TMPDIR:process.env.TMPDIR,QISI_MCP_ORIGIN:fx.origin,QISI_NO_OPEN:'1'};
  const connectClient=async name=>{
    const transport=new StdioClientTransport({command:process.execPath,args:[serverPath],cwd:process.cwd(),env:safeEnv});
    const instance=new Client({name,version:'1.0.0'},{capabilities:{}});await instance.connect(transport);return instance;
  };
  client=await connectClient('qisi-mcp-isolated-verification-a');
  client2=await connectClient('qisi-mcp-isolated-verification-b');
  const listed=await client.listTools();
  const names=listed.tools.map(tool=>tool.name).sort();
  assert.deepEqual(names,['qisi_apply_branch_changes','qisi_prepare_branch','qisi_review_operation']);
  assert.equal(names.some(name=>/grant|revoke|confirm|delete/i.test(name)),false);
  assert.deepEqual((await client2.listTools()).tools.map(tool=>tool.name).sort(),names);

  const [leftBase,rightBase]=await Promise.all([
    client.callTool({name:'qisi_prepare_branch',arguments:{grantId}}),
    client2.callTool({name:'qisi_prepare_branch',arguments:{grantId}})
  ]);
  const leftVersion=decode(leftBase),rightVersion=decode(rightBase);
  assert.equal(leftVersion.version,rightVersion.version);
  const simultaneous=await Promise.all([
    client.callTool({name:'qisi_apply_branch_changes',arguments:{grantId,operationId:'sdk-process-a',baseVersion:leftVersion.version,
      changes:[{type:'rename',nodeId:'task-a',title:'并发 A'}]}}),
    client2.callTool({name:'qisi_apply_branch_changes',arguments:{grantId,operationId:'sdk-process-b',baseVersion:rightVersion.version,
      changes:[{type:'rename',nodeId:'second-a',title:'并发 B'}]}})
  ]);
  const concurrentValues=simultaneous.map(result=>decode(result));
  assert.equal(concurrentValues.filter(value=>value.status==='applied').length,1);
  assert.equal(simultaneous.filter(result=>result.isError&&/version_conflict/.test(result.content?.[0]?.text||'')).length,1);

  const prepared=decode(await client.callTool({name:'qisi_prepare_branch',arguments:{grantId}}));
  assert.equal(prepared.mapId,'map-a');assert.equal(prepared.rootId,'branch-a');
  assert.equal(JSON.stringify(prepared).includes('OUTSIDE_ONLY_a'),false);
  const operation={grantId,operationId:'sdk-lost-reply',baseVersion:prepared.version,
    changes:[{type:'rename',nodeId:'task-a',title:'执行与复盘'}]};
  const first=decode(await client.callTool({name:'qisi_apply_branch_changes',arguments:operation}));
  assert.equal(first.status,'applied');
  // The harness drops the first success at the caller boundary, then retries it.
  const retry=decode(await client.callTool({name:'qisi_apply_branch_changes',arguments:operation}));
  assert.equal(retry.status,'duplicate');
  const review=decode(await client.callTool({name:'qisi_review_operation',arguments:{grantId,operationId:operation.operationId}}));
  assert.equal(review.status,'recorded');
  assert.equal(JSON.stringify(review).includes('OUTSIDE_ONLY_a'),false);

  const beforeMove=decode(await client.callTool({name:'qisi_prepare_branch',arguments:{grantId}}));
  const move={grantId,operationId:'sdk-reviewed-move',baseVersion:beforeMove.version,
    changes:[{type:'move',nodeId:'task-a',parentId:'second-a'}]};
  const proposal=decode(await client.callTool({name:'qisi_apply_branch_changes',arguments:move}));
  assert.equal(proposal.status,'pending_human_review');
  assert.equal(Object.hasOwn(proposal,'approvalToken'),false);assert.equal(Object.hasOwn(proposal,'diff'),false);
  const reviewButton=page.locator('#qisi-mcp-pending [data-qisi-review-preview]');
  await reviewButton.waitFor({state:'visible',timeout:10000});
  assert.equal(await reviewButton.getAttribute('data-qisi-review-preview'),proposal.reviewId);
  const approveButton=page.locator('#qisi-mcp-pending [data-qisi-review-approve]');
  let hasHumanPreview=false;
  for(let attempt=0;attempt<4&&!hasHumanPreview;attempt++){
    await reviewButton.click();
    try{await approveButton.waitFor({state:'visible',timeout:2000});hasHumanPreview=true;}catch{}
  }
  assert.equal(hasHumanPreview,true,'the local review dialog did not display a confirm action');
  const impact=await page.locator('#qisi-mcp-pending .qisi-mcp-diff').textContent();
  assert.ok(impact.includes('确认前请检查移动影响'));
  assert.ok(impact.includes('执行与复盘'));
  assert.ok(impact.includes('项目计划'));
  await approveButton.click();
  await page.waitForFunction(()=>document.querySelector('#qisi-mcp-message')?.textContent.includes('已按你的确认执行'),null,{timeout:10000});
  const afterMove=decode(await client2.callTool({name:'qisi_prepare_branch',arguments:{grantId}}));
  const movedParent=afterMove.branch.children.find(node=>node.id==='second-a');
  assert.deepEqual(movedParent.children.map(node=>node.id),['task-a']);
  assert.equal(decode(await client.callTool({name:'qisi_review_operation',arguments:{grantId,operationId:move.operationId}})).status,'recorded');
  await page.waitForFunction(()=>document.querySelector('#qisi-mcp-pending')?.textContent.includes('没有等待确认'),null,{timeout:10000});
  assert.deepEqual((await fx.bytes()).get('map-b.qisi.json'),otherFileBefore);

  const revoke=page.locator('#qisi-mcp-active .qisi-mcp-row button').filter({hasText:'撤回授权'}).first();
  await revoke.click();
  await page.waitForFunction(()=>document.querySelector('#qisi-mcp-message')?.textContent.includes('已撤回'),null,{timeout:10000}).catch(()=>{});
  const denied=await client.callTool({name:'qisi_prepare_branch',arguments:{grantId}});
  assert.equal(denied.isError,true);
  const deniedText=denied.content?.find(item=>item.type==='text')?.text||'';
  assert.match(deniedText,/grant_revoked/);
  assert.equal(deniedText.includes('OUTSIDE_ONLY_a'),false);
  const saved=JSON.stringify((await fx.get()).library);
  assert.equal(saved.includes('OUTSIDE_ONLY_a'),true); // present only in the local library, not MCP results
  assert.equal(saved.includes('执行与复盘'),true);
  const otherProcessDenied=await client2.callTool({name:'qisi_prepare_branch',arguments:{grantId}});
  assert.equal(otherProcessDenied.isError,true);
  console.log(JSON.stringify({client:'official MCP SDK 1.30.0',browser:'headless Edge',tools:names,grant:'created in Qisi UI',
    simultaneousClients:2,concurrencyWinnerCount:1,firstCall:first.status,retry:retry.status,
    crossParentReview:'confirmed in Qisi UI',revokedInBothProcesses:true,otherMapUnchanged:true}));
}finally{
  await client?.close().catch(()=>{});
  await client2?.close().catch(()=>{});
  await context?.close().catch(()=>{});
  await closeHeadlessBrowser(browserServer,browser);
  await t.cleanup?.();
}
await new Promise(resolve=>process.stdout.write('',resolve));
process.exit(0);
