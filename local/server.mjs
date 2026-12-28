import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { Library, editor, maxBytes, render } from './library.mjs';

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
export async function start({port=defaultPort, dataDir=defaultData()}={}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535 || (port && port < 1024))
    throw Error('invalid port');
  if (!path.isAbsolute(dataDir)) throw Error('an absolute data directory is required');
  const library = new Library(path.join(dataDir,'maps'));
  const html = await readFile(editor,'utf8');
  let authority, libraryId, ready = false;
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
      if (req.method === 'GET') {
        if (req.url === '/') {
          res.writeHead(302,{Location:'/qisi'});
          return res.end();
        }
        if (req.url === '/api/qisi/health') return send(200,{service:'qisi-local',ready,libraryId});
        if (req.url === '/qisi' || req.url === '/qisi/') {
          const page = render(html,await library.read());
          res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
          return res.end(page);
        }
        if (req.url === '/api/qisi/version' || req.url === '/api/qisi/library') {
          const {diskVersion,library:lib} = await library.read();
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
        const result = await library.save(data,base);
        return result ? send(200,result) : send(409,{error:'disk_version_conflict'});
      }
      return send(404,{error:'not_found'});
    } catch {
      return send(500,{error:'library_unavailable'});
    }
  });
  const close = () => new Promise(resolve => {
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
    ready = true;
  } catch (error) {
    await close();
    throw error;
  }
  return {origin:'http://'+authority,close};
}
