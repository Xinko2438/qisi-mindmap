import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { start, defaultPort, defaultData } from './server.mjs';

const port = Number(process.env.QISI_PORT || defaultPort);
const dataDir = process.env.QISI_DATA_DIR || defaultData();

function open(url) {
  console.log('栖思  '+url);
  console.log('导图库  '+path.join(dataDir,'maps'));
  if (process.argv.includes('--no-open') || process.env.QISI_NO_OPEN === '1') return;
  const [program,...args] = process.platform === 'win32'
    ? ['rundll32.exe','url.dll,FileProtocolHandler',url]
    : [process.platform === 'darwin' ? 'open' : 'xdg-open',url];
  const child = spawn(program,args,{detached:true,stdio:'ignore',windowsHide:true});
  child.on('error',()=>console.log('请在浏览器打开上面的网址。'));
  child.unref();
}

async function runningHere() {
  const origin = 'http://127.0.0.1:'+port;
  try {
    const meta = JSON.parse(await readFile(path.join(dataDir,'maps','_meta','library-meta.json'),'utf8'));
    const response = await fetch(origin+'/api/qisi/health',{redirect:'error',signal:AbortSignal.timeout(3000)});
    const info = await response.json();
    return info.service === 'qisi-local' && info.ready && meta.libraryId && meta.libraryId === info.libraryId;
  } catch { return false; }
}

try {
  const server = await start({port,dataDir});
  console.log('保持此窗口开启。结束编辑并确认已保存后，可按 Ctrl+C 停止。');
  open(server.origin+'/qisi');
  for (const event of ['SIGINT','SIGTERM']) process.once(event,()=>server.close());
} catch (error) {
  if (error.code === 'EADDRINUSE' && await runningHere()) {
    open('http://127.0.0.1:'+port+'/qisi');
  } else {
    console.error(error.code === 'EADDRINUSE'
      ? '端口已被占用。请关闭冲突的程序或设置 QISI_PORT。'
      : '启动失败。请检查 Node.js 版本、数据目录权限和图库文件。详见 README。');
    process.exitCode = 1;
  }
}
