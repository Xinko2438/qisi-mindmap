import http from 'node:http';
import {spawn} from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { Library, editor, maxBytes, render } from './library.mjs';
import * as baseModule from './library.mjs';
import { Updates } from './updates.mjs';
import { McpControl, mcpErrorCode } from './mcp/control.mjs';

export const defaultPort = 47831;
export const defaultData = () => path.join(homedir(), 'Qisi');

async function body(req,limit) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > limit) throw Error('payload too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

// Keep this server local: no static file handler, arbitrary paths or CORS.
export async function start({port=defaultPort, dataDir=defaultData(), updates=port!==0, onClients=()=>{}, proof}={}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535 || (port && port < 1024))
    throw Error('invalid port');
  if (!path.isAbsolute(dataDir)) throw Error('an absolute data directory is required');
  const library = new Library(path.join(dataDir,'maps'));
  const html = await readFile(editor,'utf8');
  const version=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8')).version;
  const base={mod:baseModule,store:library,html,version};
  const updater=updates ? new Updates({
    ...(typeof updates==='object'?updates:{}),base,
    load:(mod,html,version)=>({mod,html,version,store:new mod.Library(path.join(dataDir,'maps'))})
  }) : null;
  let authority, libraryId, ready = false;
  const listeners=new Set();
  const mcpWindows=new Map();
  const publish=(kind,result)=>{
    const event=kind==='documents'?'data: '+result.diskVersion:'event: '+kind+'\ndata: '+result.version;
    for (const peer of listeners) peer.write(event+'\n\n');
  };
  const mcp=new McpControl({store:library,publish,windows:mcpWindows});
  let mcpUntil=0;
  const announce=until=>{
    mcpUntil=until;
    for(const peer of listeners)peer.write('event: mcp\ndata: '+until+'\n\n');
  };
  const server = http.createServer(async (req,res) => {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Qisi-Protocol','2');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    const send = (status,value) => {
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});
      res.end(JSON.stringify(value));
    };
    const origin = 'http://' + authority;
    const site = req.headers['sec-fetch-site'];
    if (req.headers.host !== authority || (req.headers.origin && req.headers.origin !== origin) ||
        (site && !['none','same-origin'].includes(site) && req.url !== '/qisi' && req.url !== '/')) {
      return send(403,{error:'local_only'});
    }
    if (!ready) return send(503,{error:'starting'});
    try {
      if(req.url.startsWith('/api/qisi/mcp/')){
        const remote=req.socket.remoteAddress;
        if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(remote))return send(403,{ok:false,code:'service_unavailable'});
        if(req.method!=='POST'||req.headers['x-qisi-mcp-protocol']!=='1')return send(404,{ok:false,code:'service_unavailable'});
        const ui=req.url.startsWith('/api/qisi/mcp/ui/');
        if(ui&&req.headers.origin!==origin)return send(403,{ok:false,code:'service_unavailable'});
        if(!ui&&req.headers.origin&&req.headers.origin!==origin)return send(403,{ok:false,code:'service_unavailable'});
        let payload;
        try{payload=await body(req,2*1024*1024);}catch{return send(200,{ok:false,code:'invalid_request'});}
        try{
          const action=ui?req.url.slice('/api/qisi/mcp/ui/'.length):'';
          const value=ui?await mcp.uiCall(action,payload):
            req.url==='/api/qisi/mcp/tool'?await mcp.toolCall(payload):null;
          if(value===null)return send(404,{ok:false,code:'service_unavailable'});
          if(action==='grant')announce(Math.max(mcpUntil,value.expiresAt));
          if(action==='revoke')announce(await library.mcpDeadline(libraryId));
          if(action==='state'&&mcpUntil<Date.now()+4000)announce(Date.now()+9000);
          return send(200,{ok:true,value});
        }catch(error){return send(200,{ok:false,code:mcpErrorCode(error)});}
      }
      if(req.method==='POST' && req.url==='/api/qisi/open-maps-folder' && process.platform==='win32'){
        if(req.headers.origin!==origin || req.headers['x-qisi-folder']!=='open')return send(403,{error:'invalid_origin'});
        const child=spawn('explorer.exe',[path.join(dataDir,'maps')],{windowsHide:true,detached:true,stdio:'ignore'});
        child.on('error',()=>{});child.unref();
        return send(200,{ok:true});
      }
      if (updater && req.method==='POST' && req.url.startsWith('/api/qisi/update/')) {
        if (req.headers.origin!==origin) return send(403,{error:'invalid_origin'});
        const [code,result]=await updater.request(req.headers,req.url.slice('/api/qisi/update/'.length));
        return send(code,result);
      }
      const active=updater?.active||base;
      const protocol=req.headers['x-qisi-protocol'];
      const stale=protocol!=='2' || req.headers['x-qisi-client']!==active.version ||
        req.headers['x-qisi-library']!==libraryId;
      const reject=(code,status=422)=>send(status,{status:'rejected',code,message:code});
      const side=req.url==='/api/qisi/styles'?'styles':req.url==='/api/qisi/sections'?'sections':null;
      if (req.method==='GET' && (side || req.url.startsWith('/api/qisi/receipt/'))) {
        if (stale) return reject('new_editor',412);
        if (side) return send(200,await active.store[side](libraryId));
        const opId=req.url.slice('/api/qisi/receipt/'.length);
        if (!/^[a-zA-Z0-9_-]{1,100}$/.test(opId)) return reject('invalid_operation');
        return send(200,{libraryId,...await active.store.receipt(libraryId,opId)});
      }
      if (req.method==='PUT' && (req.url==='/api/qisi/library'||side)) {
        if (req.headers.origin!==origin) return send(403,{error:'invalid_origin'});
        const expected=req.headers['x-qisi-base-version'];
        if (!expected) return reject('missing_version',428);
        if (stale) return reject('new_editor',412);
        const kind=side||'documents';
        // libraryText is JSON inside JSON, so allow escaping overhead here.
        // project() enforces the real 24 MiB limit on both input and output.
        const limit=side?2*1024*1024:2*maxBytes+65536;
        if (Number(req.headers['content-length'])>limit) return reject('too_large',413);
        let data;
        try { data=await body(req,limit); }
        catch { return reject('invalid_payload'); }
        if (data?.baseVersion!==expected || data.libraryId!==libraryId) return reject('wrong_base');
        const write=app=>app.store.commit(kind,data);
        const result=updater ? await updater.write(req.headers['x-qisi-client'],write) : await write(base);
        if (result.status==='applied') publish(kind,result);
        return send(result.status==='conflict'?409:200,{libraryId,...result});
      }
      if (req.method === 'GET') {
        if(req.url==='/qisi/manifest.webmanifest')return send(200,{
          name:'栖思',short_name:'栖思',id:'/qisi',start_url:'/',scope:'/',display:'standalone',
          icons:[{src:'/qisi/icon.ico',sizes:'any',type:'image/x-icon'}]
        });
        if(req.url==='/qisi/icon.ico'){
          const icon=await readFile(new URL('../qisi.ico',import.meta.url)).catch(()=>readFile(new URL('../windows/qisi.ico',import.meta.url)));
          res.writeHead(200,{'Content-Type':'image/x-icon'});return res.end(icon);
        }
        if(req.url==='/qisi/sw.js'){
          res.writeHead(200,{'Content-Type':'text/javascript','Service-Worker-Allowed':'/'});
          return res.end("self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));");
        }
        if (req.url === '/api/qisi/events') {
          res.writeHead(200,{'Content-Type':'text/event-stream','Connection':'keep-alive'});
          listeners.add(res);
          const ping=setInterval(()=>res.write(': keepalive\n\n'),20000);
          res.once('close',()=>{listeners.delete(res);clearInterval(ping);onClients(listeners.size,req.headers['x-qisi-resident']==='1');});
          onClients(listeners.size);
          res.write('retry: 1000\n\n');
          if(mcpUntil>Date.now())res.write('event: mcp\ndata: '+mcpUntil+'\n\n');
          try {
            const data=await (updater?.active||base).store.version();
            res.write('data: '+data.diskVersion+'\n\n');
          } catch {res.end();return;}
          // Failure of a sidecar must not close any other subscription.
          for (const kind of ['styles','sections']) {
            active.store[kind](libraryId).then(data=>{
              if (!res.destroyed && !res.writableEnded) res.write('event: '+kind+'\ndata: '+data.version+'\n\n');
            }).catch(()=>{ /* Each reader retries its own unavailable state. */ });
          }
          return;
        }
        if (req.url === '/api/qisi/owner' && proof && req.headers['x-qisi-challenge'])
          return send(200,{proof:proof(req.headers['x-qisi-challenge']),libraryId});
        if (req.url === '/api/qisi/health') return send(200,{service:'qisi-local',ready,libraryId,version:updater?.version||version});
        const pageURL=new URL(req.url,origin);
        if (pageURL.pathname === '/' || pageURL.pathname === '/qisi' || pageURL.pathname === '/qisi/') {
          const page = updater ? await updater.page(pageURL.searchParams.get('trial')) : render(html,await library.read());
          res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
          return res.end(page);
        }
        if (req.url === '/api/qisi/version') {
          const current=await (updater?.active || base).store.version();
          if (current.libraryId!==libraryId || (protocol && stale)) return reject('new_editor',412);
          return send(200,{libraryId,diskVersion:current.diskVersion,mapCount:current.mapCount,activeId:current.activeId});
        }
        if (req.url === '/api/qisi/library') {
          const {diskVersion,library:lib} = await (updater?.active || base).store.read();
          if (lib.libraryId!==libraryId || (protocol && stale)) return reject('new_editor',412);
          return send(200,{libraryId,diskVersion,mapCount:lib.maps.length,activeId:lib.activeId,library:lib});
        }
      }
      return send(404,{error:'not_found'});
    } catch (error) {
      if (error.code==='QISI_DOCUMENT_BUSY')
        return send(503,{error:'document_busy',message:'文档正在写入，暂时无法确认最新状态，请稍后重试。'});
      if (error.reason==='stale' || error.rejection)
        return send(error.reason==='stale'?412:422,{status:'rejected',code:error.rejection||'new_editor',message:error.rejection==='unknown_field_change'?'此次修改会丢失或改写未知字段，未覆盖原图。请保留草稿并下载备份。':'写入未接受，请保留草稿并核对版本。'});
      return send(500,{error:'library_unavailable'});
    }
  });
  const close = () => new Promise(resolve => {
    for(const peer of listeners) peer.end();
    server.close(resolve);
    server.closeIdleConnections?.();
  });
  await new Promise((resolve,reject) => {
    server.once('error',reject);
    server.listen(port,'127.0.0.1',resolve);
  });
  authority = '127.0.0.1:' + server.address().port;
  try {
    const initial = await library.init();
    libraryId = initial.library.libraryId;
    mcp.libraryId=libraryId;
    mcpUntil=await library.mcpDeadline(libraryId).catch(()=>0);
    render(html,initial);
    await updater?.init();
    ready = true;
  } catch (error) {
    await close();
    throw error;
  }
  return {origin:'http://'+authority,libraryId,close};
}
