import express from "express";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
try { process.loadEnvFile(path.join(root, ".env")); } catch (error) { if (error.code !== "ENOENT") throw error; }
const app = express();
const PORT = Number(process.env.PORT || 10000);
const SUPABASE_URL = (process.env.SUPABASE_URL || "https://jdcypiuvykyfqfyllsji.supabase.co").replace(/\/$/, "");
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || "";
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || "";
const ADMIN_IDS = new Set((process.env.ADMIN_TELEGRAM_IDS || "7800810111").split(",").map(x => x.trim()).filter(Boolean));
const BOT_USERNAME = (process.env.TELEGRAM_BOT_USERNAME || "").replace(/^@/, "");
const REQUIRED_TELEGRAM_CHANNEL = (process.env.REQUIRED_TELEGRAM_CHANNEL || "@khamoi").trim() || "@khamoi";
const SUBSCRIPTION_CHANNEL_URL = "https://t.me/khamoi";
const SUBSCRIPTION_CACHE_TTL_MS = 10_000;
const subscriptionCache = new Map();
// Live payments stay disabled by default. Enable only after an eligible adult/legal entity
// has accepted responsibility for sales, refunds, support and local-law compliance.
const PAYMENTS_ENABLED = process.env.PAYMENTS_ENABLED === "true";
const TELEGRAM_WEBHOOK_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET || "";
const FORECAST_TERMS_VERSION = "2026-11-30";
let PAYMENT_WEBHOOK_READY = false;

class HttpError extends Error {
  constructor(status, message, code = null) { super(message); this.status = status; this.code = code; }
}
const asyncRoute = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

app.disable("x-powered-by");
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  next();
});
app.use(express.json({ limit: "15mb" }));
app.use(express.static(path.join(root, "public")));

function requireDb() {
  if (!SUPABASE_URL || !SUPABASE_KEY) throw new HttpError(503, "Добавьте SUPABASE_SERVICE_ROLE_KEY в переменные Render.");
}
function decodeJson(value) {
  try { return value ? JSON.parse(value) : null; } catch { return value; }
}
async function supa(resource, options = {}) {
  requireDb();
  const headers = {
    apikey: SUPABASE_KEY,
    Accept: "application/json",
    ...(options.headers || {})
  };
  // New Supabase sb_secret_* keys are API keys, not JWTs: send them only in apikey.
  // Legacy service_role keys are JWTs and remain valid in both headers.
  if (!SUPABASE_KEY.startsWith("sb_secret_")) {
    headers.Authorization = "Bearer " + SUPABASE_KEY;
  }
  if (options.body !== undefined && !Buffer.isBuffer(options.body)) headers["Content-Type"] = "application/json";
  const response = await fetch(SUPABASE_URL + resource, {
    method: options.method || "GET",
    headers,
    body: options.body === undefined ? undefined : (Buffer.isBuffer(options.body) ? options.body : JSON.stringify(options.body))
  });
  const raw = await response.text();
  const data = decodeJson(raw);
  if (!response.ok) {
    const message = data && typeof data === "object" ? (data.message || data.error || data.hint) : null;
    throw new HttpError(response.status >= 500 ? 502 : response.status, String(message || "Ошибка Supabase").slice(0, 240));
  }
  return data;
}
function restPath(table, params = {}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null) query.set(key, String(value));
  return "/rest/v1/" + table + (query.size ? "?" + query.toString() : "");
}
const dbGet = (table, params) => supa(restPath(table, params));
async function dbInsert(table, body, prefer = "return=representation") {
  const result = await supa(restPath(table), { method: "POST", headers: { Prefer: prefer }, body });
  return Array.isArray(result) ? result[0] : result;
}
async function dbPatch(table, params, body) {
  const result = await supa(restPath(table, params), { method: "PATCH", headers: { Prefer: "return=representation" }, body });
  return Array.isArray(result) ? result[0] : result;
}
async function dbOne(table, params) {
  const rows = await dbGet(table, { ...params, limit: 1 });
  return Array.isArray(rows) ? rows[0] || null : null;
}

async function telegramApi(method, body = {}) {
  if (!BOT_TOKEN) throw new HttpError(503, "TELEGRAM_BOT_TOKEN не настроен в Render.");
  const response = await fetch("https://api.telegram.org/bot" + BOT_TOKEN + "/" + method, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok) {
    throw new HttpError(502, "Telegram Bot API: " + String(result.description || response.statusText || "ошибка запроса").slice(0, 180));
  }
  return result.result;
}
function sameSecret(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}
function makeInvoicePayload() {
  return "round-v1-" + crypto.randomUUID();
}
async function configureTelegramWebhook() {
  if (!PAYMENTS_ENABLED) return;
  if (!BOT_TOKEN || TELEGRAM_WEBHOOK_SECRET.length < 32 || !process.env.RENDER_EXTERNAL_URL) {
    console.error("ROUND payments are enabled but TELEGRAM_BOT_TOKEN, a 32+ char TELEGRAM_WEBHOOK_SECRET, or RENDER_EXTERNAL_URL is missing. Webhook was not configured.");
    return;
  }
  const base = process.env.RENDER_EXTERNAL_URL.replace(/\/$/, "");
  try {
    await telegramApi("setWebhook", {
      url: base + "/api/telegram/webhook",
      secret_token: TELEGRAM_WEBHOOK_SECRET,
      allowed_updates: ["message", "pre_checkout_query"],
      drop_pending_updates: false
    });
    PAYMENT_WEBHOOK_READY = true;
    console.log("ROUND Telegram payment webhook configured.");
  } catch (error) {
    PAYMENT_WEBHOOK_READY = false;
    console.error("ROUND Telegram webhook configuration failed:", error.message);
  }
}

function verifyTelegramInitData(initData, token = BOT_TOKEN, options = {}) {
  if (!token) throw new HttpError(503, "Добавьте TELEGRAM_BOT_TOKEN в переменные Render.");
  if (typeof initData !== "string" || initData.length < 20 || initData.length > 12000) {
    throw new HttpError(401, "Откройте приложение через Telegram.");
  }
  const params = new URLSearchParams(initData);
  const received = params.get("hash");
  if (!received || !/^[a-f0-9]{64}$/i.test(received)) throw new HttpError(401, "Telegram не подтвердил вход.");
  const pairs = [];
  for (const [key, value] of params.entries()) if (key !== "hash") pairs.push(key + "=" + value);
  pairs.sort();
  const secret = crypto.createHmac("sha256", "WebAppData").update(token).digest();
  const expected = crypto.createHmac("sha256", secret).update(pairs.join("\n")).digest("hex");
  const actualBuffer = Buffer.from(received, "hex");
  const expectedBuffer = Buffer.from(expected, "hex");
  if (actualBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(actualBuffer, expectedBuffer)) {
    throw new HttpError(401, "Проверка Telegram не пройдена.");
  }
  const now = Math.floor((options.now || Date.now()) / 1000);
  const authDate = Number(params.get("auth_date"));
  if (!Number.isFinite(authDate) || authDate > now + 60 || now - authDate > (options.maxAgeSeconds || 86400)) {
    throw new HttpError(401, "Сессия устарела. Закройте и снова откройте Mini App.");
  }
  let rawUser;
  try { rawUser = JSON.parse(params.get("user") || "{}"); } catch { throw new HttpError(401, "Не удалось прочитать профиль Telegram."); }
  if (!Number.isSafeInteger(Number(rawUser.id)) || Number(rawUser.id) <= 0 || !String(rawUser.first_name || "").trim()) {
    throw new HttpError(401, "В Telegram-профиле не хватает данных.");
  }
  return {
    id: String(rawUser.id),
    username: rawUser.username ? String(rawUser.username).slice(0, 32) : null,
    first_name: String(rawUser.first_name).slice(0, 64),
    last_name: rawUser.last_name ? String(rawUser.last_name).slice(0, 64) : null,
    photo_url: rawUser.photo_url && /^https:\/\/t\.me\//.test(rawUser.photo_url) ? String(rawUser.photo_url).slice(0, 2048) : null
  };
}
function getTelegramUser(req) {
  const raw = req.get("x-telegram-init-data") || req.body?.initData || "";
  return verifyTelegramInitData(raw);
}
function isTelegramChannelMember(member) {
  if (!member || typeof member !== "object") return false;
  if (["creator", "administrator", "member"].includes(member.status)) return true;
  return member.status === "restricted" && member.is_member === true;
}
async function getChannelSubscription(userId, { force = false } = {}) {
  const key = String(userId);
  const cached = subscriptionCache.get(key);
  if (!force && cached && Date.now() - cached.checkedAt < SUBSCRIPTION_CACHE_TTL_MS) return cached.result;
  const member = await telegramApi("getChatMember", {
    chat_id: REQUIRED_TELEGRAM_CHANNEL,
    user_id: Number(key)
  });
  const result = { subscribed: isTelegramChannelMember(member), status: String(member?.status || "unknown") };
  subscriptionCache.set(key, { checkedAt: Date.now(), result });
  if (subscriptionCache.size > 5000) {
    const cutoff = Date.now() - SUBSCRIPTION_CACHE_TTL_MS;
    for (const [id, entry] of subscriptionCache) if (entry.checkedAt < cutoff) subscriptionCache.delete(id);
  }
  return result;
}
function subscriptionCheckError() {
  return new HttpError(503,
    "Не удалось проверить подписку. Убедитесь, что бот ROUND добавлен администратором канала @khamoi.",
    "SUBSCRIPTION_CHECK_UNAVAILABLE"
  );
}
const requireTelegram = asyncRoute(async (req, res, next) => {
  req.telegramUser = getTelegramUser(req);
  next();
});
const requireAdmin = asyncRoute(async (req, res, next) => {
  const user = getTelegramUser(req);
  if (!ADMIN_IDS.has(user.id)) throw new HttpError(403, "Этот раздел доступен только владельцу.");
  req.telegramUser = user;
  next();
});
async function audit(actor, action, type, id, details = {}) {
  try {
    await dbInsert("ufc_admin_audit", { actor_telegram_id: actor, action, entity_type: type, entity_id: id || null, details });
  } catch (error) { console.error("Audit log:", error.message); }
}
function slugify(value) {
  const map = {а:"a",б:"b",в:"v",г:"g",д:"d",е:"e",ё:"e",ж:"zh",з:"z",и:"i",й:"y",к:"k",л:"l",м:"m",н:"n",о:"o",п:"p",р:"r",с:"s",т:"t",у:"u",ф:"f",х:"h",ц:"ts",ч:"ch",ш:"sh",щ:"sch",ъ:"",ы:"y",ь:"",э:"e",ю:"yu",я:"ya"};
  const result = String(value).toLowerCase().replace(/[а-яё]/g, c => map[c] || "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
  return result || "ufc-event";
}
function parseFighterCharacteristics(text) {
  if (typeof text !== "string" || text.length > 3000) throw new HttpError(400, "Вставьте характеристики одним столбцом.");
  const lines = text.split(/\r?\n/).map(x => x.trim());
  while (lines.length < 9) lines.push("");
  const name = lines[0];
  if (!name || name.length < 2 || name.length > 100) throw new HttpError(400, "Первая строка должна содержать имя и фамилию.");
  const num = (i, label, required, min, max, integer = true) => {
    if (!lines[i]) {
      if (!required) return null;
      throw new HttpError(400, "Не заполнена строка: " + label + ".");
    }
    const value = Number(lines[i].replace(",", "."));
    if (!Number.isFinite(value) || (integer && !Number.isInteger(value)) || value < min || value > max) {
      throw new HttpError(400, "Проверьте значение: " + label + ".");
    }
    return value;
  };
  return {
    full_name: name,
    height_cm: num(1, "рост", true, 120, 230),
    weight_kg: num(2, "вес", true, 30, 200, false),
    age_years: num(3, "возраст", true, 14, 100),
    reach_cm: num(4, "размах рук", false, 120, 250),
    stance: lines[5] ? lines[5].slice(0, 40) : null,
    wins: num(6, "победы", true, 0, 1000),
    losses: num(7, "поражения", true, 0, 1000),
    draws: lines[8] ? num(8, "ничьи", true, 0, 1000) : 0
  };
}
function fighterText(value, label, maxLength) {
  const result = String(value ?? "").trim();
  if (result.length > maxLength) throw new HttpError(400, "Поле «" + label + "» слишком длинное.");
  return result || null;
}
function fighterNumber(value, label, options = {}) {
  const { min = 0, max = 10000, integer = true, defaultValue = null } = options;
  if (value === undefined || value === null || value === "") return defaultValue;
  const result = Number(String(value).replace(",", "."));
  if (!Number.isFinite(result) || (integer && !Number.isInteger(result)) || result < min || result > max) {
    throw new HttpError(400, "Проверь значение поля «" + label + "».");
  }
  return result;
}
function normalizeFighterPayload(body = {}) {
  if (typeof body.characteristics_text === "string" && !String(body.full_name || "").trim()) {
    const legacy = parseFighterCharacteristics(body.characteristics_text);
    const ko_wins = fighterNumber(body.ko_wins, "победы KO/TKO", { min: 0, max: 1000, defaultValue: 0 });
    const submission_wins = fighterNumber(body.submission_wins, "победы сабмишеном", { min: 0, max: 1000, defaultValue: 0 });
    if (ko_wins + submission_wins > legacy.wins) {
      throw new HttpError(400, "Победы KO/TKO и сабмишеном не могут превышать общее число побед.");
    }
    return {
      ...legacy,
      nickname: fighterText(body.nickname, "прозвище", 80),
      nationality: fighterText(body.nationality, "страна", 80),
      city: fighterText(body.city, "город", 100),
      weight_class: fighterText(body.weight_class, "весовая категория", 80),
      organization: fighterText(body.organization, "организация", 100),
      ko_wins, submission_wins,
      bio: fighterText(body.bio, "биография", 4000),
      extra_info: fighterText(body.extra_info, "дополнительная информация", 4000),
      photo_url: fighterText(body.photo_url, "фотография", 2048),
      photo_path: fighterText(body.photo_path, "путь фотографии", 512)
    };
  }
  const full_name = String(body.full_name || "").trim();
  if (full_name.length < 2 || full_name.length > 100) {
    throw new HttpError(400, "Имя и фамилия должны содержать от 2 до 100 символов.");
  }
  const wins = fighterNumber(body.wins, "победы", { min: 0, max: 1000, defaultValue: 0 });
  const losses = fighterNumber(body.losses, "поражения", { min: 0, max: 1000, defaultValue: 0 });
  const draws = fighterNumber(body.draws, "ничьи", { min: 0, max: 1000, defaultValue: 0 });
  const ko_wins = fighterNumber(body.ko_wins, "победы KO/TKO", { min: 0, max: 1000, defaultValue: 0 });
  const submission_wins = fighterNumber(body.submission_wins, "победы сабмишеном", { min: 0, max: 1000, defaultValue: 0 });
  if (ko_wins + submission_wins > wins) {
    throw new HttpError(400, "Победы KO/TKO и сабмишеном не могут превышать общее число побед.");
  }
  return {
    full_name,
    nickname: fighterText(body.nickname, "прозвище", 80),
    photo_url: fighterText(body.photo_url, "фотография", 2048),
    photo_path: fighterText(body.photo_path, "путь фотографии", 512),
    height_cm: fighterNumber(body.height_cm, "рост", { min: 120, max: 230, defaultValue: null }),
    weight_kg: fighterNumber(body.weight_kg, "вес", { min: 30, max: 200, integer: false, defaultValue: null }),
    age_years: fighterNumber(body.age_years, "возраст", { min: 14, max: 100, defaultValue: null }),
    reach_cm: fighterNumber(body.reach_cm, "размах рук", { min: 120, max: 250, defaultValue: null }),
    stance: fighterText(body.stance, "стойка", 40),
    wins, losses, draws, ko_wins, submission_wins,
    nationality: fighterText(body.nationality, "страна", 80),
    city: fighterText(body.city, "город", 100),
    weight_class: fighterText(body.weight_class, "весовая категория", 80),
    organization: fighterText(body.organization, "организация", 100),
    bio: fighterText(body.bio, "биография", 4000),
    extra_info: fighterText(body.extra_info, "дополнительная информация", 4000)
  };
}
const uuidOk = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ""));
const fighterCols = "id,full_name,nickname,photo_url,photo_path,height_cm,weight_kg,age_years,reach_cm,stance,wins,losses,draws,ko_wins,submission_wins,nationality,city,weight_class,organization,bio,extra_info,created_at,updated_at";
const fightCols = "id,tournament_id,card_order,is_main_event,weight_class,rounds,status,result_text,red_fighter_id,blue_fighter_id,red_fighter:ufc_fighters!ufc_fights_red_fighter_id_fkey(" + fighterCols + "),blue_fighter:ufc_fighters!ufc_fights_blue_fighter_id_fkey(" + fighterCols + ")";
const publicForecastCols = "id,title,price_stars,teaser,status,result_status,published_at";

async function tournamentDetail(id, allowDraft = false) {
  const event = await dbOne("ufc_tournaments", { select: "*", id: "eq." + id });
  if (!event || (!allowDraft && event.status !== "published")) return null;
  const fights = await dbGet("ufc_fights", { select: fightCols, tournament_id: "eq." + id, order: "card_order.asc" });
  for (const fight of (Array.isArray(fights) ? fights : [])) {
    fight.forecasts = await dbGet("ufc_forecasts", {
      select: publicForecastCols,
      fight_id: "eq." + fight.id, status: "eq.published", order: "published_at.desc"
    });
  }
  return { ...event, fights: Array.isArray(fights) ? fights : [] };
}
async function ensureBucket() {
  const headers = { apikey: SUPABASE_KEY };
  if (!SUPABASE_KEY.startsWith("sb_secret_")) headers.Authorization = "Bearer " + SUPABASE_KEY;
  const existing = await fetch(SUPABASE_URL + "/storage/v1/bucket/ufc-media", { headers });
  if (existing.ok) return;
  if (existing.status !== 404) {
    const details = (await existing.text()).slice(0, 180);
    console.error("Supabase Storage bucket check failed:", existing.status, details);
    throw new HttpError(502, "Supabase Storage: ошибка проверки хранилища (HTTP " + existing.status + "). Проверьте SUPABASE_SERVICE_ROLE_KEY в Render.");
  }
  const created = await fetch(SUPABASE_URL + "/storage/v1/bucket", {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ id: "ufc-media", name: "ufc-media", public: true, file_size_limit: 10485760, allowed_mime_types: ["image/png","image/webp","image/jpeg"] })
  });
  if (!created.ok && created.status !== 409) throw new HttpError(502, "Не удалось создать хранилище фотографий.");
}

app.get("/api/health", (req, res) => res.json({
  ok: true, app: "ROUND UFC Analytics",
  databaseConfigured: Boolean(SUPABASE_URL && SUPABASE_KEY),
  telegramConfigured: Boolean(BOT_TOKEN),
  time: new Date().toISOString()
}));
app.get("/api/config", (req, res) => res.json({
  appName: "ROUND", botUsername: BOT_USERNAME || null, paymentsEnabled: PAYMENTS_ENABLED && PAYMENT_WEBHOOK_READY
}));

app.post("/api/auth/telegram", asyncRoute(async (req, res) => {
  const user = verifyTelegramInitData(req.body?.initData || "");
  await dbInsert("ufc_users", {
    telegram_id: user.id, username: user.username, first_name: user.first_name,
    last_name: user.last_name, photo_url: user.photo_url, last_seen_at: new Date().toISOString()
  }, "resolution=merge-duplicates,return=representation");
  res.json({ user: { telegram_id: user.id, username: user.username, first_name: user.first_name, last_name: user.last_name, photo_url: user.photo_url }, isAdmin: ADMIN_IDS.has(user.id) });
}));

// Signed status endpoint is intentionally available before the global API gate.
app.get("/api/subscription/status", asyncRoute(async (req, res) => {
  const user = getTelegramUser(req);
  let membership;
  try {
    membership = await getChannelSubscription(user.id, { force: true });
  } catch (error) {
    console.error("ROUND channel subscription check failed:", error.message);
    throw subscriptionCheckError();
  }
  res.json({
    required: true,
    channel: REQUIRED_TELEGRAM_CHANNEL,
    channelUrl: SUBSCRIPTION_CHANNEL_URL,
    subscribed: membership.subscribed,
    status: membership.status
  });
}));

// Enforce subscription for every Mini App data/action endpoint on the server.
app.use("/api", asyncRoute(async (req, res, next) => {
  const requestPath = req.originalUrl.split("?")[0];
  if (req.method === "POST" && requestPath === "/api/telegram/webhook") return next();
  const user = getTelegramUser(req);
  let membership;
  try {
    membership = await getChannelSubscription(user.id);
  } catch (error) {
    console.error("ROUND API subscription gate failed:", error.message);
    throw subscriptionCheckError();
  }
  if (!membership.subscribed) {
    throw new HttpError(403, "Для доступа к ROUND подпишитесь на канал @khamoi.", "SUBSCRIPTION_REQUIRED");
  }
  req.telegramUser = user;
  next();
}));

app.get("/api/tournaments", asyncRoute(async (req, res) => {
  const rows = await dbGet("ufc_tournaments", {
    select: "id,title,slug,event_date,venue,location,poster_url,description,status",
    status: "eq.published", event_date: "gte." + new Date().toISOString(), order: "event_date.asc"
  });
  res.json(Array.isArray(rows) ? rows : []);
}));
app.get("/api/tournaments/:id", asyncRoute(async (req, res) => {
  if (!uuidOk(req.params.id)) throw new HttpError(400, "Некорректный ID турнира.");
  const result = await tournamentDetail(req.params.id);
  if (!result) throw new HttpError(404, "Турнир не найден.");
  res.json(result);
}));
app.get("/api/fights/:id", asyncRoute(async (req, res) => {
  if (!uuidOk(req.params.id)) throw new HttpError(400, "Некорректный ID боя.");
  const fight = await dbOne("ufc_fights", { select: fightCols, id: "eq." + req.params.id });
  if (!fight) throw new HttpError(404, "Бой не найден.");
  const event = await dbOne("ufc_tournaments", { select: "id,title,status,event_date", id: "eq." + fight.tournament_id });
  if (!event || event.status !== "published") throw new HttpError(404, "Бой не найден.");
  const forecasts = await dbGet("ufc_forecasts", {
    select: publicForecastCols,
    fight_id: "eq." + fight.id, status: "eq.published", order: "published_at.desc"
  });
  res.json({ ...fight, tournament: event, forecasts: Array.isArray(forecasts) ? forecasts : [] });
}));
app.get("/api/forecasts/:id", asyncRoute(async (req, res) => {
  if (!uuidOk(req.params.id)) throw new HttpError(400, "Некорректный ID прогноза.");
  const forecast = await dbOne("ufc_forecasts", { select: "*", id: "eq." + req.params.id });
  if (!forecast) throw new HttpError(404, "Прогноз не найден.");
  const rawInitData = req.get("x-telegram-init-data") || "";
  const user = rawInitData ? verifyTelegramInitData(rawInitData) : null;
  const owner = Boolean(user && ADMIN_IDS.has(user.id));
  let purchased = false;
  if (Number(forecast.price_stars || 0) > 0 && user) {
    const purchase = await dbOne("ufc_forecast_purchases", {
      select: "id,status", forecast_id: "eq." + forecast.id,
      buyer_telegram_id: "eq." + user.id, status: "eq.paid"
    });
    purchased = Boolean(purchase);
  }
  if (forecast.status !== "published" && !owner && !purchased) throw new HttpError(404, "Прогноз не найден.");
  if (Number(forecast.price_stars || 0) > 0 && !owner && !purchased) {
    return res.json({
      locked: true,
      forecast: {
        id: forecast.id, title: forecast.title, price_stars: forecast.price_stars,
        teaser: forecast.teaser,
        status: forecast.status
      }
    });
  }
  res.json({
    locked: false, purchased, forecast: {
      id: forecast.id, fight_id: forecast.fight_id, title: forecast.title,
      prediction: forecast.prediction, winner_fighter_id: forecast.winner_fighter_id,
      method: forecast.method, confidence: forecast.confidence,
      price_stars: forecast.price_stars, teaser: forecast.teaser,
      analysis: forecast.analysis, result_status: forecast.result_status,
      status: forecast.status, published_at: forecast.published_at
    }
  });
}));

app.get("/api/my-forecasts", requireTelegram, asyncRoute(async (req, res) => {
  const purchases = await dbGet("ufc_forecast_purchases", {
    select: "id,forecast_id,forecast_title_snapshot,stars_amount,currency,paid_at,status",
    buyer_telegram_id: "eq." + req.telegramUser.id, status: "eq.paid",
    order: "paid_at.desc", limit: "200"
  });
  const items = [];
  for (const purchase of (Array.isArray(purchases) ? purchases : [])) {
    if (!purchase.forecast_id) continue;
    const forecast = await dbOne("ufc_forecasts", {
      select: "id,title,fight_id,prediction,winner_fighter_id,method,confidence,price_stars,teaser,analysis,result_status,status",
      id: "eq." + purchase.forecast_id
    });
    if (forecast) items.push({ purchase, forecast });
  }
  res.json(items);
}));

app.post("/api/forecasts/:id/invoice", requireTelegram, asyncRoute(async (req, res) => {
  if (!PAYMENTS_ENABLED || !PAYMENT_WEBHOOK_READY) throw new HttpError(503, "Платная система пока выключена или Telegram webhook ещё не готов.");
  if (!uuidOk(req.params.id)) throw new HttpError(400, "Некорректный ID прогноза.");
  const forecast = await dbOne("ufc_forecasts", {
    select: "id,title,price_stars,status", id: "eq." + req.params.id, status: "eq.published"
  });
  if (!forecast) throw new HttpError(404, "Прогноз не найден или снят с публикации.");
  const amount = Number(forecast.price_stars);
  if (!Number.isInteger(amount) || amount < 1 || amount > 100000) throw new HttpError(400, "У этого прогноза не задана корректная цена в Stars.");
  await dbInsert("ufc_users", {
    telegram_id: req.telegramUser.id, username: req.telegramUser.username,
    first_name: req.telegramUser.first_name, last_name: req.telegramUser.last_name,
    photo_url: req.telegramUser.photo_url, last_seen_at: new Date().toISOString()
  }, "resolution=merge-duplicates,return=representation");
  const existing = await dbOne("ufc_forecast_purchases", {
    select: "*", forecast_id: "eq." + forecast.id,
    buyer_telegram_id: "eq." + req.telegramUser.id, status: "in.(pending,checkout,paid)"
  });
  if (existing?.status === "paid") return res.json({ purchased: true });
  if (req.body?.terms_accepted !== true) throw new HttpError(400, "Перед покупкой подтвердите согласие с условиями цифрового доступа.");
  let purchase = existing;
  const termsAcceptedAt = new Date().toISOString();
  if (purchase && new Date(purchase.expires_at).getTime() <= Date.now()) {
    await dbPatch("ufc_forecast_purchases", { id: "eq." + purchase.id, status: "in.(pending,checkout)" }, { status: "expired", updated_at: new Date().toISOString() });
    purchase = null;
  } else if (purchase?.status === "checkout") {
    throw new HttpError(409, "Этот счёт уже проходит проверку оплаты. Подождите подтверждения или повторите попытку через 30 минут.");
  }
  if (!purchase) {
    purchase = await dbInsert("ufc_forecast_purchases", {
      invoice_payload: makeInvoicePayload(), forecast_id: forecast.id,
      forecast_title_snapshot: forecast.title, buyer_telegram_id: req.telegramUser.id,
      stars_amount: amount, currency: "XTR", status: "pending",
      terms_accepted_at: termsAcceptedAt, terms_version: FORECAST_TERMS_VERSION,
      expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString()
    });
  } else {
    await dbPatch("ufc_forecast_purchases", { id: "eq." + purchase.id, status: "eq.pending" }, {
      terms_accepted_at: termsAcceptedAt, terms_version: FORECAST_TERMS_VERSION,
      updated_at: termsAcceptedAt
    });
  }
  try {
    const invoiceUrl = await telegramApi("createInvoiceLink", {
      title: forecast.title.slice(0, 32),
      description: "Полный доступ к аналитическому прогнозу ROUND.",
      payload: purchase.invoice_payload,
      provider_token: "",
      currency: "XTR",
      prices: [{ label: "Прогноз ROUND", amount: purchase.stars_amount }]
    });
    res.json({ invoice_url: invoiceUrl, price_stars: purchase.stars_amount });
  } catch (error) {
    if (purchase.status === "pending") {
      try { await dbPatch("ufc_forecast_purchases", { id: "eq." + purchase.id, status: "eq.pending" }, { status: "expired", updated_at: new Date().toISOString() }); } catch {}
    }
    throw error;
  }
}));

app.post("/api/telegram/webhook", asyncRoute(async (req, res) => {
  if (!PAYMENTS_ENABLED || !PAYMENT_WEBHOOK_READY || !TELEGRAM_WEBHOOK_SECRET) throw new HttpError(503, "Telegram payment webhook is not enabled.");
  if (!sameSecret(req.get("x-telegram-bot-api-secret-token"), TELEGRAM_WEBHOOK_SECRET)) throw new HttpError(401, "Invalid webhook secret.");
  const update = req.body || {};
  if (update.pre_checkout_query) {
    const query = update.pre_checkout_query;
    const payload = String(query.invoice_payload || "");
    const purchase = await dbOne("ufc_forecast_purchases", { select: "*", invoice_payload: "eq." + payload });
    let reason = "";
    if (!purchase || purchase.status !== "pending" || new Date(purchase.expires_at).getTime() <= Date.now()) reason = "Счёт устарел или уже используется. Создайте новый.";
    else if (String(query.from?.id) !== String(purchase.buyer_telegram_id)) reason = "Этот счёт создан для другого пользователя.";
    else if (query.currency !== "XTR" || Number(query.total_amount) !== Number(purchase.stars_amount)) reason = "Сумма или валюта счёта не совпадает.";
    else {
      const current = purchase.forecast_id ? await dbOne("ufc_forecasts", { select: "id,status,price_stars", id: "eq." + purchase.forecast_id }) : null;
      if (!current || current.status !== "published" || Number(current.price_stars) !== Number(purchase.stars_amount)) reason = "Прогноз больше недоступен по этой цене.";
    }
    let checkoutClaimed = false;
    if (!reason && purchase) {
      const claimed = await dbPatch("ufc_forecast_purchases", {
        id: "eq." + purchase.id, status: "eq.pending"
      }, { status: "checkout", updated_at: new Date().toISOString() });
      checkoutClaimed = Boolean(claimed);
      if (!checkoutClaimed) reason = "Этот счёт уже используется. Создайте новый.";
    }
    try {
      await telegramApi("answerPreCheckoutQuery", {
        pre_checkout_query_id: query.id, ok: !reason,
        ...(reason ? { error_message: reason } : {})
      });
    } catch (error) {
      // A transport failure can happen after Telegram accepted the query.
      // Keep the lock in that case; it expires automatically with the invoice.
      if (checkoutClaimed && error instanceof HttpError) {
        try {
          await dbPatch("ufc_forecast_purchases", { id: "eq." + purchase.id, status: "eq.checkout" }, {
            status: "pending", updated_at: new Date().toISOString()
          });
        } catch {}
      }
      throw error;
    }
    return res.json({ ok: true });
  }

  const payment = update.message?.successful_payment;
  if (payment) {
    const buyerId = String(update.message.from?.id || "");
    const purchase = await dbOne("ufc_forecast_purchases", {
      select: "*", invoice_payload: "eq." + String(payment.invoice_payload || "")
    });
    if (!purchase) throw new HttpError(409, "Не найден счёт для подтверждённого платежа.");
    if (buyerId !== String(purchase.buyer_telegram_id) || payment.currency !== "XTR" || Number(payment.total_amount) !== Number(purchase.stars_amount)) {
      throw new HttpError(409, "Данные успешного платежа не совпадают со счётом.");
    }
    if (purchase.status === "paid") {
      if (purchase.telegram_payment_charge_id !== payment.telegram_payment_charge_id) throw new HttpError(409, "Конфликт повторного платежа.");
      return res.json({ ok: true, duplicate: true });
    }
    if (purchase.status !== "checkout") throw new HttpError(409, "Telegram не подтвердил начало оплаты для этого счёта.");
    const updated = await dbPatch("ufc_forecast_purchases", {
      id: "eq." + purchase.id, status: "eq.checkout"
    }, {
      status: "paid", telegram_payment_charge_id: payment.telegram_payment_charge_id,
      provider_payment_charge_id: payment.provider_payment_charge_id || null,
      paid_at: new Date().toISOString(), updated_at: new Date().toISOString()
    });
    if (!updated) {
      const latest = await dbOne("ufc_forecast_purchases", { select: "status,telegram_payment_charge_id", id: "eq." + purchase.id });
      if (latest?.status === "paid" && latest.telegram_payment_charge_id === payment.telegram_payment_charge_id) return res.json({ ok: true, duplicate: true });
      throw new HttpError(409, "Не удалось зафиксировать платёж.");
    }
    await audit("0", "forecast_payment_received", "forecast", purchase.forecast_id, {
      buyer_telegram_id: buyerId, stars_amount: purchase.stars_amount,
      telegram_payment_charge_id: payment.telegram_payment_charge_id
    });
    return res.json({ ok: true });
  }

  const message = update.message;
  const text = String(message?.text || "").trim();
  if (message?.from?.id && /^\/(paysupport|support)(?:@\w+)?(?:\s|$)/i.test(text)) {
    const supportText = "Запрос по оплате ROUND принят. Владелец уведомлён. Сохраните чек в Telegram и отправьте номер платежа, если потребуется уточнение.";
    await telegramApi("sendMessage", { chat_id: message.chat.id, text: supportText });
    for (const adminId of ADMIN_IDS) {
      try {
        await telegramApi("sendMessage", {
          chat_id: Number(adminId),
          text: "Запрос /paysupport от Telegram ID " + message.from.id + ". Сообщение: " + text.slice(0, 500)
        });
      } catch (error) { console.error("Could not notify payment support admin:", error.message); }
    }
    return res.json({ ok: true });
  }
  if (message?.from?.id && /^\/terms(?:@\w+)?(?:\s|$)/i.test(text)) {
    await telegramApi("sendMessage", {
      chat_id: message.chat.id,
      text: "ROUND предоставляет аналитические материалы о спортивных поединках. Прогнозы являются мнением автора, не гарантируют исход и не являются ставками или букмекерской услугой. Приём оплаты доступен только после включения владельцем и при соблюдении применимых правил."
    });
    return res.json({ ok: true });
  }
  res.json({ ok: true });
}));

app.get("/api/admin/tournaments", requireAdmin, asyncRoute(async (req, res) => {
  const rows = await dbGet("ufc_tournaments", { select: "*", order: "event_date.desc" });
  res.json(Array.isArray(rows) ? rows : []);
}));
app.get("/api/admin/tournaments/:id", requireAdmin, asyncRoute(async (req, res) => {
  if (!uuidOk(req.params.id)) throw new HttpError(400, "Некорректный ID турнира.");
  const result = await tournamentDetail(req.params.id, true);
  if (!result) throw new HttpError(404, "Турнир не найден.");
  const forecasts = await dbGet("ufc_forecasts", { select: "*", order: "created_at.desc", limit: "500" });
  const map = new Map();
  for (const item of (Array.isArray(forecasts) ? forecasts : [])) {
    if (!map.has(item.fight_id)) map.set(item.fight_id, []);
    map.get(item.fight_id).push(item);
  }
  result.fights = result.fights.map(f => ({ ...f, admin_forecasts: map.get(f.id) || [] }));
  res.json(result);
}));
app.post("/api/admin/tournaments", requireAdmin, asyncRoute(async (req, res) => {
  const body = req.body || {};
  let title = String(body.title || "").trim();
  if (title && !/^UFC\b/i.test(title)) title = "UFC " + title;
  const date = new Date(body.event_date);
  if (title.length < 2 || title.length > 140 || !Number.isFinite(date.getTime())) throw new HttpError(400, "Укажите название и корректную дату турнира.");
  const status = ["draft","published","finished","archived"].includes(body.status) ? body.status : "draft";
  const row = await dbInsert("ufc_tournaments", {
    title, slug: slugify(title) + "-" + date.toISOString().slice(0,10) + "-" + crypto.randomBytes(2).toString("hex"),
    event_date: date.toISOString(), venue: String(body.venue || "").slice(0,140) || null,
    location: String(body.location || "").slice(0,140) || null, description: String(body.description || "").slice(0,3000) || null,
    poster_url: body.poster_url || null, poster_path: body.poster_path || null, status, created_by: req.telegramUser.id
  });
  await audit(req.telegramUser.id, "tournament_created", "tournament", row.id, { title, status });
  res.status(201).json(row);
}));
app.delete("/api/admin/tournaments/:id", requireAdmin, asyncRoute(async (req, res) => {
  if (!uuidOk(req.params.id)) throw new HttpError(400, "Некорректный ID турнира.");
  const event = await dbOne("ufc_tournaments", { select: "id,title,status", id: "eq." + req.params.id });
  if (!event) throw new HttpError(404, "Турнир не найден.");
  const fights = await dbGet("ufc_fights", { select: "id", tournament_id: "eq." + event.id });
  const fightIds = (Array.isArray(fights) ? fights : []).map(x => x.id);
  let forecasts = [];
  if (fightIds.length) forecasts = await dbGet("ufc_forecasts", { select: "id,status", fight_id: "in.(" + fightIds.join(",") + ")" });
  const forecastIds = (Array.isArray(forecasts) ? forecasts : []).map(x => x.id);
  const purchases = forecastIds.length ? await dbGet("ufc_forecast_purchases", {
    select: "id,status,forecast_id", forecast_id: "in.(" + forecastIds.join(",") + ")", status: "eq.paid"
  }) : [];
  for (const f of (Array.isArray(forecasts) ? forecasts : [])) {
    await dbPatch("ufc_forecasts", { id: "eq." + f.id }, { status: "archived" });
  }
  if (Array.isArray(purchases) && purchases.length) {
    await dbPatch("ufc_tournaments", { id: "eq." + event.id }, { status: "archived", updated_at: new Date().toISOString() });
    await audit(req.telegramUser.id, "tournament_archived_with_sales", "tournament", event.id, { paid_purchases: purchases.length });
    return res.json({ archived: true, paid_purchases: purchases.length, message: "Турнир архивирован: в нём есть оплаченные прогнозы, доступ покупателей сохранён." });
  }
  if (forecastIds.length) {
    await dbPatch("ufc_forecast_purchases", { forecast_id: "in.(" + forecastIds.join(",") + ")", status: "eq.pending" }, { status: "expired", updated_at: new Date().toISOString() });
  }
  await supa(restPath("ufc_tournaments", { id: "eq." + event.id }), { method: "DELETE", headers: { Prefer: "return=representation" } });
  await audit(req.telegramUser.id, "tournament_deleted", "tournament", event.id, { title: event.title, fights: fightIds.length });
  res.json({ deleted: true });
}));

app.patch("/api/admin/tournaments/:id", requireAdmin, asyncRoute(async (req, res) => {
  if (!uuidOk(req.params.id)) throw new HttpError(400, "Некорректный ID турнира.");
  const body = req.body || {}, patch = {};
  if (body.title !== undefined) { let title = String(body.title).trim(); if (title && !/^UFC\b/i.test(title)) title = "UFC " + title; patch.title = title.slice(0,140); }
  if (body.event_date !== undefined) {
    const date = new Date(body.event_date);
    if (!Number.isFinite(date.getTime())) throw new HttpError(400, "Некорректная дата.");
    patch.event_date = date.toISOString();
  }
  for (const key of ["venue","location","description","poster_url","poster_path"]) if (body[key] !== undefined) patch[key] = body[key] || null;
  if (body.status !== undefined) {
    if (!["draft","published","finished","archived"].includes(body.status)) throw new HttpError(400, "Некорректный статус.");
    patch.status = body.status;
  }
  patch.updated_at = new Date().toISOString();
  const row = await dbPatch("ufc_tournaments", { id: "eq." + req.params.id }, patch);
  if (!row) throw new HttpError(404, "Турнир не найден.");
  await audit(req.telegramUser.id, "tournament_updated", "tournament", row.id, patch);
  res.json(row);
}));

app.get("/api/fighters", asyncRoute(async (req, res) => {
  const search = String(req.query.q || "").trim().replace(/[,*()."]/g, "").replace(/\s+/g, " ").slice(0, 100);
  const limit = Math.max(1, Math.min(250, Number.parseInt(req.query.limit, 10) || 250));
  const offset = Math.max(0, Number.parseInt(req.query.offset, 10) || 0);
  const params = { select: fighterCols, order: "full_name.asc", limit: String(limit), offset: String(offset) };
  if (search) {
    const pattern = "*" + search + "*";
    params.or = "(full_name.ilike." + pattern + ",nickname.ilike." + pattern +
      ",nationality.ilike." + pattern + ",city.ilike." + pattern +
      ",organization.ilike." + pattern + ",weight_class.ilike." + pattern + ")";
  }
  const rows = await dbGet("ufc_fighters", params);
  res.json(Array.isArray(rows) ? rows : []);
}));
app.get("/api/fighters/:id", asyncRoute(async (req, res) => {
  if (!uuidOk(req.params.id)) throw new HttpError(400, "Некорректный ID бойца.");
  const fighter = await dbOne("ufc_fighters", { select: fighterCols, id: "eq." + req.params.id });
  if (!fighter) throw new HttpError(404, "Боец не найден.");
  res.json(fighter);
}));

app.get("/api/admin/fighters", requireAdmin, asyncRoute(async (req, res) => {
  const search = String(req.query.q || "").trim().replace(/[,*()."]/g, "").replace(/\s+/g, " ").slice(0, 100);
  const params = { select: "*", order: "full_name.asc", limit: "500" };
  if (search) params.full_name = "ilike.*" + search + "*";
  const rows = await dbGet("ufc_fighters", params);
  res.json(Array.isArray(rows) ? rows : []);
}));
async function removeFighterPhoto(photoPath) {
  if (!photoPath || !String(photoPath).startsWith("fighters/")) return;
  try {
    requireDb();
    const headers = { apikey: SUPABASE_KEY };
    if (!SUPABASE_KEY.startsWith("sb_secret_")) headers.Authorization = "Bearer " + SUPABASE_KEY;
    const encoded = String(photoPath).split("/").map(encodeURIComponent).join("/");
    const response = await fetch(SUPABASE_URL + "/storage/v1/object/ufc-media/" + encoded, { method: "DELETE", headers });
    if (!response.ok && response.status !== 404) console.warn("Fighter photo cleanup failed:", response.status);
  } catch (error) {
    console.warn("Fighter photo cleanup failed:", error.message);
  }
}
app.post("/api/admin/fighters", requireAdmin, asyncRoute(async (req, res) => {
  const payload = normalizeFighterPayload(req.body || {});
  const row = await dbInsert("ufc_fighters", payload);
  await audit(req.telegramUser.id, "fighter_created", "fighter", row.id, { full_name: row.full_name });
  res.status(201).json(row);
}));
app.patch("/api/admin/fighters/:id", requireAdmin, asyncRoute(async (req, res) => {
  if (!uuidOk(req.params.id)) throw new HttpError(400, "Некорректный ID бойца.");
  const current = await dbOne("ufc_fighters", { select: fighterCols, id: "eq." + req.params.id });
  if (!current) throw new HttpError(404, "Боец не найден.");
  const body = req.body || {};
  const patch = normalizeFighterPayload(
    body.characteristics_text !== undefined ? body : { ...current, ...body }
  );
  patch.updated_at = new Date().toISOString();
  const row = await dbPatch("ufc_fighters", { id: "eq." + req.params.id }, patch);
  if (!row) throw new HttpError(404, "Боец не найден.");
  if (current.photo_path && current.photo_path !== row.photo_path) await removeFighterPhoto(current.photo_path);
  await audit(req.telegramUser.id, "fighter_updated", "fighter", row.id, { full_name: row.full_name });
  res.json(row);
}));
app.delete("/api/admin/fighters/:id", requireAdmin, asyncRoute(async (req, res) => {
  if (!uuidOk(req.params.id)) throw new HttpError(400, "Некорректный ID бойца.");
  const fighter = await dbOne("ufc_fighters", { select: "id,full_name,photo_path", id: "eq." + req.params.id });
  if (!fighter) throw new HttpError(404, "Боец не найден.");
  const [redFight, blueFight] = await Promise.all([
    dbOne("ufc_fights", { select: "id", red_fighter_id: "eq." + req.params.id }),
    dbOne("ufc_fights", { select: "id", blue_fighter_id: "eq." + req.params.id })
  ]);
  if (redFight || blueFight) {
    throw new HttpError(409, "Нельзя удалить бойца: он уже добавлен в карточку одного или нескольких турниров.");
  }
  await supa(restPath("ufc_fighters", { id: "eq." + req.params.id }), {
    method: "DELETE", headers: { Prefer: "return=representation" }
  });
  await removeFighterPhoto(fighter.photo_path);
  await audit(req.telegramUser.id, "fighter_deleted", "fighter", fighter.id, { full_name: fighter.full_name });
  res.status(204).end();
}));

app.post("/api/admin/upload", requireAdmin, asyncRoute(async (req, res) => {
  const body = req.body || {}, mime = String(body.mime_type || "");
  const extensions = { "image/png":"png", "image/webp":"webp", "image/jpeg":"jpg" };
  if (!extensions[mime]) throw new HttpError(400, "Поддерживаются PNG, WebP и JPEG.");
  const data = Buffer.from(String(body.data_base64 || "").replace(/^data:[^,]+,/, ""), "base64");
  if (!data.length || data.length > 10 * 1024 * 1024) throw new HttpError(400, "Файл пустой или больше 10 МБ.");
  await ensureBucket();
  const folder = body.scope === "tournament" ? "tournaments" : "fighters";
  const file = folder + "/" + crypto.randomUUID() + "." + extensions[mime];
  const encoded = file.split("/").map(encodeURIComponent).join("/");
  const uploaded = await fetch(SUPABASE_URL + "/storage/v1/object/ufc-media/" + encoded, {
    method: "POST",
    headers: {
      apikey: SUPABASE_KEY,
      ...(SUPABASE_KEY.startsWith("sb_secret_") ? {} : { Authorization: "Bearer " + SUPABASE_KEY }),
      "Content-Type": mime,
      "x-upsert": "false",
      "Cache-Control": "max-age=31536000"
    },
    body: data
  });
  if (!uploaded.ok) throw new HttpError(502, "Supabase Storage не принял изображение.");
  res.status(201).json({ path: file, url: SUPABASE_URL + "/storage/v1/object/public/ufc-media/" + encoded, size: data.length });
}));

app.get("/api/admin/fights/:id", requireAdmin, asyncRoute(async (req, res) => {
  if (!uuidOk(req.params.id)) throw new HttpError(400, "Некорректный ID боя.");
  const fight = await dbOne("ufc_fights", { select: fightCols, id: "eq." + req.params.id });
  if (!fight) throw new HttpError(404, "Бой не найден.");
  const event = await dbOne("ufc_tournaments", { select: "id,title,status,event_date", id: "eq." + fight.tournament_id });
  if (!event) throw new HttpError(404, "Турнир не найден.");
  const forecasts = await dbGet("ufc_forecasts", {
    select: "*", fight_id: "eq." + fight.id, order: "created_at.desc"
  });
  res.json({ ...fight, tournament: event, forecasts: Array.isArray(forecasts) ? forecasts : [] });
}));

app.post("/api/admin/fights", requireAdmin, asyncRoute(async (req, res) => {
  const body = req.body || {};
  if (![body.tournament_id,body.red_fighter_id,body.blue_fighter_id].every(uuidOk)) throw new HttpError(400, "Выберите турнир и двух бойцов.");
  if (body.red_fighter_id === body.blue_fighter_id) throw new HttpError(400, "В поединке должны быть два разных бойца.");
  const row = await dbInsert("ufc_fights", {
    tournament_id: body.tournament_id, red_fighter_id: body.red_fighter_id, blue_fighter_id: body.blue_fighter_id,
    card_order: Math.max(1,Math.min(99,Number.parseInt(body.card_order,10) || 1)),
    is_main_event: Boolean(body.is_main_event), weight_class: String(body.weight_class || "").slice(0,80) || null,
    rounds: Number(body.rounds) === 5 ? 5 : 3, status: "scheduled"
  });
  await audit(req.telegramUser.id, "fight_created", "fight", row.id, { tournament_id: row.tournament_id });
  res.status(201).json(row);
}));
app.patch("/api/admin/fights/:id", requireAdmin, asyncRoute(async (req, res) => {
  if (!uuidOk(req.params.id)) throw new HttpError(400, "Некорректный ID боя.");
  const body = req.body || {}, patch = {};
  if (body.card_order !== undefined) patch.card_order = Math.max(1,Math.min(99,Number.parseInt(body.card_order,10) || 1));
  if (body.weight_class !== undefined) patch.weight_class = String(body.weight_class || "").slice(0,80) || null;
  if (body.rounds !== undefined) patch.rounds = Number(body.rounds) === 5 ? 5 : 3;
  if (body.status !== undefined) {
    if (!["scheduled","live","completed","cancelled"].includes(body.status)) throw new HttpError(400, "Некорректный статус боя.");
    patch.status = body.status;
  }
  if (body.result_text !== undefined) patch.result_text = String(body.result_text || "").slice(0,240) || null;
  patch.updated_at = new Date().toISOString();
  const row = await dbPatch("ufc_fights", { id:"eq." + req.params.id }, patch);
  if (!row) throw new HttpError(404, "Бой не найден.");
  await audit(req.telegramUser.id, "fight_updated", "fight", row.id, patch);
  res.json(row);
}));

app.delete("/api/admin/fights/:id", requireAdmin, asyncRoute(async (req, res) => {
  if (!uuidOk(req.params.id)) throw new HttpError(400, "Некорректный ID боя.");
  const fight = await dbOne("ufc_fights", { select: "id,tournament_id,status", id: "eq." + req.params.id });
  if (!fight) throw new HttpError(404, "Бой не найден.");
  const forecasts = await dbGet("ufc_forecasts", { select: "id,status", fight_id: "eq." + fight.id });
  const ids = (Array.isArray(forecasts) ? forecasts : []).map(x => x.id);
  const purchases = ids.length ? await dbGet("ufc_forecast_purchases", {
    select: "id", forecast_id: "in.(" + ids.join(",") + ")", status: "eq.paid"
  }) : [];
  for (const f of (Array.isArray(forecasts) ? forecasts : [])) {
    await dbPatch("ufc_forecasts", { id: "eq." + f.id }, { status: "archived" });
  }
  if (Array.isArray(purchases) && purchases.length) {
    await dbPatch("ufc_fights", { id: "eq." + fight.id }, { status: "cancelled", updated_at: new Date().toISOString() });
    await audit(req.telegramUser.id, "fight_archived_with_sales", "fight", fight.id, { paid_purchases: purchases.length });
    return res.json({ archived: true, paid_purchases: purchases.length, message: "Бой отменён и архивирован: купленные прогнозы сохранены у покупателей." });
  }
  if (ids.length) {
    await dbPatch("ufc_forecast_purchases", { forecast_id: "in.(" + ids.join(",") + ")", status: "eq.pending" }, { status: "expired", updated_at: new Date().toISOString() });
  }
  await supa(restPath("ufc_fights", { id: "eq." + fight.id }), { method: "DELETE", headers: { Prefer: "return=representation" } });
  await audit(req.telegramUser.id, "fight_deleted", "fight", fight.id, { tournament_id: fight.tournament_id });
  res.json({ deleted: true });
}));

app.get("/api/admin/forecasts", requireAdmin, asyncRoute(async (req, res) => {
  const params = { select:"*", order:"created_at.desc", limit:"500" };
  if (req.query.fight_id && uuidOk(req.query.fight_id)) params.fight_id = "eq." + req.query.fight_id;
  const rows = await dbGet("ufc_forecasts", params);
  res.json(Array.isArray(rows) ? rows : []);
}));
app.post("/api/admin/forecasts", requireAdmin, asyncRoute(async (req, res) => {
  const body = req.body || {};
  if (!uuidOk(body.fight_id) || !uuidOk(body.winner_fighter_id)) throw new HttpError(400, "Выберите бой и победителя из двух участников.");
  const fight = await dbOne("ufc_fights", { select: "id,red_fighter_id,blue_fighter_id", id: "eq." + body.fight_id });
  if (!fight) throw new HttpError(404, "Бой не найден.");
  if (![fight.red_fighter_id, fight.blue_fighter_id].includes(body.winner_fighter_id)) throw new HttpError(400, "Победитель должен быть одним из двух бойцов выбранного боя.");
  const winner = await dbOne("ufc_fighters", { select: "id,full_name", id: "eq." + body.winner_fighter_id });
  if (!winner) throw new HttpError(404, "Профиль выбранного бойца не найден.");
  const title = String(body.title || "").trim(), analysis = String(body.analysis || "").trim();
  const price = Number(body.price_stars || 0), confidence = body.confidence === "" || body.confidence == null ? null : Number(body.confidence);
  if (title.length < 2 || title.length > 140 || analysis.length < 10) throw new HttpError(400, "Заполните заголовок и полный анализ (минимум 10 символов).");
  if (!Number.isInteger(price) || price < 0 || price > 100000) throw new HttpError(400, "Цена должна быть целым числом от 0 до 100 000 Stars.");
  if (confidence !== null && (!Number.isInteger(confidence) || confidence < 1 || confidence > 10)) throw new HttpError(400, "Уверенность должна быть от 1 до 10.");
  const status = body.status === "published" ? "published" : "draft";
  const row = await dbInsert("ufc_forecasts", {
    fight_id: fight.id, title: title.slice(0,140), prediction: winner.full_name,
    winner_fighter_id: winner.id, method: String(body.method || "").slice(0,140) || null,
    confidence, price_stars: price, price_rub: 0,
    teaser: String(body.teaser || "").slice(0,1000) || null, analysis, status,
    published_at: status === "published" ? new Date().toISOString() : null,
    created_by: req.telegramUser.id
  });
  await audit(req.telegramUser.id, "forecast_created", "forecast", row.id, { status, price_stars: price, winner_fighter_id: winner.id });
  res.status(201).json(row);
}));
app.delete("/api/admin/forecasts/:id", requireAdmin, asyncRoute(async (req, res) => {
  if (!uuidOk(req.params.id)) throw new HttpError(400, "Некорректный ID прогноза.");
  const forecast = await dbOne("ufc_forecasts", { select: "id,title,status", id: "eq." + req.params.id });
  if (!forecast) throw new HttpError(404, "Прогноз не найден.");
  const purchases = await dbGet("ufc_forecast_purchases", {
    select: "id", forecast_id: "eq." + forecast.id, status: "eq.paid"
  });
  await dbPatch("ufc_forecasts", { id: "eq." + forecast.id }, { status: "archived" });
  if (Array.isArray(purchases) && purchases.length) {
    await audit(req.telegramUser.id, "forecast_archived_with_sales", "forecast", forecast.id, { paid_purchases: purchases.length });
    return res.json({ archived: true, paid_purchases: purchases.length, message: "Прогноз архивирован: доступ покупателей сохранён." });
  }
  await dbPatch("ufc_forecast_purchases", { forecast_id: "eq." + forecast.id, status: "eq.pending" }, { status: "expired", updated_at: new Date().toISOString() });
  await supa(restPath("ufc_forecasts", { id: "eq." + forecast.id }), { method: "DELETE", headers: { Prefer: "return=representation" } });
  await audit(req.telegramUser.id, "forecast_deleted", "forecast", forecast.id, { title: forecast.title });
  res.json({ deleted: true });
}));

app.get("/api/admin/purchases", requireAdmin, asyncRoute(async (req, res) => {
  const rows = await dbGet("ufc_forecast_purchases", {
    select: "id,forecast_id,forecast_title_snapshot,buyer_telegram_id,stars_amount,currency,status,telegram_payment_charge_id,created_at,paid_at,refunded_at",
    order: "created_at.desc", limit: "500"
  });
  res.json(Array.isArray(rows) ? rows : []);
}));

app.post("/api/admin/purchases/:id/refund", requireAdmin, asyncRoute(async (req, res) => {
  if (!uuidOk(req.params.id)) throw new HttpError(400, "Некорректный ID покупки.");
  if (!PAYMENTS_ENABLED || !PAYMENT_WEBHOOK_READY) throw new HttpError(503, "Возвраты через Telegram пока выключены.");
  const purchase = await dbOne("ufc_forecast_purchases", { select: "*", id: "eq." + req.params.id });
  if (!purchase || purchase.status !== "paid" || !purchase.telegram_payment_charge_id) throw new HttpError(409, "Покупка не оплачена или уже возвращена.");
  await telegramApi("refundStarPayment", {
    user_id: Number(purchase.buyer_telegram_id),
    telegram_payment_charge_id: purchase.telegram_payment_charge_id
  });
  const updated = await dbPatch("ufc_forecast_purchases", {
    id: "eq." + purchase.id, status: "eq.paid"
  }, { status: "refunded", refunded_at: new Date().toISOString(), updated_at: new Date().toISOString() });
  await audit(req.telegramUser.id, "forecast_payment_refunded", "forecast", purchase.forecast_id, {
    purchase_id: purchase.id, stars_amount: purchase.stars_amount
  });
  res.json(updated || { refunded: true });
}));

app.patch("/api/admin/forecasts/:id/result", requireAdmin, asyncRoute(async (req, res) => {
  if (!uuidOk(req.params.id)) throw new HttpError(400, "Некорректный ID прогноза.");
  const result = String(req.body?.result_status || "");
  if (!["win","loss","void"].includes(result)) throw new HttpError(400, "Выберите WIN, LOSS или VOID.");
  const row = await dbPatch("ufc_forecasts", { id:"eq." + req.params.id, status:"eq.published", result_status:"eq.pending" }, { result_status: result });
  if (!row) throw new HttpError(409, "Результат уже установлен или прогноз не опубликован. Изменять результат нельзя.");
  await audit(req.telegramUser.id, "forecast_result_confirmed", "forecast", row.id, { result_status: result });
  res.json(row);
}));
app.get("/api/admin/audit", requireAdmin, asyncRoute(async (req, res) => {
  const rows = await dbGet("ufc_admin_audit", { select:"*", order:"created_at.desc", limit:"100" });
  res.json(Array.isArray(rows) ? rows : []);
}));

app.use((error, req, res, next) => {
  const status = Number(error.status) || 500;
  if (status >= 500) console.error("ROUND API error:", error);
  const message = status >= 500 && !(error instanceof HttpError) ? "Ошибка сервера. Проверьте настройки Render и Supabase." : error.message;
  res.status(status).json({ error: message || "Ошибка запроса.", ...(error.code ? { code: error.code } : {}) });
});

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  app.listen(PORT, "0.0.0.0", () => {
    console.log("ROUND UFC Mini App listening on " + PORT);
    void configureTelegramWebhook();
  });
}
export { app, verifyTelegramInitData, parseFighterCharacteristics, normalizeFighterPayload, slugify, isTelegramChannelMember };
