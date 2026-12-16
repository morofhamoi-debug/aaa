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
const isUuid = (value) => typeof value === 'string'
  && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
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


  if (req.method === 'POST' && url.pathname === '/api/events/delete') {
    try {
      const body = await readJson(req, 8000);
      const user = authenticate(body.initData);
      if (!user) return send(res, 401, { error: 'Подтвердите вход через Telegram.' });
      if (!isUuid(body.eventId)) return send(res, 400, { error: 'Некорректная метка.' });
      const deleted = await supabaseRequest(
        'metki_events?id=eq.' + encodeURIComponent(body.eventId)
          + '&author_telegram_id=eq.' + encodeURIComponent(user.id)
          + '&status=eq.active',
        { method: 'DELETE', headers: { prefer: 'return=representation' } }
      );
      if (!deleted?.length) return send(res, 404, { error: 'Метка не найдена или уже удалена.' });
      return send(res, 200, { deleted: true, eventId: body.eventId });
    } catch (error) { return fail(res, error, 'Не удалось удалить метку.'); }
  }

  if (req.method === 'POST' && url.pathname === '/api/events/report') {
    try {
      const body = await readJson(req, 8000);
      const user = authenticate(body.initData);
      if (!user) return send(res, 401, { error: 'Подтвердите вход через Telegram.' });
      if (!isUuid(body.eventId)) return send(res, 400, { error: 'Некорректная метка.' });
      if (!limited('report:' + user.id, 1000)) return send(res, 429, { error: 'Подождите секунду перед следующей жалобой.' });
      await upsertProfile(user);
      const rows = await supabaseRequest('rpc/record_metki_event_report', {
        method: 'POST',
        body: JSON.stringify({ p_event_id: body.eventId, p_reporter_telegram_id: user.id })
      });
      const result = rows?.[0];
      if (!result || !result.report_count) return send(res, 404, { error: 'Метка уже удалена или больше неактивна.' });
      if (result.is_author) return send(res, 403, { error: 'Нельзя пожаловаться на собственную метку.' });
      return send(res, 200, {
        reported: Boolean(result.inserted),
        alreadyReported: !Boolean(result.inserted),
        removed: Boolean(result.removed)
      });
    } catch (error) { return fail(res, error, 'Не удалось отправить жалобу.'); }
  }

  if (req.method === 'POST' && url.pathname === '/api/geocode') {
    try {
      const body = await readJson(req, 8000);
      const user = authenticate(body.initData);
      if (!user) return send(res, 401, { error: 'Откройте приложение через Telegram.' });

      const query = typeof body.query === 'string' ? body.query.trim().slice(0, 160) : '';
      if (query.length < 2) return send(res, 400, { error: 'Введите хотя бы два символа.' });
      if (!limited('geocode-global', 1100)) {
        return send(res, 429, { error: 'Подождите секунду перед следующим поиском.' });
      }

      const latitude = Number(body.latitude);
      const longitude = Number(body.longitude);
      const hasLocation = Number.isFinite(latitude) && Number.isFinite(longitude)
        && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;

      const geocodeUrl = new URL('https://nominatim.openstreetmap.org/search');
      geocodeUrl.searchParams.set('format', 'jsonv2');
      geocodeUrl.searchParams.set('q', query);
      geocodeUrl.searchParams.set('limit', '10');
      geocodeUrl.searchParams.set('accept-language', 'ru');
      geocodeUrl.searchParams.set('countrycodes', 'ru');
      geocodeUrl.searchParams.set('addressdetails', '1');
      geocodeUrl.searchParams.set('dedupe', '1');

      // Nominatim treats viewbox as a ranking preference while bounded=0
      // still allows matching places elsewhere in Russia when no nearby match exists.
      if (hasLocation) {
        const longitudeDelta = Math.min(12, 4 / Math.max(0.25, Math.cos(latitude * Math.PI / 180)));
        const west = Math.max(-180, longitude - longitudeDelta);
        const east = Math.min(180, longitude + longitudeDelta);
        const north = Math.min(85, latitude + 3);
        const south = Math.max(-85, latitude - 3);
        geocodeUrl.searchParams.set('viewbox', [west, north, east, south].join(','));
        geocodeUrl.searchParams.set('bounded', '0');
      }

      const geocodeResponse = await fetch(geocodeUrl, {
        headers: { accept: 'application/json', 'user-agent': 'MetkiTelegramMiniApp/1.0' },
        signal: AbortSignal.timeout(12000)
      });
      if (!geocodeResponse.ok) {
        throw Object.assign(new Error('Сервис поиска адресов временно недоступен.'), { status: 503 });
      }

      const matches = await geocodeResponse.json();
      const distanceKm = (lat1, lon1, lat2, lon2) => {
        const radians = (value) => value * Math.PI / 180;
        const dLat = radians(lat2 - lat1);
        const dLon = radians(lon2 - lon1);
        const a = Math.sin(dLat / 2) ** 2
          + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2;
        return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      };

      const seen = new Set();
      const results = (Array.isArray(matches) ? matches : []).map((item) => {
        const address = item.address || {};
        const street = [
          address.road,
          address.pedestrian,
          address.residential,
          address.footway,
          address.path,
          address.cycleway,
          address.square,
          address.living_street
        ].find((value) => typeof value === 'string' && value.trim());

        const houseNumber = typeof address.house_number === 'string' ? address.house_number.trim() : '';
        const city = [
          address.city,
          address.town,
          address.village,
          address.hamlet,
          address.municipality,
          address.locality
        ].find((value) => typeof value === 'string' && value.trim()) || '';

        const fallbackName = String(item.name || item.display_name || '').split(',')[0].trim();
        const mainPart = street
          ? [street.trim(), houseNumber].filter(Boolean).join(', ')
          : (fallbackName || (houseNumber ? 'Дом ' + houseNumber : ''));
        const labelParts = [mainPart, city].filter(Boolean);
        const label = labelParts.filter((part, index) =>
          index === 0 || part.toLocaleLowerCase('ru-RU') !== labelParts[0].toLocaleLowerCase('ru-RU')
        ).join(', ');

        const resultLatitude = Number(item.lat);
        const resultLongitude = Number(item.lon);
        return {
          label,
          latitude: resultLatitude,
          longitude: resultLongitude,
          distance: hasLocation && Number.isFinite(resultLatitude) && Number.isFinite(resultLongitude)
            ? distanceKm(latitude, longitude, resultLatitude, resultLongitude)
            : null
        };
      }).filter((item) => {
        if (!item.label || !Number.isFinite(item.latitude) || !Number.isFinite(item.longitude)) return false;
        const key = item.label.toLocaleLowerCase('ru-RU');
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });

      if (hasLocation) results.sort((a, b) => a.distance - b.distance);
      return send(res, 200, {
        results: results.slice(0, 8).map(({ label, latitude, longitude }) => ({ label, latitude, longitude }))
      });
    } catch (error) { return fail(res, error, 'Не удалось найти адрес.'); }
  }

if (req.method === 'POST' && url.pathname === '/api/route') {
    try {
      const body = await readJson(req, 8000);
      const user = authenticate(body.initData);
      if (!user) return send(res, 401, { error: 'Откройте приложение через Telegram.' });

      const originLatitude = Number(body.originLatitude);
      const originLongitude = Number(body.originLongitude);
      const destinationLatitude = Number(body.destinationLatitude);
      const destinationLongitude = Number(body.destinationLongitude);
      const coordinates = [originLatitude, originLongitude, destinationLatitude, destinationLongitude];
      if (!coordinates.every(Number.isFinite)
        || Math.abs(originLatitude) > 90 || Math.abs(destinationLatitude) > 90
        || Math.abs(originLongitude) > 180 || Math.abs(destinationLongitude) > 180) {
        return send(res, 400, { error: 'Не удалось определить координаты маршрута.' });
      }
      if (Math.abs(originLatitude - destinationLatitude) < 0.000001
        && Math.abs(originLongitude - destinationLongitude) < 0.000001) {
        return send(res, 400, { error: 'Вы уже находитесь рядом с этой точкой.' });
      }
      if (!limited('route:' + user.id, 1200)) {
        return send(res, 429, { error: 'Подождите немного перед следующим расчётом.' });
      }

      const path = [originLongitude, originLatitude, destinationLongitude, destinationLatitude]
        .map((value) => value.toFixed(6));
      const routeUrl = 'https://router.project-osrm.org/route/v1/driving/'
        + path[0] + ',' + path[1] + ';' + path[2] + ',' + path[3]
        + '?overview=full&geometries=geojson&steps=false&alternatives=false';
      const routeResponse = await fetch(routeUrl, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(18000)
      });
      if (!routeResponse.ok) {
        throw Object.assign(new Error('Сервис маршрутов временно недоступен. Попробуйте ещё раз.'), { status: 503 });
      }
      const result = await routeResponse.json();
      const route = result?.code === 'Ok' ? result.routes?.[0] : null;
      if (!route?.geometry?.coordinates?.length) {
        return send(res, 404, { error: 'Не удалось построить автомобильный маршрут до этой точки.' });
      }

      return send(res, 200, {
        route: {
          distance: Number(route.distance) || 0,
          duration: Number(route.duration) || 0,
          geometry: route.geometry
        }
      });
    } catch (error) {
      return fail(res, error, 'Не удалось построить маршрут.');
    }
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
          expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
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
      const rows = await supabaseRequest('metki_chat_messages?select=id,author_telegram_id,author_name,author_username,author_photo_url,message,created_at&deleted_at=is.null&order=created_at.desc&limit=80');
      return send(res, 200, { messages: (rows || []).reverse() });
    } catch (error) { return fail(res, error, 'Не удалось загрузить сообщения.'); }
  }


  if (req.method === 'POST' && url.pathname === '/api/chat/messages/delete') {
    try {
      const body = await readJson(req, 8000);
      const user = authenticate(body.initData);
      if (!user) return send(res, 401, { error: 'Откройте чат через Telegram.' });
      if (!isUuid(body.messageId)) return send(res, 400, { error: 'Некорректное сообщение.' });
      const rows = await supabaseRequest(
        'metki_chat_messages?id=eq.' + encodeURIComponent(body.messageId)
          + '&author_telegram_id=eq.' + encodeURIComponent(user.id)
          + '&deleted_at=is.null',
        {
          method: 'DELETE',
          headers: { prefer: 'return=representation' }
        }
      );
      if (!rows?.length) return send(res, 404, { error: 'Сообщение не найдено или уже удалено.' });
      return send(res, 200, { deleted: true, messageId: body.messageId });
    } catch (error) { return fail(res, error, 'Не удалось удалить сообщение.'); }
  }

  if (req.method === 'GET' && url.pathname === '/api/chat/messages') {
    try {
      const user = authenticate(req.headers['x-telegram-init-data']);
      if (!user) return send(res, 401, { error: 'Откройте чат через Telegram.' });
      const rows = await supabaseRequest('metki_chat_messages?select=id,author_telegram_id,author_name,author_username,author_photo_url,message,created_at&deleted_at=is.null&order=created_at.desc&limit=80');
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
