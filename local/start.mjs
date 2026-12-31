// Both launchers use this entry point. The first process serves this local
// installation. The desktop owns a lease independently of the editor windows.
import {spawn} from 'node:child_process';
import {readFile,writeFile,mkdir,realpath,access} from 'node:fs/promises';
import {randomBytes,createHmac} from 'node:crypto';
import {homedir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {start,defaultPort,defaultData} from './server.mjs';

const desktop=process.argv.includes('--desktop');
const verify=process.env.QISI_VERIFY_HOME;
const profile=verify || path.join(process.env.LOCALAPPDATA || homedir(),'QisiDesktop');
const root=await realpath(fileURLToPath(new URL('../',import.meta.url)));
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const config=await readFile(path.join(profile,'settings.json'),'utf8').then(s=>JSON.parse(s.replace(/^\uFEFF/,'')),e=>{
  if(e.code==='ENOENT')return {};
  throw e;
});
const port=Number(process.env.QISI_PORT || config.port || defaultPort);
const dataDir=process.env.QISI_DATA_DIR || config.dataDir || (verify?path.join(verify,'data'):defaultData());
const origin='http://127.0.0.1:'+port;
const maps=path.join(dataDir,'maps');
const browserOnly=process.argv.includes('--browser');
const manual=!desktop && !process.argv.includes('--ensure');
const idle=verify?3500:45000;
let timer,app,active=0;
let held=desktop;
function clients(n,released=false){
  active=n;
  clearTimeout(timer);
  if (!manual && !held && !active) timer=setTimeout(()=>app?.close(),released?1500:idle);
}

// The Windows client keeps the pipe open while its tray icon exists. If a
// browser started the server first, hold a connection to that same instance.
// EOF also handles an unexpected desktop exit. Browser writes may finish.
async function holdDesktop() {
  const controller=new AbortController();
  const release=()=>{
    if (!held)return;
    held=false;
    if(app)clients(active,true);
    controller.abort();
  };
  process.stdin.once('end',release);
  process.stdin.once('error',release);
  process.stdin.resume();
  if (app) return;
  const stream=await fetch(origin+'/api/qisi/events',{
    headers:{'X-Qisi-Resident':'1'},signal:controller.signal,redirect:'error'
  });
  if(!stream.ok) throw Error('service unavailable');
  (async()=>{
    try{for await (const chunk of stream.body){ /* drain notifications */ }}
    catch{}
    if(held){process.stdin.destroy();process.exitCode=1;}
  })();
}
async function run(){
  if (!Number.isInteger(port)||port<1024||port>65535||!path.isAbsolute(dataDir))throw Error('invalid settings');
  // Never silently create a demo library if a configured disk went missing.
  if (config.existingOnly && !process.env.QISI_DATA_DIR) await access(path.join(maps,'_meta','library-meta.json'));
  // The console launcher can exit without taking an active desktop down.
  if (browserOnly) {
    await new Promise((resolve,reject)=>{
      const child=spawn(process.execPath,['local/start.mjs','--ensure'],{
        cwd:root,detached:true,windowsHide:true,stdio:['ignore','pipe','ignore']
      });
      const timer=setTimeout(()=>finish(false),25000);
      let complete=false;
      function finish(ok){
        if(complete)return;
        complete=true;clearTimeout(timer);child.stdout.destroy();child.unref();
        if(ok)resolve();else reject(Error('not ready'));
      }
      child.once('error',()=>finish(false));
      child.stdout.once('end',()=>finish(false));
      let raw='';
      child.stdout.on('data',chunk=>{
        raw+=chunk;
        if (raw.includes('\n')) {
          try{finish(JSON.parse(raw).port===port);}catch{finish(false);}
        }
      });
    });
    if(process.env.QISI_NO_OPEN!=='1'){
      const child=spawn('rundll32.exe',['url.dll,FileProtocolHandler',origin+'/'],{detached:true,stdio:'ignore',windowsHide:true});
      child.on('error',()=>console.error('请在浏览器打开 '+origin+'/'));child.unref();
    }
    return;
  }
  await mkdir(profile,{recursive:true});
  const file=path.join(profile,'service-'+port+'.key');
  const secret=randomBytes(32);
  const sign=(key,challenge)=>createHmac('sha256',key).update(JSON.stringify(['tray-v3',challenge,root,path.resolve(dataDir)])).digest('hex');
  let id;
  try {
    app=await start({port,dataDir,onClients:clients,proof:c=>sign(secret,c),
      updates:verify?{storage:path.join(profile,'updates')}:true});
    await writeFile(file,secret,{mode:0o600});
    id=app.libraryId;
    clients(0);
    for(const event of ['SIGINT','SIGTERM']) process.once(event,()=>{clearTimeout(timer);app.close();});
  } catch(e) {
    if (e.code!=='EADDRINUSE') throw e;
    // Concurrent launches may race initialization. Never attach to another
    // installation or data directory, even if it has an identical library ID.
    for(let i=0;i<20;i++){
      try{
        const challenge=randomBytes(24).toString('hex');
        const res=await fetch(origin+'/api/qisi/owner',{headers:{'X-Qisi-Challenge':challenge},
          redirect:'error',signal:AbortSignal.timeout(800)});
        const info=await res.json();
        if(res.ok && info.proof===sign(await readFile(file),challenge)){
          id=info.libraryId;break;
        }
      }catch{}
      await delay(200);
    }
    if(!id) throw e;
  }
  if(desktop) await holdDesktop();
  if(desktop || !manual) {
    console.log(JSON.stringify({port,libraryId:id,maps}));
    return;
  }
  console.log('栖思 '+origin+'/');
  if(!process.argv.includes('--no-open') && process.env.QISI_NO_OPEN!=='1'){
    const [cmd,...args]=process.platform==='win32'?['rundll32.exe','url.dll,FileProtocolHandler',origin+'/']:
      [process.platform==='darwin'?'open':'xdg-open',origin+'/'];
    const child=spawn(cmd,args,{detached:true,stdio:'ignore',windowsHide:true});
    child.on('error',()=>console.log('请在浏览器打开上方地址。'));child.unref();
  }
  if(app) console.log('请保留此窗口。关闭所有栖思窗口并确认保存后，可按 Ctrl+C 退出。');
}
run().catch(async e=>{
  clearTimeout(timer);
  if(desktop)process.stdin.destroy();
  if(app)await app.close();
  console.error(e.code==='EADDRINUSE'?'端口已占用，请检查是否有其他版本在运行。':'启动失败，请检查图库路径、保存状态和读写权限。');
  process.exitCode=1;
});
