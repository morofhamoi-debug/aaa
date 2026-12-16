import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateTelegramInitData } from './telegram-auth.js';

const root = fileURLToPath(new URL('../public/', import.meta.url));
const port = Number(process.env.PORT || 3000);
const mime = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.svg':'image/svg+xml' };
const rateLimit = new Map();

const send = (res, status, body, type='application/json; charset=utf-8') => {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
};
const readJson = async (req, maxBytes = 16000) => {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > maxBytes) throw new Error('Слишком большой запрос.');
  }
  return JSON.parse(raw || '{}');
};
const supabaseReady = () => Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
const supabaseRequest = async (path, options = {}) => {
  if (!supabaseReady()) throw new Error('База данных ещё не подключена на сервере.');
  const url = new URL('/rest/v1/' + path, process.env.SUPABASE_URL);
  const response = await fetch(url, {
    ...options,
    headers: {
      apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
      authorization: 'Bearer ' + process.env.SUPABASE_SERVICE_ROLE_KEY,
      'content-type': 'application/json',
      ...(options.headers || {})
    }
  });
  const body = await response.text();
  if (!response.ok) throw new Error('Ошибка базы данных (' + response.status + '): ' + body.slice(0, 240));
  return body ? JSON.parse(body) : null;
};
const authenticate = (initData) => {
  const user = validateTelegramInitData(initData, process.env.TELEGRAM_BOT_TOKEN);
  if (!user?.id) return null;
  return user;
};
const upsertProfile = async (user) => {
  await supabaseRequest('metki_profiles?on_conflict=telegram_id', {
    method: 'POST',
    headers: { prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({
      telegram_id: user.id,
      username: user.username || null,
      first_name: user.first_name || 'Пользователь',
      last_name: user.last_name || null,
      photo_url: user.photo_url || null,
      updated_at: new Date().toISOString()
    })
  });
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  if (req.method === 'GET' && url.pathname === '/api/health') {
    return send(res, 200, { ok: true, app: 'metki', databaseConfigured: supabaseReady() });
  }

  if (req.method === 'GET' && url.pathname === '/api/events') {
    try {
      const now = encodeURIComponent(new Date().toISOString());
      const events = await supabaseRequest('metki_events?select=id,author_telegram_id,description,latitude,longitude,created_at,expires_at&status=eq.active&expires_at=gt.' + now + '&order=created_at.desc&limit=1000');
      return send(res, 200, { events: events || [] });
    } catch (error) {
      return send(res, 503, { error: error.message || 'Не удалось загрузить метки.' });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/session') {
    try {
      const body = await readJson(req);
      const user = authenticate(body.initData);
      if (!user) return send(res, 401, { error: 'Откройте приложение через Telegram-бота.' });
      if (supabaseReady()) await upsertProfile(user);
      return send(res, 200, { user: { id: user.id, first_name: user.first_name, last_name: user.last_name || '', username: user.username || '', photo_url: user.photo_url || '' } });
    } catch (error) {
      return send(res, 400, { error: error.message || 'Некорректный запрос.' });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/events') {
    try {
      const body = await readJson(req);
      const user = authenticate(body.initData);
      if (!user) return send(res, 401, { error: 'Подтвердите вход через Telegram.' });
      const description = typeof body.description === 'string' ? body.description.trim() : '';
      const latitude = Number(body.latitude);
      const longitude = Number(body.longitude);
      if (!description || description.length > 500) return send(res, 400, { error: 'Описание должно содержать от 1 до 500 символов.' });
      if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
        return send(res, 400, { error: 'Выберите корректную точку на карте.' });
      }
      const now = Date.now();
      const previous = rateLimit.get(String(user.id)) || 0;
      if (now - previous < 20000) return send(res, 429, { error: 'Подождите немного перед следующей публикацией.' });
      await upsertProfile(user);
      const rows = await supabaseRequest('metki_events', {
        method: 'POST',
        headers: { prefer: 'return=representation' },
        body: JSON.stringify({
          author_telegram_id: user.id,
          description,
          latitude,
          longitude,
          expires_at: new Date(now + 3 * 60 * 60 * 1000).toISOString()
        })
      });
      rateLimit.set(String(user.id), now);
      return send(res, 201, { event: rows?.[0] });
    } catch (error) {
      return send(res, 503, { error: error.message || 'Не удалось сохранить метку.' });
    }
  }

  if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
  const pathname = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
  const safe = normalize(pathname).replace(/^([.][.][/\\\\])+/, '').replace(/^[/\\\\]+/, '');
  try {
    const body = await readFile(join(root, safe));
    send(res, 200, body, mime[extname(safe)] || 'application/octet-stream');
  } catch {
    send(res, 404, 'Not found', 'text/plain; charset=utf-8');
  }
});
server.listen(port, '0.0.0.0', () => console.log('МЕТКИ listening on ' + port));
