import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('./public/', import.meta.url)));
const PORT = Number(process.env.PORT || 3000);
const MIME = {'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.ico':'image/x-icon','.txt':'text/plain; charset=utf-8'};

function headers(res) {
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; script-src 'self'; font-src 'self' https://fonts.gstatic.com data:; connect-src 'self'; base-uri 'self'; form-action 'self' mailto: https://wa.me; frame-ancestors 'none'");
  if (process.env.NODE_ENV === 'production') res.setHeader('Strict-Transport-Security','max-age=31536000; includeSubDomains');
}
function json(res,status,data) {
  const body=JSON.stringify(data);
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Content-Length':Buffer.byteLength(body),'Cache-Control':'no-store'});
  res.end(body);
}
const server=http.createServer(async(req,res)=>{
  headers(res);
  const url=new URL(req.url || '/', 'http://'+(req.headers.host || 'localhost'));
  if(req.method!=='GET' && req.method!=='HEAD') return json(res,405,{error:'Method not allowed'});
  if(url.pathname==='/healthz') return json(res,200,{ok:true,app:'academy-of-champions',version:'1.0.0'});
  if(url.pathname==='/api/site-config') return json(res,200,{
    phone:process.env.ACADEMY_CONTACT_PHONE || '',
    email:process.env.ACADEMY_CONTACT_EMAIL || '',
    telegram:process.env.ACADEMY_CONTACT_TELEGRAM || '',
    address:process.env.ACADEMY_CONTACT_ADDRESS || '',
    mapUrl:process.env.ACADEMY_CONTACT_MAP_URL || ''
  });
  let pathname;
  try { pathname=decodeURIComponent(url.pathname); } catch { return json(res,400,{error:'Bad request'}); }
  if(pathname==='/') pathname='/index.html';
  const file=resolve(ROOT,'.'+pathname);
  if(file!==ROOT && !file.startsWith(ROOT+sep)) return json(res,403,{error:'Forbidden'});
  try {
    const info=await stat(file);
    if(!info.isFile()) throw new Error('Not a file');
    const body=await readFile(file);
    res.writeHead(200,{'Content-Type':MIME[extname(file).toLowerCase()] || 'application/octet-stream','Content-Length':body.length,'Cache-Control':extname(file)==='.html'?'no-cache':'public, max-age=3600'});
    res.end(req.method==='HEAD'?undefined:body);
  } catch {
    const body=await readFile(resolve(ROOT,'404.html')).catch(()=>Buffer.from('Not found'));
    res.writeHead(404,{'Content-Type':'text/html; charset=utf-8','Content-Length':body.length,'Cache-Control':'no-store'});
    res.end(req.method==='HEAD'?undefined:body);
  }
});
server.listen(PORT,'0.0.0.0',()=>console.log('Academy of Champions website listening on '+PORT));
export { server };
