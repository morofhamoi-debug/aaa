import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { generateSlots, isAllowedSlot, localDateTimeToIso, isValidDate, scheduleDefaults } from "./lib/schedule.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const ENV_FILE = path.join(ROOT, ".env");
if (fs.existsSync(ENV_FILE)) {
  for (const line of fs.readFileSync(ENV_FILE, "utf8").split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^([\x22\x27])(.*)\1$/, "$2");
  }
}
const PUBLIC_DIR = path.join(ROOT, "public");
const PORT = Number(process.env.PORT || 3000);
const BUSINESS_NAME = process.env.BUSINESS_NAME || "PRIME BARBERSHOP";
const BUSINESS_TIMEZONE = process.env.BUSINESS_TIMEZONE || "Europe/Moscow";
const OPEN_TIME = process.env.BUSINESS_OPEN_TIME || scheduleDefaults.openTime;
const CLOSE_TIME = process.env.BUSINESS_CLOSE_TIME || scheduleDefaults.closeTime;
const SLOT_MINUTES = Number(process.env.APPOINTMENT_DURATION_MINUTES || 60);
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || "";
const WEBHOOK_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET || "";
const WEBAPP_URL = process.env.TELEGRAM_WEBAPP_URL || process.env.PUBLIC_BASE_URL || "";
const ADMIN_IDS = new Set((process.env.ADMIN_TELEGRAM_IDS || "").split(",").map(value => value.trim()).filter(Boolean));
const ADMIN_PANEL_PASSWORD = process.env.ADMIN_PANEL_PASSWORD || "";
const SESSION_SECRET = process.env.SESSION_SECRET || "";
const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const DB_READY = Boolean(SUPABASE_URL && SUPABASE_KEY);
const TELEGRAM_READY = Boolean(BOT_TOKEN);
const SERVICE_FALLBACK = [
  ["haircuts", "Мужская стрижка", 1500],
  ["haircuts", "Удлинённая мужская стрижка", 2000],
  ["haircuts", "Детская стрижка (до 12 лет)", 1300],
  ["haircuts", "Стрижка под 0", 600],
  ["haircuts", "Окантовка", 500],
  ["beard", "Моделирование бороды и усов", 1200],
  ["beard", "Камуфляж бороды", 1000],
  ["beard", "Сухое бритьё", 600],
  ["complexes", "Комплекс: стрижка + моделирование бороды", 2500],
  ["complexes", "Комплекс: отец и сын (до 12 лет)", 2500],
  ["additional", "Восковая депиляция", 300],
  ["additional", "Оформление бровей", 300],
  ["additional", "Чёрная маска", 500]
].map((row, index) => ({ id: "demo-" + index, category: row[0], name: row[1], price_rub: row[2], duration_minutes: 60 }));

const rateBuckets = new Map();

function json(res, status, value, headers = {}) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers });
  res.end(JSON.stringify(value));
}

function text(res, status, value) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" });
  res.end(value);
}

async function bodyJson(req, limit = 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error("REQUEST_TOO_LARGE");
    chunks.push(chunk);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
}

function limited(req) {
  const ip = req.socket.remoteAddress || "unknown";
  const now = Date.now();
  const entry = rateBuckets.get(ip) || { start: now, count: 0 };
  if (now - entry.start > 60_000) {
    entry.start = now;
    entry.count = 0;
  }
  entry.count += 1;
  rateBuckets.set(ip, entry);
  return entry.count > 30;
}

async function db(route, options = {}) {
  if (!DB_READY) throw new Error("DATABASE_NOT_CONFIGURED");
  const headers = {
    apikey: SUPABASE_KEY,
    Authorization: "Bearer " + SUPABASE_KEY,
    "Content-Type": "application/json"
  };
  if (options.prefer) headers.Prefer = options.prefer;
  const response = await fetch(SUPABASE_URL + "/rest/v1/" + route, {
    method: options.method || "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body)
  });
  const raw = await response.text();
  let result = null;
  try { result = raw ? JSON.parse(raw) : null; } catch { result = raw; }
  if (!response.ok) throw new Error("SUPABASE_" + response.status + ": " + (result && result.message ? result.message : raw));
  return result;
}

function safeMessage(error) {
  const value = String(error && error.message || "");
  if (value.includes("DATABASE_NOT_CONFIGURED")) return "База данных ещё не подключена.";
  if (value.includes("SLOT_TAKEN")) return "Это время уже заняли. Выберите другой слот.";
  if (value.includes("SLOT_BLOCKED")) return "Это время заблокировано администратором.";
  if (value.includes("SERVICE_NOT_FOUND")) return "Эта услуга сейчас недоступна.";
  if (value.includes("BARBER_NOT_FOUND")) return "Этот мастер сейчас недоступен.";
  if (value.includes("INVALID_CLIENT")) return "Проверьте имя и номер телефона.";
  if (value.includes("INVALID_DATE") || value.includes("DATE_OUT_OF_RANGE")) return "Выберите дату в ближайшие 60 дней.";
  if (value.includes("INVALID_SLOT")) return "Выберите доступное время из расписания.";
  return "Не удалось выполнить запрос. Попробуйте ещё раз.";
}

function equalSecret(a, b) {
  const left = Buffer.from(String(a || ""));
  const right = Buffer.from(String(b || ""));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function telegramUser(raw) {
  if (!raw || !BOT_TOKEN) return null;
  try {
    const params = new URLSearchParams(raw);
    const received = params.get("hash");
    const authDate = Number(params.get("auth_date") || 0);
    if (!received || !authDate || Math.floor(Date.now() / 1000) - authDate > 86400 || authDate > Math.floor(Date.now() / 1000) + 60) return null;
    const check = Array.from(params.entries())
      .filter(([key]) => key !== "hash")
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => key + "=" + value)
      .join("\n");
    const secret = crypto.createHmac("sha256", "WebAppData").update(BOT_TOKEN).digest();
    const calculated = crypto.createHmac("sha256", secret).update(check).digest("hex");
    if (!equalSecret(calculated, received)) return null;
    const user = JSON.parse(params.get("user") || "null");
    return user && user.id ? user : null;
  } catch {
    return null;
  }
}

function cookie(req, name) {
  const entry = String(req.headers.cookie || "").split(";").map(item => item.trim()).find(item => item.startsWith(name + "="));
  return entry ? decodeURIComponent(entry.slice(name.length + 1)) : "";
}

function createAdminSession() {
  const payload = Buffer.from(JSON.stringify({ exp: Date.now() + 12 * 60 * 60 * 1000, scope: "prime-admin" })).toString("base64url");
  return payload + "." + crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("hex");
}

function hasAdminSession(req) {
  if (!SESSION_SECRET) return false;
  const parts = cookie(req, "prime_admin").split(".");
  if (parts.length !== 2) return false;
  const signature = crypto.createHmac("sha256", SESSION_SECRET).update(parts[0]).digest("hex");
  if (!equalSecret(signature, parts[1])) return false;
  try {
    const payload = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    return payload.scope === "prime-admin" && payload.exp > Date.now();
  } catch {
    return false;
  }
}

function adminAllowed(req) {
  const user = telegramUser(req.headers["x-telegram-init-data"]);
  return Boolean((user && ADMIN_IDS.has(String(user.id))) || hasAdminSession(req));
}

function requireAdmin(req, res) {
  if (adminAllowed(req)) return true;
  json(res, 401, { error: "ADMIN_AUTH_REQUIRED", message: "Требуется вход администратора." });
  return false;
}

async function telegram(method, payload) {
  if (!BOT_TOKEN) return null;
  const response = await fetch("https://api.telegram.org/bot" + BOT_TOKEN + "/" + method, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok) throw new Error("TELEGRAM_API_ERROR: " + (result.description || response.statusText));
  return result.result;
}

async function notifyAdmins(message) {
  for (const id of ADMIN_IDS) {
    try { await telegram("sendMessage", { chat_id: id, text: message }); }
    catch (error) { console.error("Could not notify admin:", error.message); }
  }
}

function addDays(date, days) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

function assertDate(date) {
  if (!isValidDate(date)) throw new Error("INVALID_DATE");
  const today = new Date().toISOString().slice(0, 10);
  if (date < today || date > addDays(today, 60)) throw new Error("DATE_OUT_OF_RANGE");
}

async function services() {
  if (!DB_READY) return SERVICE_FALLBACK;
  return db("services?select=id,category,name,price_rub,duration_minutes&is_active=eq.true&order=sort_order.asc");
}

async function barbers() {
  if (!DB_READY) return [];
  return db("barbers?select=id,name,title,bio,photo_url&is_active=eq.true&order=created_at.asc");
}

async function createBooking(input, user, manual = false) {
  const name = String(input.clientName || input.client_name || "").trim();
  const phone = String(input.phone || input.clientPhone || "").trim();
  const serviceId = String(input.serviceId || "");
  const barberId = String(input.barberId || "");
  const date = String(input.date || "");
  const time = String(input.time || "");
  const comment = String(input.comment || input.clientComment || "").trim().slice(0, 1000);
  const serviceList = await services();
  const selectedService = serviceList.find(item => item.id === serviceId);
  if (!selectedService) throw new Error("SERVICE_NOT_FOUND");
  const serviceDuration = Number(selectedService.duration_minutes || SLOT_MINUTES);
  if (name.length < 2 || phone.replace(/\D/g, "").length < 7) throw new Error("INVALID_CLIENT");
  assertDate(date);
  if (!isAllowedSlot(date, time, { openTime: OPEN_TIME, closeTime: CLOSE_TIME, durationMinutes: serviceDuration, stepMinutes: 30 })) {
    throw new Error("INVALID_SLOT");
  }
  const startAt = localDateTimeToIso(date, time, BUSINESS_TIMEZONE);
  const result = await db("rpc/create_appointment", {
    method: "POST",
    body: {
      p_client_name: name,
      p_client_phone: phone,
      p_service_id: serviceId,
      p_barber_id: barberId,
      p_start_at: startAt,
      p_client_comment: comment || null,
      p_telegram_user_id: user ? Number(user.id) : null,
      p_telegram_username: user && user.username ? user.username : null
    }
  });
  const appointment = Array.isArray(result) ? result[0] : result;
  const barberList = await barbers();
  const service = serviceList.find(item => item.id === serviceId);
  const barber = barberList.find(item => item.id === barberId);
  const notice = [
    "Новая запись PRIME BARBERSHOP",
    "Клиент: " + name,
    "Телефон: " + phone,
    "Услуга: " + (service ? service.name : "—"),
    "Мастер: " + (barber ? barber.name : "—"),
    "Дата: " + date,
    "Время: " + time,
    "Стоимость: " + (service ? Number(service.price_rub).toLocaleString("ru-RU") + " ₽" : "—"),
    comment ? "Комментарий: " + comment : "",
    manual ? "Добавлена администратором вручную." : "Создана клиентом онлайн."
  ].join("\n");
  if (!manual) await notifyAdmins(notice);
  if (user) {
    try { await telegram("sendMessage", { chat_id: user.id, text: "Запись подтверждена!\n\n" + notice }); } catch {}
  }
  return appointment;
}

async function slotsFor(date, barberId, serviceId) {
  assertDate(date);
  if (!barberId) throw new Error("BARBER_REQUIRED");
  const serviceList = await services();
  const selectedService = serviceList.find(item => item.id === serviceId);
  if (!selectedService) throw new Error("SERVICE_NOT_FOUND");
  const serviceDuration = Number(selectedService.duration_minutes || SLOT_MINUTES);
  const from = localDateTimeToIso(date, "00:00", BUSINESS_TIMEZONE);
  const to = localDateTimeToIso(addDays(date, 1), "00:00", BUSINESS_TIMEZONE);
  const range = "start_at=gte." + encodeURIComponent(from) + "&start_at=lt." + encodeURIComponent(to);
  const [appointments, blocks] = await Promise.all([
    db("appointments?select=barber_id,start_at,end_at,status&" + range + "&status=eq.confirmed"),
    db("availability_blocks?select=barber_id,start_at,end_at&" + range)
  ]);
  return generateSlots(date, { openTime: OPEN_TIME, closeTime: CLOSE_TIME, durationMinutes: serviceDuration, stepMinutes: 30 }).map(slot => {
    const start = localDateTimeToIso(date, slot.time, BUSINESS_TIMEZONE);
    const end = localDateTimeToIso(date, slot.endTime, BUSINESS_TIMEZONE);
    const busy = appointments.some(item => item.barber_id === barberId && new Date(item.start_at) < new Date(end) && new Date(item.end_at) > new Date(start));
    const blocked = blocks.some(item => (!item.barber_id || item.barber_id === barberId) && new Date(item.start_at) < new Date(end) && new Date(item.end_at) > new Date(start));
    return { ...slot, available: !busy && !blocked };
  });
}

function mime(file) {
  const ext = path.extname(file).toLowerCase();
  return ({
    ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml",
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
    ".webp": "image/webp", ".heic": "image/heic", ".ico": "image/x-icon"
  })[ext] || "application/octet-stream";
}

function staticFile(req, res, pathname) {
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { return text(res, 400, "Bad path."); }
  const relative = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
  const target = path.resolve(PUBLIC_DIR, relative);
  if (!target.startsWith(PUBLIC_DIR + path.sep) && target !== path.join(PUBLIC_DIR, "index.html")) return text(res, 403, "Forbidden.");
  let file = target;
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    if (path.extname(decoded)) return text(res, 404, "Not found.");
    file = path.join(PUBLIC_DIR, "index.html");
  }
  res.writeHead(200, {
    "Content-Type": mime(file),
    "Cache-Control": file.endsWith("index.html") ? "no-cache" : "public, max-age=3600",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin"
  });
  fs.createReadStream(file).pipe(res);
}

async function adminRoutes(req, res, url) {
  if (url.pathname === "/api/admin/login" && req.method === "POST") {
    const input = await bodyJson(req);
    if (!ADMIN_PANEL_PASSWORD || !SESSION_SECRET || !equalSecret(input.password, ADMIN_PANEL_PASSWORD)) return json(res, 401, { error: "LOGIN_FAILED" });
    return json(res, 200, { ok: true }, {
      "Set-Cookie": "prime_admin=" + encodeURIComponent(createAdminSession()) + "; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200" + (process.env.NODE_ENV === "production" ? "; Secure" : "") + ""
    });
  }
  if (url.pathname === "/api/admin/logout" && req.method === "POST") {
    return json(res, 200, { ok: true }, { "Set-Cookie": "prime_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0" + (process.env.NODE_ENV === "production" ? "; Secure" : "") + "" });
  }
  if (!requireAdmin(req, res)) return;
  if (!DB_READY) return json(res, 503, { error: "DATABASE_NOT_CONFIGURED" });

  if (url.pathname === "/api/admin/appointments" && req.method === "GET") {
    const date = url.searchParams.get("date") || "";
    if (!isValidDate(date)) return json(res, 400, { error: "INVALID_DATE" });
    const from = localDateTimeToIso(date, "00:00", BUSINESS_TIMEZONE);
    const to = localDateTimeToIso(addDays(date, 1), "00:00", BUSINESS_TIMEZONE);
    const result = await db("appointments?select=*,service:services(name,price_rub),barber:barbers(name)&start_at=gte." + encodeURIComponent(from) + "&start_at=lt." + encodeURIComponent(to) + "&order=start_at.asc");
    return json(res, 200, { appointments: result });
  }

  if (url.pathname === "/api/admin/appointments" && req.method === "POST") {
    return json(res, 201, { appointment: await createBooking(await bodyJson(req), null, true) });
  }

  const appointmentMatch = url.pathname.match(/^\/api\/admin\/appointments\/([0-9a-f-]+)$/i);
  if (appointmentMatch && req.method === "PATCH") {
    const input = await bodyJson(req);
    if (!["confirmed", "cancelled", "completed"].includes(input.status)) return json(res, 400, { error: "INVALID_STATUS" });
    const existing = await db("appointments?select=client_name,client_phone,start_at,service:services(name),barber:barbers(name)&id=eq." + encodeURIComponent(appointmentMatch[1]));
    await db("appointments?id=eq." + encodeURIComponent(appointmentMatch[1]), { method: "PATCH", body: { status: input.status }, prefer: "return=minimal" });
    if (existing[0]) {
      const item = existing[0];
      await notifyAdmins(["Запись PRIME BARBERSHOP: статус изменён", "Клиент: " + item.client_name, "Телефон: " + item.client_phone, "Услуга: " + (item.service?.name || "—"), "Барбер: " + (item.barber?.name || "—"), "Статус: " + input.status, "Начало: " + item.start_at].join("\\n"));
    }
    return json(res, 200, { ok: true });
  }

  if (url.pathname === "/api/admin/barbers" && req.method === "POST") {
    const input = await bodyJson(req);
    const name = String(input.name || "").trim();
    if (name.length < 2) return json(res, 400, { error: "INVALID_NAME" });
    const result = await db("barbers", { method: "POST", body: { name, title: String(input.title || "Барбер").trim() }, prefer: "return=representation" });
    return json(res, 201, { barber: result[0] });
  }

  const barberMatch = url.pathname.match(/^\/api\/admin\/barbers\/([0-9a-f-]+)$/i);
  if (barberMatch && req.method === "PATCH") {
    const input = await bodyJson(req);
    await db("barbers?id=eq." + encodeURIComponent(barberMatch[1]), { method: "PATCH", body: { is_active: Boolean(input.isActive) }, prefer: "return=minimal" });
    return json(res, 200, { ok: true });
  }

  if (url.pathname === "/api/admin/blocks" && req.method === "GET") {
    const date = url.searchParams.get("date") || "";
    if (!isValidDate(date)) return json(res, 400, { error: "INVALID_DATE" });
    const from = localDateTimeToIso(date, "00:00", BUSINESS_TIMEZONE);
    const to = localDateTimeToIso(addDays(date, 1), "00:00", BUSINESS_TIMEZONE);
    const blocks = await db("availability_blocks?select=*,barber:barbers(name)&start_at=gte." + encodeURIComponent(from) + "&start_at=lt." + encodeURIComponent(to) + "&order=start_at.asc");
    return json(res, 200, { blocks });
  }

  if (url.pathname === "/api/admin/blocks" && req.method === "POST") {
    const input = await bodyJson(req);
    const date = String(input.date || "");
    const time = String(input.time || "");
    assertDate(date);
    if (!isAllowedSlot(date, time, { openTime: OPEN_TIME, closeTime: CLOSE_TIME, durationMinutes: SLOT_MINUTES, stepMinutes: SLOT_MINUTES })) return json(res, 400, { error: "INVALID_SLOT" });
    const slot = generateSlots(date, { openTime: OPEN_TIME, closeTime: CLOSE_TIME, durationMinutes: SLOT_MINUTES, stepMinutes: SLOT_MINUTES }).find(item => item.time === time);
    const result = await db("availability_blocks", {
      method: "POST",
      body: {
        barber_id: input.barberId || null,
        start_at: localDateTimeToIso(date, time, BUSINESS_TIMEZONE),
        end_at: localDateTimeToIso(date, slot.endTime, BUSINESS_TIMEZONE),
        note: String(input.note || "Занято вручную"),
        created_by: "admin"
      },
      prefer: "return=representation"
    });
    return json(res, 201, { block: result[0] });
  }

  const blockMatch = url.pathname.match(/^\/api\/admin\/blocks\/([0-9a-f-]+)$/i);
  if (blockMatch && req.method === "DELETE") {
    await db("availability_blocks?id=eq." + encodeURIComponent(blockMatch[1]), { method: "DELETE", prefer: "return=minimal" });
    return json(res, 200, { ok: true });
  }

  return json(res, 404, { error: "NOT_FOUND" });
}

async function botServicesText() {
  return (await services()).map(item => "• " + item.name + " — " + Number(item.price_rub).toLocaleString("ru-RU") + " ₽").join("\n");
}

async function botSend(chatId, message, keyboard) {
  const payload = { chat_id: chatId, text: message };
  if (keyboard) payload.reply_markup = keyboard;
  await telegram("sendMessage", payload);
}

async function telegramUpdate(update) {
  if (update.callback_query) {
    const q = update.callback_query;
    await telegram("answerCallbackQuery", { callback_query_id: q.id });
    if (q.data === "services") await botSend(q.message.chat.id, "Прайс PRIME:\n\n" + await botServicesText());
    if (q.data === "hours") await botSend(q.message.chat.id, "Запись начинается в 10:30. Часовые слоты заканчиваются не позднее 20:00; последний стандартный слот — 18:30–19:30.");
    return;
  }

  const message = update.message;
  if (!message || !message.chat || !message.text) return;
  const content = message.text.trim();
  const chatId = message.chat.id;
  const userId = String(message.from && message.from.id || "");
  const isAdmin = ADMIN_IDS.has(userId);
  const appKeyboard = WEBAPP_URL ? { inline_keyboard: [[{ text: "Открыть PRIME", web_app: { url: WEBAPP_URL } }]] } : {
    inline_keyboard: [[{ text: "Услуги", callback_data: "services" }], [{ text: "Часы работы", callback_data: "hours" }]]
  };

  if (/^\/start\b/.test(content)) {
    await botSend(chatId, "Добро пожаловать в " + BUSINESS_NAME + ". Посмотрите услуги или запишитесь онлайн.", appKeyboard);
    return;
  }
  if (/^\/services\b/.test(content)) {
    await botSend(chatId, "Прайс PRIME:\n\n" + await botServicesText(), appKeyboard);
    return;
  }
  if (/^\/hours\b/.test(content)) {
    await botSend(chatId, "Время записи: начало с 10:30. Один слот длится час. Последний стандартный слот — 18:30–19:30, закрытие в 20:00.");
    return;
  }
  if (/^\/admin\b/.test(content)) {
    if (!isAdmin) return botSend(chatId, "Команда доступна только администратору.");
    return botSend(chatId, WEBAPP_URL ? "Админ-панель PRIME: " + WEBAPP_URL.replace(/\/$/, "") + "/admin" : "Сначала укажите TELEGRAM_WEBAPP_URL.");
  }

  const block = content.match(/^\/block\s+(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})(?:\s+([0-9a-f-]+))?/i);
  if (block) {
    if (!isAdmin) return botSend(chatId, "Команда доступна только администратору.");
    const date = block[1], time = block[2], barberId = block[3] || null;
    if (!DB_READY || !isAllowedSlot(date, time, { openTime: OPEN_TIME, closeTime: CLOSE_TIME, durationMinutes: SLOT_MINUTES, stepMinutes: SLOT_MINUTES })) {
      return botSend(chatId, "Не удалось создать блокировку. Проверьте дату, время и подключение базы.");
    }
    const slot = generateSlots(date, { openTime: OPEN_TIME, closeTime: CLOSE_TIME, durationMinutes: SLOT_MINUTES, stepMinutes: SLOT_MINUTES }).find(item => item.time === time);
    await db("availability_blocks", {
      method: "POST",
      body: {
        barber_id: barberId,
        start_at: localDateTimeToIso(date, time, BUSINESS_TIMEZONE),
        end_at: localDateTimeToIso(date, slot.endTime, BUSINESS_TIMEZONE),
        note: "Заблокировано через Telegram",
        created_by: userId
      },
      prefer: "return=minimal"
    });
    return botSend(chatId, "Время " + date + " " + time + " заблокировано.");
  }

  const unblock = content.match(/^\/unblock\s+([0-9a-f-]+)$/i);
  if (unblock) {
    if (!isAdmin) return botSend(chatId, "Команда доступна только администратору.");
    if (!DB_READY) return botSend(chatId, "База данных не подключена.");
    await db("availability_blocks?id=eq." + encodeURIComponent(unblock[1]), { method: "DELETE", prefer: "return=minimal" });
    return botSend(chatId, "Блокировка удалена, если такой ID существовал.");
  }

  const lower = content.toLowerCase();
  if (/(цен|прайс|стоим|сколько)/.test(lower)) {
    return botSend(chatId, "Актуальный прайс PRIME:\n\n" + await botServicesText(), appKeyboard);
  }
  if (/(запис|свободн|врем|окно)/.test(lower)) {
    return botSend(chatId, "Выбрать услугу, мастера, дату и свободное время можно в онлайн-записи.", appKeyboard);
  }
  if (/(когда|график|работа|открыт)/.test(lower)) {
    return botSend(chatId, "Часы работы: с 10:30 до 20:00. Рабочие дни уточняются у администратора.");
  }
  if (/(адрес|где находит|как добрат|местополож)/.test(lower)) {
    return botSend(chatId, process.env.BUSINESS_ADDRESS ? "Адрес: " + process.env.BUSINESS_ADDRESS : "Адрес пока не добавлен. Уточните его у администратора.");
  }
  await botSend(chatId, "Я помогу с прайсом и онлайн-записью. Напишите «цены», «запись» или откройте приложение PRIME.", appKeyboard);
  await notifyAdmins("Вопрос клиента в Telegram:\n" + content + "\nПользователь: @" + (message.from.username || userId));
}

async function route(req, res) {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/api/health" && req.method === "GET") {
    return json(res, 200, { ok: true, service: "prime-barbershop", databaseConfigured: DB_READY, telegramConfigured: TELEGRAM_READY });
  }
  if (url.pathname.startsWith("/api/") && limited(req)) return json(res, 429, { error: "RATE_LIMITED" });

  if (url.pathname === "/telegram/webhook" && req.method === "POST") {
    if (WEBHOOK_SECRET && req.headers["x-telegram-bot-api-secret-token"] !== WEBHOOK_SECRET) return json(res, 401, { error: "INVALID_WEBHOOK_SECRET" });
    const update = await bodyJson(req);
    try { await telegramUpdate(update); } catch (error) { console.error("Telegram update failed:", error.message); }
    return json(res, 200, { ok: true });
  }

  if (url.pathname === "/api/config" && req.method === "GET") {
    return json(res, 200, {
      businessName: BUSINESS_NAME, openingTime: OPEN_TIME, closingTime: CLOSE_TIME,
      slotMinutes: SLOT_MINUTES, timeZone: BUSINESS_TIMEZONE,
      businessAddress: process.env.BUSINESS_ADDRESS || "", businessPhone: process.env.BUSINESS_PHONE || "",
      bookingAvailable: DB_READY
    });
  }
  if (url.pathname === "/api/services" && req.method === "GET") return json(res, 200, { services: await services() });
  if (url.pathname === "/api/barbers" && req.method === "GET") return json(res, 200, { barbers: await barbers() });

  if (url.pathname === "/api/slots" && req.method === "GET") {
    if (!DB_READY) return json(res, 503, { error: "DATABASE_NOT_CONFIGURED", slots: [] });
    return json(res, 200, { slots: await slotsFor(url.searchParams.get("date") || "", url.searchParams.get("barberId") || "", url.searchParams.get("serviceId") || "") });
  }

  if (url.pathname === "/api/appointments" && req.method === "POST") {
    const input = await bodyJson(req);
    const initData = req.headers["x-telegram-init-data"];
    const user = initData ? telegramUser(initData) : null;
    if (initData && !user) return json(res, 401, { error: "INVALID_TELEGRAM_AUTH" });
    if (!DB_READY) return json(res, 503, { error: "DATABASE_NOT_CONFIGURED", message: safeMessage(new Error("DATABASE_NOT_CONFIGURED")) });
    return json(res, 201, { appointment: await createBooking(input, user), message: "Запись подтверждена." });
  }

  if (url.pathname === "/api/my-appointments" && req.method === "GET") {
    if (!DB_READY) return json(res, 503, { error: "DATABASE_NOT_CONFIGURED" });
    const user = telegramUser(req.headers["x-telegram-init-data"]);
    if (!user) return json(res, 401, { error: "TELEGRAM_AUTH_REQUIRED", message: "Открой мои записи внутри Telegram Mini App." });
    const filter = "telegram_user_id=eq." + encodeURIComponent(user.id);
    const rows = await db("appointments?select=*,service:services(name,price_rub),barber:barbers(name)&" + filter + "&order=start_at.desc&limit=20");
    return json(res, 200, { appointments: rows });
  }

  if (url.pathname.startsWith("/api/admin/")) return adminRoutes(req, res, url);
  return staticFile(req, res, url.pathname);
}

const server = http.createServer((req, res) => {
  Promise.resolve(route(req, res)).catch(error => {
    console.error("Request failed:", error.message);
    if (res.headersSent) return res.end();
    let status = 500;
    if (error.message.includes("DATABASE_NOT_CONFIGURED")) status = 503;
    else if (error.message.includes("INVALID_DATE") || error.message.includes("INVALID_SLOT") || error.message.includes("DATE_OUT_OF_RANGE")) status = 400;
    else if (error.message.includes("SLOT_TAKEN") || error.message.includes("SLOT_BLOCKED")) status = 409;
    json(res, status, { error: error.message.split(":")[0], message: safeMessage(error) });
  });
});

server.listen(PORT, () => {
  console.log(BUSINESS_NAME + " listening on port " + PORT);
  console.log("Database configured: " + DB_READY + "; Telegram configured: " + TELEGRAM_READY);
});