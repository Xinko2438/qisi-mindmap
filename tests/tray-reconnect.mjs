// Windows package regression: quiet startup does not create WebView, and a
// lost service can recover an edit in an already open browser without reload.
import {strict as assert} from 'node:assert';
import {spawn,execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {mkdtemp,stat} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import {setTimeout as pause} from 'node:timers/promises';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH||'playwright');
const dir=path.resolve(process.argv[2]);
const home=await mkdtemp(path.join(os.tmpdir(),'qisi-tray-'));
const port=await new Promise(ok=>{
  const srv=net.createServer();
  srv.listen(0,'127.0.0.1',()=>{ const p=srv.address().port;srv.close(()=>ok(p)); });
});
const env={...process.env,QISI_VERIFY_HOME:home,QISI_NO_OPEN:'1',
  QISI_DATA_DIR:path.join(home,'test'), QISI_PORT:String(port)};
const options={env,cwd:dir,windowsHide:true,stdio:'ignore'};
const origin='http://127.0.0.1:'+port;
const launch=()=>spawn(path.join(dir,'栖思.exe'),['--background'],options);
const app=launch();
let browser;
const health=()=>fetch(origin+'/api/qisi/health',{signal:AbortSignal.timeout(1200)})
  .then(r=>r.json()).then(h=>h.ready && h.service==='qisi-local',()=>false);
async function until(check,ms=30000){
  const end=Date.now()+ms;
  do { if(await check())return; await pause(160); }while(Date.now()<end);
  throw Error('condition not met');
}
try{
  await until(health,60000);
  const duplicate=launch();
  await until(()=>duplicate.exitCode!==null);
  assert.equal(duplicate.exitCode,0);
  await pause(5300);
  assert(await health());assert.equal(app.exitCode,null);
  await assert.rejects(stat(path.join(home,'WebView2')),{code:'ENOENT'});
  const r=await fetch(origin+'/',{redirect:'manual'});assert.equal(r.status,200);
  assert((await r.text()).includes('window.QisiApp'));
  console.log('PASS quiet single instance, no editor window, no redirect, service survives idle');
  browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH||undefined});
  const page=await browser.newPage({viewport:{width:1360,height:840}});
  await page.goto(origin+'/');
  const title='written while offline';
  await page.locator('.map-node[data-id="organize-1"]').dblclick();
  await page.locator('#inline-editor').fill(title);
  await page.evaluate(()=>window.beforeRestart=true);
  // Only interrupt the bundled runtime owned by this isolated test child.
  assert(Number.isInteger(app.pid)&&app.pid>0);
  const ps=[
    "$ErrorActionPreference='Stop'",
    "$expected=Join-Path (Get-Location) 'runtime/node.exe'",
    "$workers=@(Get-CimInstance Win32_Process -Filter 'ParentProcessId="+app.pid+"' | Where-Object { $_.ExecutablePath -eq $expected -and $_.CommandLine -like '*local/start.mjs --desktop*' })",
    "if ($workers.Count -ne 1) { throw 'Unexpected child' }",
    "Stop-Process -Id $workers[0].ProcessId"
  ].join(';');
  execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',ps],{...options,stdio:'pipe',timeout:20000});
  await page.locator('#inline-editor').press('Enter');
  await until(health,60000);
  const read=async()=> (await(await fetch(origin+'/api/qisi/library')).json()).library.maps[0].nodes['organize-1'].title;
  await until(async()=>await read()===title);
  assert.equal(await page.evaluate(()=>window.beforeRestart),true);
  await page.locator('#qisi-disk-pill').filter({hasText:'硬盘直存'}).waitFor({state:'attached'});
  await page.reload();
  await page.locator('.map-node[data-id="organize-1"]').filter({hasText:title}).waitFor();
  console.log('PASS client recovers its own service, browser saves pending edit and reopens');
}finally{
  await browser?.close();
  if(app.exitCode===null)app.kill();
  await until(async()=>!(await health()),15000);
}