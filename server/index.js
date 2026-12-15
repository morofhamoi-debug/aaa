import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateTelegramInitData } from './telegram-auth.js';

const root = fileURLToPath(new URL('../public/', import.meta.url));
const port = Number(process.env.PORT || 3000);
const mime = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.svg':'image/svg+xml' };
const send = (res, status, body, type='application/json; charset=utf-8') => { res.writeHead(status, {'content-type':type,'cache-control':'no-store'}); res.end(type.startsWith('application/json') ? JSON.stringify(body) : body); };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (req.method === 'GET' && url.pathname === '/api/health') return send(res, 200, { ok:true, app:'metki' });
  if (req.method === 'POST' && url.pathname === '/api/session') {
    let raw=''; for await (const chunk of req) raw += chunk;
    try {
      const { initData } = JSON.parse(raw || '{}');
      const user = validateTelegramInitData(initData, process.env.TELEGRAM_BOT_TOKEN);
      if (!user) return send(res, 401, { error:'Откройте приложение через Telegram-бота.' });
      return send(res, 200, { user: { id:user.id, first_name:user.first_name, last_name:user.last_name || '', username:user.username || '', photo_url:user.photo_url || '' } });
    } catch { return send(res, 400, { error:'Некорректный запрос.' }); }
  }
  if (req.method !== 'GET') return send(res, 405, { error:'Method not allowed' });
  let pathname = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
  const safe = normalize(pathname).replace(/^([.][.][/\\])+/, '').replace(/^[/\\]+/, '');
  try {
    const body = await readFile(join(root, safe));
    send(res, 200, body, mime[extname(safe)] || 'application/octet-stream');
  } catch { send(res, 404, 'Not found', 'text/plain; charset=utf-8'); }
});
server.listen(port, '0.0.0.0', () => console.log(`МЕТКИ listening on ${port}`));
