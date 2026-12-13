import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../public");
const ENV_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.env");

try {
  const env = await fs.readFile(ENV_FILE, "utf8");
  for (const line of env.split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (match && process.env[match[1]] === undefined) {
      process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2");
    }
  }
} catch {}

const PORT = Number(process.env.PORT || 3000);
const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || "";
const WEBHOOK_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET || "";
const APP_URL = (process.env.TELEGRAM_WEBAPP_URL || process.env.PUBLIC_BASE_URL || "").replace(/\/+$/, "");
const DATABASE_READY = Boolean(SUPABASE_URL && SUPABASE_KEY);

const DEMO_OFFERS = [
  {
    id: "demo-popularity",
    category: "popularity",
    title: "1 000 популярности PUBG Mobile",
    quantity: 1000,
    price_rub: 120,
    description: "Демонстрационное предложение. Здесь будет описание условий, сроков и способа выполнения заказа.",
    delivery_minutes: 30,
    seller: { first_name: "Демо-продавец", username: null, rating: 0, rating_count: 0 },
    created_at: "2026-12-14T00:00:00.000Z",
    demo: true
  },
  {
    id: "demo-boost",
    category: "boost",
    title: "Буст в PUBG Mobile",
    quantity: 1,
    price_rub: 500,
    description: "Демонстрационная карточка. Реальные предложения публикуют продавцы после подключения базы данных.",
    delivery_minutes: 120,
    seller: { first_name: "Демо-продавец", username: null, rating: 0, rating_count: 0 },
    created_at: "2026-12-14T00:00:00.000Z",
    demo: true
  },
  {
    id: "demo-service",
    category: "services",
    title: "Игровая помощь и сопровождение",
    quantity: 1,
    price_rub: 250,
    description: "Пример карточки услуги. Не является реальным предложением или подтверждённой ценой.",
    delivery_minutes: 60,
    seller: { first_name: "Демо-продавец", username: null, rating: 0, rating_count: 0 },
    created_at: "2026-12-14T00:00:00.000Z",
    demo: true
  }
];

function sendJson(res, status, data, headers = {}) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...headers
  });
  res.end(JSON.stringify(data));
}

function sendText(res, status, value, type = "text/plain; charset=utf-8") {
  res.writeHead(status, { "Content-Type": type, "X-Content-Type-Options": "nosniff" });
  res.end(value);
}

async function readBody(req) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 16000) throw new Error("BODY_TOO_LARGE");
  }
  try {
    const value=raw?JSON.parse(raw):{};
    if(!value||typeof value!=="object"||Array.isArray(value)) throw new Error("INVALID_JSON");
    return value;
  } catch {
    throw new Error("INVALID_JSON");
  }
}

async function db(resource, method = "GET", payload) {
  if (!DATABASE_READY) throw new Error("DATABASE_NOT_CONFIGURED");
  const response = await fetch(SUPABASE_URL + "/rest/v1/" + resource, {
    method,
    signal: AbortSignal.timeout(10000),
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: "Bearer " + SUPABASE_KEY,
      "Content-Type": "application/json",
      Prefer: "return=representation"
    },
    body: payload === undefined ? undefined : JSON.stringify(payload)
  });
  const raw = await response.text();
  let data = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
  if (!response.ok) {
    const message = data && (data.message || data.error || data.hint);
    throw new Error(message || "DATABASE_REQUEST_FAILED");
  }
  return data;
}

function telegramUser(initData) {
  try {
    if (!BOT_TOKEN || !initData) return null;
    const params = new URLSearchParams(initData);
    const received = params.get("hash");
    const authDate = Number(params.get("auth_date"));
    const now = Math.floor(Date.now() / 1000);
    if (!received || !Number.isFinite(authDate) || authDate > now + 60 || now - authDate > 86400) return null;

    const checkString = [...params.entries()]
      .filter(([key]) => key !== "hash")
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => key + "=" + value)
      .join("\n");
    const secret = crypto.createHmac("sha256", "WebAppData").update(BOT_TOKEN).digest();
    const expected = crypto.createHmac("sha256", secret).update(checkString).digest("hex");
    const receivedBuffer = Buffer.from(received, "hex");
    const expectedBuffer = Buffer.from(expected, "hex");
    if (receivedBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(receivedBuffer, expectedBuffer)) return null;

    const account = JSON.parse(params.get("user") || "null");
    return account && Number.isSafeInteger(Number(account.id)) ? account : null;
  } catch {
    return null;
  }
}

function authenticated(req, res) {
  const account = telegramUser(req.headers["x-telegram-init-data"]);
  if (!account) {
    sendJson(res, 401, {
      error: "TELEGRAM_AUTH_REQUIRED",
      message: "Откройте площадку через Telegram Mini App, чтобы заказывать и размещать предложения."
    });
    return null;
  }
  return account;
}

async function ensureProfile(account) {
  return db("rpc/pubg_register_profile", "POST", {
    p_telegram_id: Number(account.id),
    p_username: account.username || null,
    p_first_name: account.first_name || "Игрок"
  });
}

async function handleTelegramUpdate(update) {
  const message = update && update.message;
  if (!message || !message.chat || !message.text) return;
  const command = message.text.trim().split(/\s+/)[0].split("@")[0];
  if (command !== "/start" && command !== "/help") return;
  const payload = {
    chat_id: message.chat.id,
    text: "Добро пожаловать в DROPZONE — маркетплейс услуг PUBG Mobile. Здесь можно найти предложение, оставить заявку или разместить своё."
  };
  if (APP_URL) {
    payload.reply_markup = {
      inline_keyboard: [[{ text: "Открыть DROPZONE", web_app: { url: APP_URL } }]]
    };
  }
  await fetch("https://api.telegram.org/bot" + BOT_TOKEN + "/sendMessage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
}

async function notifyTelegram(chatId, message) {
  if (!BOT_TOKEN || !chatId) return;
  try {
    await fetch("https://api.telegram.org/bot" + BOT_TOKEN + "/sendMessage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text: message })
    });
  } catch (error) {
    console.error("Telegram notification failed:", error.message);
  }
}

function validUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ""));
}

function validateOffer(input) {
  const title = String(input.title || "").trim();
  const description = String(input.description || "").trim();
  const category = String(input.category || "");
  const quantity = Number(input.quantity);
  const price = Number(input.priceRub);
  const delivery = Number(input.deliveryMinutes || 60);
  if (title.length < 5 || title.length > 70) throw new Error("Название должно содержать от 5 до 70 символов.");
  if (!["popularity", "boost", "services"].includes(category)) throw new Error("Выберите категорию предложения.");
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000000) throw new Error("Укажите корректное количество.");
  if (!Number.isInteger(price) || price < 1 || price > 1000000) throw new Error("Цена должна быть от 1 до 1 000 000 ₽.");
  if (description.length < 15 || description.length > 700) throw new Error("Описание должно содержать от 15 до 700 символов.");
  if (!Number.isInteger(delivery) || delivery < 1 || delivery > 10080) throw new Error("Укажите срок выполнения от 1 минуты до 7 дней.");
  return { title, description, category, quantity, price, delivery };
}


const ADMIN_IDS = new Set(String(process.env.ADMIN_TELEGRAM_IDS || "").split(",").map(x => x.trim()).filter(Boolean));
const rateBuckets = new Map();
function isAdmin(account) { return Boolean(account && ADMIN_IDS.has(String(account.id))); }
function validTelegramId(value) { const n = Number(value); return Number.isSafeInteger(n) && n > 0; }
function rateLimit(req, res) {
  const now = Date.now(), ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "unknown").split(",")[0].trim();
  let bucket = rateBuckets.get(ip);
  if (!bucket || now - bucket.start > 60000) bucket = { start:now, count:0 };
  bucket.count++; rateBuckets.set(ip, bucket);
  if (rateBuckets.size > 3000) for (const [key,value] of rateBuckets) if (now-value.start>60000) rateBuckets.delete(key);
  if (bucket.count > 90) { sendJson(res,429,{error:"RATE_LIMITED",message:"Слишком много запросов. Попробуйте через минуту."},{"Retry-After":"60"}); return false; }
  return true;
}
async function sellerStats(telegramId) {
  const id=encodeURIComponent(telegramId);
  const [offers,orders]=await Promise.all([
    db("pubg_offers?select=id,is_active&seller_id=eq."+id+"&limit=1000"),
    db("pubg_orders?select=id,status&seller_id=eq."+id+"&limit=2000")
  ]);
  const completed=(orders||[]).filter(x=>x.status==="completed").length;
  return {activeOffers:(offers||[]).filter(x=>x.is_active).length,totalOrders:(orders||[]).length,completedOrders:completed,completionRate:orders&&orders.length?Math.round(completed/orders.length*100):0};
}
async function marketRoute(req, res, url) {
  const pathName = url.pathname;

  if (pathName === "/api/market/offers" && req.method === "GET") {
    if (!DATABASE_READY) return sendJson(res, 200, { offers: DEMO_OFFERS, demo: true, databaseConfigured: false });
    const offers = await db(
      "pubg_offers?select=*,seller:pubg_profiles!pubg_offers_seller_id_fkey(telegram_id,username,first_name,rating,rating_count,is_verified)&is_active=eq.true&order=created_at.desc&limit=100"
    );
    return sendJson(res, 200, { offers: offers || [], demo: false, databaseConfigured: true });
  }

  const reviewsMatch = pathName.match(/^\/api\/market\/offers\/([0-9a-f-]+)\/reviews$/i);
  if (reviewsMatch && req.method === "GET") {
    if (!validUuid(reviewsMatch[1])) return sendJson(res, 400, { error: "INVALID_ID" });
    if (!DATABASE_READY) return sendJson(res, 200, { reviews: [] });
    const reviews = await db(
      "pubg_reviews?select=rating,comment,created_at,buyer:pubg_profiles!pubg_reviews_buyer_id_fkey(first_name,username)&offer_id=eq." +
      encodeURIComponent(reviewsMatch[1]) + "&order=created_at.desc&limit=20"
    );
    return sendJson(res, 200, { reviews: reviews || [] });
  }

  const sellerMatch=pathName.match(/^\/api\/market\/sellers\/([0-9]+)$/);
  if(sellerMatch&&req.method==="GET"){
    const sellerId=Number(sellerMatch[1]);
    if(!validTelegramId(sellerId)) return sendJson(res,400,{error:"INVALID_SELLER"});
    const profiles=await db("pubg_profiles?select=telegram_id,username,first_name,rating,rating_count,is_verified,created_at&telegram_id=eq."+encodeURIComponent(sellerId)+"&limit=1");
    if(!profiles.length) return sendJson(res,404,{error:"SELLER_NOT_FOUND"});
    const [stats,reviews,offers]=await Promise.all([
      sellerStats(sellerId),
      db("pubg_reviews?select=rating,comment,created_at,buyer:pubg_profiles!pubg_reviews_buyer_id_fkey(first_name)&seller_id=eq."+encodeURIComponent(sellerId)+"&order=created_at.desc&limit=10"),
      db("pubg_offers?select=id,title,category,price_rub,delivery_minutes&seller_id=eq."+encodeURIComponent(sellerId)+"&is_active=eq.true&order=created_at.desc&limit=10")
    ]);
    return sendJson(res,200,{profile:profiles[0],stats,reviews:reviews||[],offers:offers||[]});
  }

  const account = authenticated(req, res);
  if (!account) return;
  if (!DATABASE_READY) return sendJson(res, 503, { error: "DATABASE_NOT_CONFIGURED", message: "Для заказов и публикаций нужно подключить Supabase." });

  if (pathName === "/api/market/me" && req.method === "GET") {
    const profile=await ensureProfile(account);
    return sendJson(res,200,{profile,stats:await sellerStats(account.id),isAdmin:isAdmin(account)});
  }
  if (pathName === "/api/market/favorites" && req.method === "GET") {
    const rows=await db("pubg_favorites?select=offer_id&user_id=eq."+encodeURIComponent(account.id)+"&order=created_at.desc&limit=500");
    return sendJson(res,200,{favorites:(rows||[]).map(x=>x.offer_id)});
  }
  if (pathName === "/api/market/favorites" && req.method === "POST") {
    const input=await readBody(req);
    if(!input||!validUuid(input.offerId)) return sendJson(res,400,{error:"INVALID_OFFER"});
    await ensureProfile(account);
    const q="pubg_favorites?select=offer_id&user_id=eq."+encodeURIComponent(account.id)+"&offer_id=eq."+encodeURIComponent(input.offerId)+"&limit=1";
    if(!(await db(q)).length) await db("pubg_favorites","POST",{user_id:Number(account.id),offer_id:input.offerId});
    return sendJson(res,200,{saved:true});
  }
  const favoriteMatch=pathName.match(/^\/api\/market\/favorites\/([0-9a-f-]+)$/i);
  if(favoriteMatch&&req.method==="DELETE"){
    if(!validUuid(favoriteMatch[1])) return sendJson(res,400,{error:"INVALID_OFFER"});
    await db("pubg_favorites?user_id=eq."+encodeURIComponent(account.id)+"&offer_id=eq."+encodeURIComponent(favoriteMatch[1]),"DELETE");
    return sendJson(res,200,{saved:false});
  }
  if(pathName==="/api/market/seller/stats"&&req.method==="GET") return sendJson(res,200,{stats:await sellerStats(account.id)});

  if(pathName==="/api/market/reports"&&req.method==="POST"){
    const input=await readBody(req), reasons=["fraud","fake","prohibited","account_access","other"];
    if(!input||!reasons.includes(input.reason)) return sendJson(res,400,{error:"INVALID_REPORT_REASON"});
    if(!validUuid(input.offerId)&&!validTelegramId(input.sellerId)) return sendJson(res,400,{error:"REPORT_TARGET_REQUIRED"});
    await ensureProfile(account);
    const details=String(input.details||"").trim();
    if(details.length>500) return sendJson(res,400,{error:"REPORT_TOO_LONG"});
    const rows=await db("pubg_reports","POST",{reporter_id:Number(account.id),offer_id:validUuid(input.offerId)?input.offerId:null,reported_seller_id:validTelegramId(input.sellerId)?Number(input.sellerId):null,reason:input.reason,details});
    return sendJson(res,201,{report:rows[0]});
  }
  if(pathName.startsWith("/api/market/admin/")){
    if(!isAdmin(account)) return sendJson(res,403,{error:"ADMIN_REQUIRED",message:"Нет доступа к модерации."});
    if(pathName==="/api/market/admin/reports"&&req.method==="GET"){
      const rows=await db("pubg_reports?select=*,offer:pubg_offers(title),reporter:pubg_profiles!pubg_reports_reporter_id_fkey(first_name,username),seller:pubg_profiles!pubg_reports_reported_seller_id_fkey(telegram_id,first_name,username)&order=created_at.desc&limit=100");
      return sendJson(res,200,{reports:rows||[]});
    }
    const reportMatch=pathName.match(/^\/api\/market\/admin\/reports\/([0-9a-f-]+)$/i);
    if(reportMatch&&req.method==="PATCH"){
      if(!validUuid(reportMatch[1])) return sendJson(res,400,{error:"INVALID_ID"});
      const input=await readBody(req);
      if(!["reviewed","actioned","dismissed"].includes(input.status)) return sendJson(res,400,{error:"INVALID_REPORT_STATUS"});
      const rows=await db("pubg_reports?id=eq."+encodeURIComponent(reportMatch[1]),"PATCH",{status:input.status,reviewed_at:new Date().toISOString(),reviewed_by:Number(account.id)});
      if(!rows.length) return sendJson(res,404,{error:"REPORT_NOT_FOUND"});
      return sendJson(res,200,{report:rows[0]});
    }
    const adminOfferMatch=pathName.match(/^\/api\/market\/admin\/offers\/([0-9a-f-]+)$/i);
    if(adminOfferMatch&&req.method==="PATCH"){
      if(!validUuid(adminOfferMatch[1])) return sendJson(res,400,{error:"INVALID_ID"});
      const input=await readBody(req);
      if(!input||typeof input.isActive!=="boolean") return sendJson(res,400,{error:"INVALID_STATUS"});
      const rows=await db("pubg_offers?id=eq."+encodeURIComponent(adminOfferMatch[1]),"PATCH",{is_active:input.isActive,updated_at:new Date().toISOString()});
      if(!rows.length) return sendJson(res,404,{error:"OFFER_NOT_FOUND"});
      return sendJson(res,200,{offer:rows[0]});
    }
    const verifyMatch=pathName.match(/^\/api\/market\/admin\/sellers\/([0-9]+)\/verification$/);
    if(verifyMatch&&req.method==="PATCH"){
      const input=await readBody(req), sellerId=Number(verifyMatch[1]);
      if(!validTelegramId(sellerId)||!input||typeof input.verified!=="boolean") return sendJson(res,400,{error:"INVALID_STATUS"});
      const rows=await db("pubg_profiles?telegram_id=eq."+encodeURIComponent(sellerId),"PATCH",{is_verified:input.verified,updated_at:new Date().toISOString()});
      if(!rows.length) return sendJson(res,404,{error:"SELLER_NOT_FOUND"});
      return sendJson(res,200,{profile:rows[0]});
    }
    return sendJson(res,404,{error:"NOT_FOUND"});
  }

  if (pathName === "/api/market/offers" && req.method === "POST") {
    const input = validateOffer(await readBody(req));
    await ensureProfile(account);
    const rows = await db("pubg_offers?seller_id=eq." + encodeURIComponent(account.id) + "&is_active=eq.true&select=id");
    if (rows.length >= 20) return sendJson(res, 400, { error: "OFFER_LIMIT", message: "Можно одновременно разместить не более 20 активных предложений." });
    const created = await db("pubg_offers", "POST", {
      seller_id: Number(account.id),
      category: input.category,
      title: input.title,
      quantity: input.quantity,
      price_rub: input.price,
      description: input.description,
      delivery_minutes: input.delivery,
      is_active: true
    });
    return sendJson(res, 201, { offer: created[0] });
  }

  const offerMatch = pathName.match(/^\/api\/market\/offers\/([0-9a-f-]+)$/i);
  if (offerMatch && req.method === "PATCH") {
    if (!validUuid(offerMatch[1])) return sendJson(res, 400, { error: "INVALID_ID" });
    const input = await readBody(req);
    if (typeof input.isActive !== "boolean") return sendJson(res, 400, { error: "INVALID_STATUS" });
    const updated = await db(
      "pubg_offers?id=eq." + encodeURIComponent(offerMatch[1]) + "&seller_id=eq." + encodeURIComponent(account.id),
      "PATCH",
      { is_active: input.isActive, updated_at: new Date().toISOString() }
    );
    if (!updated.length) return sendJson(res, 404, { error: "OFFER_NOT_FOUND" });
    return sendJson(res, 200, { offer: updated[0] });
  }

  if (pathName === "/api/market/my-offers" && req.method === "GET") {
    const offers = await db(
      "pubg_offers?select=*,seller:pubg_profiles!pubg_offers_seller_id_fkey(telegram_id,username,first_name,rating,rating_count)&seller_id=eq." +
      encodeURIComponent(account.id) + "&order=created_at.desc&limit=100"
    );
    return sendJson(res, 200, { offers: offers || [] });
  }

  if (pathName === "/api/market/orders" && req.method === "GET") {
    const id = encodeURIComponent(account.id);
    const select = "select=*,offer:pubg_offers(title,category,quantity,price_rub),buyer:pubg_profiles!pubg_orders_buyer_id_fkey(telegram_id,username,first_name),seller:pubg_profiles!pubg_orders_seller_id_fkey(telegram_id,username,first_name),review:pubg_reviews!pubg_reviews_order_id_fkey(id),events:pubg_order_events(status,note,created_at,actor_id)&events.order=created_at.asc";
    const [buyerOrders, sellerOrders] = await Promise.all([
      db("pubg_orders?" + select + "&buyer_id=eq." + id + "&order=created_at.desc&limit=50"),
      db("pubg_orders?" + select + "&seller_id=eq." + id + "&order=created_at.desc&limit=50")
    ]);
    const all = new Map();
    for (const order of [...buyerOrders, ...sellerOrders]) all.set(order.id, order);
    return sendJson(res, 200, { orders: [...all.values()].sort((a, b) => b.created_at.localeCompare(a.created_at)) });
  }

  if (pathName === "/api/market/orders" && req.method === "POST") {
    const input = await readBody(req);
    if (!validUuid(input.offerId)) return sendJson(res, 400, { error: "INVALID_OFFER" });
    await ensureProfile(account);
    const created = await db("rpc/pubg_create_order", "POST", {
      p_buyer_id: Number(account.id),
      p_offer_id: input.offerId
    });
    const order = created && created.order ? created.order : created;
    if (order && order.seller_id) {
      await notifyTelegram(order.seller_id, "Новая заявка на PUBG Mobile Market.\n" + (order.title || "Предложение") + "\nОткройте площадку и перейдите в раздел «Заказы».");
    }
    return sendJson(res, 201, { order });
  }

  const actionMatch = pathName.match(/^\/api\/market\/orders\/([0-9a-f-]+)\/action$/i);
  if (actionMatch && req.method === "POST") {
    if (!validUuid(actionMatch[1])) return sendJson(res, 400, { error: "INVALID_ID" });
    const input = await readBody(req);
    const updated = await db("rpc/pubg_transition_order", "POST", {
      p_user_id: Number(account.id),
      p_order_id: actionMatch[1],
      p_action: String(input.action || "")
    });
    const order = updated && updated.order ? updated.order : updated;
    if (order && order.buyer_id && order.seller_id) {
      const recipient = Number(account.id) === Number(order.buyer_id) ? order.seller_id : order.buyer_id;
      await notifyTelegram(recipient, "Статус заказа PUBG Mobile Market изменён: " + String(order.status || "обновлён") + ". Откройте раздел «Заказы».");
    }
    return sendJson(res, 200, { order });
  }

  const reviewMatch = pathName.match(/^\/api\/market\/orders\/([0-9a-f-]+)\/review$/i);
  if (reviewMatch && req.method === "POST") {
    if (!validUuid(reviewMatch[1])) return sendJson(res, 400, { error: "INVALID_ID" });
    const input = await readBody(req);
    const rating = Number(input.rating);
    const comment = String(input.comment || "").trim();
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return sendJson(res, 400, { error: "INVALID_RATING" });
    if (comment.length > 500) return sendJson(res, 400, { error: "REVIEW_TOO_LONG" });
    const review = await db("rpc/pubg_submit_review", "POST", {
      p_buyer_id: Number(account.id),
      p_order_id: reviewMatch[1],
      p_rating: rating,
      p_comment: comment
    });
    return sendJson(res, 201, { review });
  }

  return sendJson(res, 404, { error: "NOT_FOUND" });
}

function mime(file) {
  const extension = path.extname(file).toLowerCase();
  return ({
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".ico": "image/x-icon"
  })[extension] || "application/octet-stream";
}

async function staticRoute(req, res, pathname) {
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { return sendText(res, 400, "Bad path."); }
  const relative = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
  const target = path.resolve(ROOT, relative);
  if (!target.startsWith(ROOT + path.sep) && target !== path.join(ROOT, "index.html")) return sendText(res, 403, "Forbidden.");
  let file = target;
  try {
    const stat = await fs.stat(file);
    if (!stat.isFile()) throw new Error("NOT_FILE");
  } catch {
    if (path.extname(decoded)) return sendText(res, 404, "Not found.");
    file = path.join(ROOT, "index.html");
  }
  const body = await fs.readFile(file);
  res.writeHead(200, {
    "Content-Type": mime(file),
    "Cache-Control":"no-cache",
    "X-Content-Type-Options":"nosniff",
    "Referrer-Policy":"strict-origin-when-cross-origin",
    "Content-Security-Policy":"default-src 'self'; script-src 'self' https://telegram.org; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self' https://api.telegram.org; frame-ancestors https://web.telegram.org https://*.telegram.org"
  });
  res.end(body);
}

async function route(req, res) {
  const url = new URL(req.url, "http://localhost");
  if(url.pathname==="/api/health"&&req.method==="GET") return sendJson(res,200,{ok:true,service:"dropzone"});
  if (url.pathname === "/telegram/webhook" && req.method === "POST") {
    if (!BOT_TOKEN || !WEBHOOK_SECRET) return sendJson(res,503,{error:"WEBHOOK_NOT_CONFIGURED"});
    if (req.headers["x-telegram-bot-api-secret-token"] !== WEBHOOK_SECRET) {
      return sendJson(res, 401, { error: "INVALID_WEBHOOK_SECRET" });
    }
    const update = await readBody(req);
    try {
      await handleTelegramUpdate(update);
    } catch (error) {
      console.error("Telegram update failed:", error.message);
    }
    return sendJson(res, 200, { ok: true });
  }
  if(url.pathname.startsWith("/api/market/")) { if(!rateLimit(req,res)) return; return marketRoute(req,res,url); }
  if(req.method!=="GET"&&req.method!=="HEAD") return sendJson(res,405,{error:"METHOD_NOT_ALLOWED"},{Allow:"GET, HEAD"});
  return staticRoute(req,res,url.pathname);
}

http.createServer((req, res) => {
  Promise.resolve(route(req, res)).catch(error => {
    console.error("Request failed:", error.message);
    if (res.headersSent) return res.end();
    let status = 500;
    if (error.message === "DATABASE_NOT_CONFIGURED") status = 503;
    else if (error.message === "INVALID_JSON" || error.message === "BODY_TOO_LARGE") status = 400;
    else if (error.message.includes("NOT_FOUND")) status = 404;
    else if (error.message.includes("INVALID_ORDER_TRANSITION") || error.message.includes("ORDER_") || error.message.includes("SELF_ORDER")) status = 409;
    else if (error.message.includes("INVALID_") || error.message.includes("must") || error.message.includes("должно") || error.message.includes("Укажите") || error.message.includes("Выберите")) status = 400;
    const message=status>=500?"Не удалось выполнить запрос. Попробуйте позже.":error.message;
    sendJson(res,status,{error:status>=500?"INTERNAL_ERROR":error.message,message});
  });
}).listen(PORT, () => {
  console.log("PUBG Mobile Market listening on port " + PORT);
  console.log("Database configured: " + DATABASE_READY + "; Telegram configured: " + Boolean(BOT_TOKEN));
});
