import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateTelegramInitData } from './telegram-auth.js';

const root = resolve(fileURLToPath(new URL('../public/', import.meta.url)));
const port = Number(process.env.PORT || 3000);
const mime = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png', '.webp':'image/webp', '.ico':'image/x-icon' };
const limits = new Map();

const send = (res, status, body, type='application/json; charset=utf-8') => {
  res.writeHead(status, {
    'content-type': type,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin'
  });
  res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
};
const readJson = async (req, maxBytes = 16000) => {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk.toString();
    if (Buffer.byteLength(raw) > maxBytes) throw Object.assign(new Error('Слишком большой запрос.'), { status: 413 });
  }
  try { return JSON.parse(raw || '{}'); }
  catch { throw Object.assign(new Error('Некорректный JSON.'), { status: 400 }); }
};
const supabaseReady = () => Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
const supabaseRequest = async (path, options = {}) => {
  if (!supabaseReady()) throw new Error('База данных не подключена на сервере.');
  const url = new URL('/rest/v1/' + path, process.env.SUPABASE_URL);
  const response = await fetch(url, {
    ...options,
    headers: {
      apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
      authorization: 'Bearer ' + process.env.SUPABASE_SERVICE_ROLE_KEY,
      'content-type': 'application/json',
      ...(options.headers || {})
    },
    signal: AbortSignal.timeout(10000)
  });
  const body = await response.text();
  if (!response.ok) {
    console.error('Supabase request failed:', response.status, body.slice(0, 500));
    throw Object.assign(new Error('Ошибка базы данных. Попробуйте ещё раз.'), { status: 503 });
  }
  return body ? JSON.parse(body) : null;
};
const authenticate = (initData) => {
  const user = validateTelegramInitData(initData, process.env.TELEGRAM_BOT_TOKEN);
  return user?.id ? user : null;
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
const limited = (key, interval) => {
  const now = Date.now();
  const previous = limits.get(key) || 0;
  if (now - previous < interval) return false;
  limits.set(key, now);
  if (limits.size > 5000) {
    for (const [id, time] of limits) if (now - time > 60000) limits.delete(id);
  }
  return true;
};
const fail = (res, error, fallback = 'Внутренняя ошибка сервера.') =>
  send(res, error.status || 503, { error: error.message || fallback });

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));

  if (req.method === 'GET' && url.pathname === '/api/health') {
    return send(res, 200, {
      ok: true, app: 'metki',
      databaseConfigured: supabaseReady(),
      telegramConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN)
    });
  }

  if (req.method === 'GET' && url.pathname === '/api/events') {
    try {
      const now = encodeURIComponent(new Date().toISOString());
      const events = await supabaseRequest('metki_events?select=id,author_telegram_id,description,latitude,longitude,created_at,expires_at&status=eq.active&expires_at=gt.' + now + '&order=created_at.desc&limit=1000');
      return send(res, 200, { events: events || [] });
    } catch (error) { return fail(res, error, 'Не удалось загрузить метки.'); }
  }

  if (req.method === 'POST' && url.pathname === '/api/session') {
    try {
      const body = await readJson(req);
      const user = authenticate(body.initData);
      if (!user) return send(res, 401, { error: 'Откройте приложение через Telegram-бота.' });
      await upsertProfile(user);
      return send(res, 200, { user: {
        id: user.id, first_name: user.first_name || 'Пользователь',
        last_name: user.last_name || '', username: user.username || '',
        photo_url: user.photo_url || ''
      }});
    } catch (error) { return fail(res, error, 'Не удалось подтвердить Telegram.'); }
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
      if (!limited('event:' + user.id, 20000)) return send(res, 429, { error: 'Подождите немного перед следующей публикацией.' });
      await upsertProfile(user);
      const rows = await supabaseRequest('metki_events', {
        method: 'POST',
        headers: { prefer: 'return=representation' },
        body: JSON.stringify({
          author_telegram_id: user.id, description, latitude, longitude, status: 'active',
          expires_at: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString()
        })
      });
      return send(res, 201, { event: rows?.[0] });
    } catch (error) { return fail(res, error, 'Не удалось сохранить метку.'); }
  }

  if (req.method === 'POST' && url.pathname === '/api/chat/messages/list') {
    try {
      const body = await readJson(req, 8000);
      const user = authenticate(body.initData);
      if (!user) return send(res, 401, { error: 'Сессия Telegram недействительна. Перезапустите Mini App из Telegram.' });
      const rows = await supabaseRequest('metki_chat_messages?select=id,author_telegram_id,author_name,author_username,author_photo_url,message,created_at&order=created_at.desc&limit=80');
      return send(res, 200, { messages: (rows || []).reverse() });
    } catch (error) { return fail(res, error, 'Не удалось загрузить сообщения.'); }
  }

  if (req.method === 'GET' && url.pathname === '/api/chat/messages') {
    try {
      const user = authenticate(req.headers['x-telegram-init-data']);
      if (!user) return send(res, 401, { error: 'Откройте чат через Telegram.' });
      const rows = await supabaseRequest('metki_chat_messages?select=id,author_telegram_id,author_name,author_username,author_photo_url,message,created_at&order=created_at.desc&limit=80');
      return send(res, 200, { messages: (rows || []).reverse() });
    } catch (error) { return fail(res, error, 'Не удалось загрузить сообщения.'); }
  }

  if (req.method === 'POST' && url.pathname === '/api/chat/messages') {
    try {
      const body = await readJson(req, 8000);
      const user = authenticate(body.initData);
      if (!user) return send(res, 401, { error: 'Откройте чат через Telegram.' });
      const message = typeof body.message === 'string' ? body.message.trim() : '';
      if (!message || message.length > 1000) return send(res, 400, { error: 'Сообщение должно содержать от 1 до 1000 символов.' });
      if (!limited('chat:' + user.id, 2500)) return send(res, 429, { error: 'Не отправляйте сообщения так часто.' });
      await upsertProfile(user);
      const rows = await supabaseRequest('metki_chat_messages', {
        method: 'POST',
        headers: { prefer: 'return=representation' },
        body: JSON.stringify({
          author_telegram_id: user.id,
          author_name: [user.first_name, user.last_name].filter(Boolean).join(' ').slice(0, 80) || 'Пользователь',
          author_username: user.username || null,
          author_photo_url: user.photo_url || null,
          message
        })
      });
      return send(res, 201, { message: rows?.[0] });
    } catch (error) { return fail(res, error, 'Не удалось отправить сообщение.'); }
  }

  if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
  let pathname;
  try { pathname = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname); }
  catch { return send(res, 400, { error: 'Некорректный путь.' }); }
  const file = resolve(root, '.' + pathname);
  if (file !== root && !file.startsWith(root + sep)) return send(res, 403, 'Forbidden', 'text/plain; charset=utf-8');
  try {
    const body = await readFile(file);
    return send(res, 200, body, mime[extname(file)] || 'application/octet-stream');
  } catch {
    return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
  }
});

server.listen(port, '0.0.0.0', () => console.log('МЕТКИ listening on ' + port));
