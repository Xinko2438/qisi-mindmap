import {spawnSync} from 'node:child_process';

const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));

// Playwright's Edge close handshake can wait on the detached utility process
// in headless Windows runs. Only terminate the msedge child launched by this
// test process, and only after the normal close request has timed out.
export async function closeHeadlessBrowser(browserServer,browser){
  if(browser)await Promise.race([browser.close().catch(()=>{}),delay(1000)]);
  if(!browserServer)return;
  const child=browserServer.process(),closing=browserServer.close();
  if(await Promise.race([closing.then(()=>true,()=>false),delay(2500).then(()=>false)]))return;
  if(process.platform==='win32'&&child?.pid){
    const killed=spawnSync('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,timeout:5000});
    if(killed.status===0)return;
    if(killed.status!==0)child.kill('SIGKILL');
  }else child?.kill('SIGKILL');
  await Promise.race([closing.then(()=>true,()=>false),new Promise(resolve=>child?.once('exit',()=>resolve(true))),delay(2500)]);
}
