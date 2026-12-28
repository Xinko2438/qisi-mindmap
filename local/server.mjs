import http from 'node:http';
import {spawn} from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { Library, editor, maxBytes, render } from './library.mjs';
import * as baseModule from './library.mjs';
import { Updates } from './updates.mjs';

export const defaultPort = 47831;
export const defaultData = () => path.join(homedir(), 'Qisi');

async function body(req) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > maxBytes) throw Error('payload too large');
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
  const publish=version=>{
    for (const peer of listeners) peer.write('data: '+version+'\n\n');
  };
  const server = http.createServer(async (req,res) => {
    res.setHeader('Cache-Control','no-store');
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
        (site && !['none','same-origin'].includes(site) && req.url !== '/qisi')) {
      return send(403,{error:'local_only'});
    }
    if (!ready) return send(503,{error:'starting'});
    try {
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
      if (req.method === 'GET') {
        if(req.url==='/qisi/manifest.webmanifest')return send(200,{
          name:'栖思',short_name:'栖思',id:'/qisi',start_url:'/qisi',scope:'/qisi',display:'standalone',
          icons:[{src:'/qisi/icon.ico',sizes:'any',type:'image/x-icon'}]
        });
        if(req.url==='/qisi/icon.ico'){
          const icon=await readFile(new URL('../qisi.ico',import.meta.url)).catch(()=>readFile(new URL('../windows/qisi.ico',import.meta.url)));
          res.writeHead(200,{'Content-Type':'image/x-icon'});return res.end(icon);
        }
        if(req.url==='/qisi/sw.js'){
          res.writeHead(200,{'Content-Type':'text/javascript','Service-Worker-Allowed':'/qisi'});
          return res.end("self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));");
        }
        if (req.url === '/') {
          res.writeHead(302,{Location:'/qisi'});
          return res.end();
        }
        if (req.url === '/api/qisi/events') {
          res.writeHead(200,{'Content-Type':'text/event-stream','Connection':'keep-alive'});
          listeners.add(res);
          const ping=setInterval(()=>res.write(': keepalive\n\n'),20000);
          res.once('close',()=>{listeners.delete(res);clearInterval(ping);onClients(listeners.size);});
          onClients(listeners.size);
          res.write('retry: 1000\n\n');
          try {
            const data=await (updater?.active||base).store.read();
            res.write('data: '+data.diskVersion+'\n\n');
          } catch {res.end();}
          return;
        }
        if (req.url === '/api/qisi/owner' && proof && req.headers['x-qisi-challenge'])
          return send(200,{proof:proof(req.headers['x-qisi-challenge']),libraryId});
        if (req.url === '/api/qisi/health') return send(200,{service:'qisi-local',ready,libraryId,version:updater?.version||version});
        const pageURL=new URL(req.url,origin);
        if (pageURL.pathname === '/qisi' || pageURL.pathname === '/qisi/') {
          const page = updater ? await updater.page(pageURL.searchParams.get('trial')) : render(html,await library.read());
          res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
          return res.end(page);
        }
        if (req.url === '/api/qisi/version' || req.url === '/api/qisi/library') {
          const {diskVersion,library:lib} = await (updater?.active || base).store.read();
          return send(200,{diskVersion,mapCount:lib.maps.length,activeId:lib.activeId,
            ...(req.url.endsWith('/library') ? {library:lib} : {})});
        }
      }
      if (req.method === 'PUT' && req.url === '/api/qisi/library') {
        if (req.headers.origin !== origin) return send(403,{error:'invalid_origin'});
        const base = req.headers['x-qisi-base-version'];
        if (!base) return send(428,{error:'missing_version'});
        if (Number(req.headers['content-length']) > maxBytes) return send(413,{error:'too_large'});
        let data;
        try { data = await body(req); }
        catch { return send(400,{error:'invalid_payload'}); }
        const result = updater ? await updater.write(req.headers['x-qisi-client'],app=>app.store.save(data,base))
                               : await library.save(data,base);
        if (result) publish(result.diskVersion);
        return result ? send(200,result) : send(409,{error:'disk_version_conflict'});
      }
      return send(404,{error:'not_found'});
    } catch (error) {
      if (error.reason==='stale') return send(412,{error:'new_editor'});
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
    render(html,initial);
    await updater?.init();
    ready = true;
  } catch (error) {
    await close();
    throw error;
  }
  return {origin:'http://'+authority,libraryId,close};
}
