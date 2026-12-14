const telegramRuntime = window.DropzoneTelegram || null;
const telegramContext = telegramRuntime
  ? telegramRuntime.initialize()
  : { sdkAvailable:false, platform:"unknown", version:"", hasLaunchParams:false, hasInitData:false, initData:"", isMiniAppContext:false, mode:"browser" };
const tg = telegramRuntime ? telegramRuntime.getWebApp() : (window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null);
const root = document.getElementById("app");
const state = {
  view: "market",
  category: "all",
  query: "",
  offers: [],
  myOffers: [],
  orders: [],
  favorites: [],
  compareIds: [],
  sort: "newest",
  isAdmin: false,
  sellerStats: null,
  adminReports: [],
  user: null,
  profile: null,
  telegram: {
    status: telegramContext.hasInitData ? "validating" : telegramContext.isMiniAppContext ? "telegram_without_init_data" : "browser",
    authenticated: false,
    isMiniAppContext: Boolean(telegramContext.isMiniAppContext),
    sdkAvailable: Boolean(telegramContext.sdkAvailable),
    hasInitData: Boolean(telegramContext.hasInitData),
    platform: telegramContext.platform || "unknown",
    version: telegramContext.version || "",
    reason: null
  },
  demo: false,
  loading: true,
  selectedOffer: null,
  reviewOrder: null,
  rating: 5
};

const categories = {
  all: "Все предложения",
  popularity: "Популярность",
  boost: "Буст",
  services: "Услуги"
};
const categoryNames = { popularity: "Популярность", boost: "Буст", services: "Услуги" };
const statusNames = { pending: "Ожидает ответа", accepted: "Принят продавцом", delivered: "Ожидает подтверждения", completed: "Завершён", cancelled: "Отменён" };
const $ = (selector, scope = document) => scope.querySelector(selector);
const money = value => Number(value || 0).toLocaleString("ru-RU") + " ₽";
const number = value => Number(value || 0).toLocaleString("ru-RU");
const escapeHtml = value => String(value == null ? "" : value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
const formatQuantity = offer => {
  const count = number(offer.quantity);
  if (offer.category === "popularity") return count + " популярности";
  if (offer.category === "boost") return "1 услуга";
  return count + (Number(offer.quantity) === 1 ? " услуга" : " услуг");
};
const formatDelivery = mins => {
  const n = Number(mins || 0);
  if (n < 60) return n + " мин.";
  if (n % 60 === 0 && n < 1440) return (n / 60) + " ч.";
  if (n % 1440 === 0) return (n / 1440) + " дн.";
  return Math.floor(n / 60) + " ч.";
};

async function api(url, options = {}) {
  const headers = { "Content-Type": "application/json" };
  const currentInitData = telegramRuntime ? telegramRuntime.getInitData() : "";
  if (currentInitData) headers["X-Telegram-Init-Data"] = currentInitData;
  const response = await fetch(url, { ...options, headers: { ...headers, ...(options.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.message || data.error || "Не удалось выполнить запрос.");
    error.code = data.error || "REQUEST_FAILED";
    error.status = response.status;
    if (String(error.code).startsWith("TELEGRAM_")) {
      state.telegram.authenticated = false;
      state.telegram.reason = data.reason || error.code.replace(/^TELEGRAM_/, "");
      state.telegram.status = state.telegram.reason === "INIT_DATA_MISSING" ? "telegram_without_init_data" : "invalid_init_data";
    }
    throw error;
  }
  return data;
}

function haptic(kind) {
  try {
    if (tg && tg.HapticFeedback) {
      if (kind === "success" || kind === "error") tg.HapticFeedback.notificationOccurred(kind);
      else tg.HapticFeedback.selectionChanged();
    }
  } catch {}
}
function toast(message, error = false) {
  const node = document.createElement("div");
  node.className = "toast";
  node.textContent = message;
  if (error) node.style.background = "#ffd1d1";
  document.body.appendChild(node);
  requestAnimationFrame(() => node.classList.add("show"));
  setTimeout(() => {
    node.classList.remove("show");
    setTimeout(() => node.remove(), 220);
  }, 2600);
  haptic(error ? "error" : "success");
}
function telegramAccessMessage() {
  if (state.telegram.status === "browser") {
    return "Сейчас сайт открыт в обычном браузере. Каталог доступен, но для заказов и публикаций открой бота DROPZONE в Telegram, нажми Start, затем «Открыть DROPZONE».";
  }
  if (state.telegram.status === "telegram_without_init_data") {
    return "Telegram WebView обнаружен, но Telegram не передал данные запуска. Закрой страницу и открой Mini App кнопкой в личном чате с ботом или через Menu Button бота.";
  }
  if (state.telegram.status === "invalid_init_data") {
    return "Telegram передал данные запуска, но сервер не подтвердил их подлинность. Открой Mini App заново через бота. Причина: " + String(state.telegram.reason || "неизвестна") + ".";
  }
  if (state.telegram.status === "config_error") return "Сервер DROPZONE не настроен для проверки Telegram. Владелец сервиса должен проверить TELEGRAM_BOT_TOKEN.";
  if (state.telegram.status === "validation_unavailable") return "Не удалось связаться с сервером проверки Telegram. Проверь интернет и открой Mini App заново.";
  if (state.telegram.status === "validating") return "Проверяем защищённую сессию Telegram…";
  return "Для заказов и публикаций требуется подтверждённая сессия Telegram.";
}
function requireTelegram() {
  if (!state.telegram.authenticated) {
    toast(telegramAccessMessage(), true);
    return false;
  }
  return true;
}
function telegramNotice() {
  if (state.telegram.authenticated) return "";
  const title = state.telegram.status === "browser" ? "Открыт обычный сайт"
    : state.telegram.status === "telegram_without_init_data" ? "Нет данных запуска Telegram"
    : state.telegram.status === "validating" ? "Проверка Telegram"
    : state.telegram.status === "config_error" ? "Ошибка настройки Telegram"
    : state.telegram.status === "validation_unavailable" ? "Сервер проверки недоступен"
    : "Не удалось подтвердить Telegram";
  const diagnostic = (state.telegram.isMiniAppContext ? "Telegram WebView" : "Обычный браузер") +
    " · платформа: " + String(state.telegram.platform || "unknown") +
    " · SDK: " + (state.telegram.sdkAvailable ? "загружен" : "не загружен") +
    " · initData: " + (state.telegram.hasInitData ? "получены" : "отсутствуют");
  return '<aside class="telegram-notice" role="status"><span class="telegram-notice-icon">ⓘ</span><div><b>' + escapeHtml(title) + '</b><p>' + escapeHtml(telegramAccessMessage()) + '</p><small>' + escapeHtml(diagnostic) + '</small></div></aside>';
}
function userName(user) {
  if (!user) return "Гость";
  return user.first_name || user.username || "Игрок";
}
function initials(name) {
  const value = String(name || "P").trim();
  return escapeHtml(value.slice(0, 1).toUpperCase());
}

function header() {
  const name = userName(state.profile || state.user);
  return '<header class="topbar">' +
    '<a class="brand" href="#" data-view="market"><span class="brand-mark">D</span><span class="brand-copy"><strong>DROPZONE</strong></span></a>' +
    '<div class="top-actions">' +
    '<button class="user-pill" id="user-profile" type="button"><span class="user-avatar">' + initials(name) + '</span><span>' + escapeHtml(name) + '</span></button>' +
    '<div class="nav">' +
      '<button class="' + (state.view === "market" ? "active" : "") + '" data-view="market">Маркет</button>' +
      '<button class="' + (state.view === "orders" ? "active" : "") + '" data-view="orders">Заказы</button>' +
      '<button class="' + (state.view === "seller" ? "active" : "") + '" data-view="seller">Мои предложения</button>' +
      '<button class="' + (state.view === "favorites" ? "active" : "") + '" data-view="favorites">Избранное</button>' +
      (state.isAdmin ? '<button class="' + (state.view === "admin" ? "active" : "") + '" data-view="admin">Модерация</button>' : '') +
    '</div><button class="compare-trigger" id="open-compare" type="button">Сравнить · ' + state.compareIds.length + '</button></div></header>';
}

function footer() {
  return '<nav class="mobile-nav">' +
    '<button class="' + (state.view === "market" ? "active" : "") + '" data-view="market"><span>⌕</span>Маркет</button>' +
    '<button class="' + (state.view === "orders" ? "active" : "") + '" data-view="orders"><span>▤</span>Заказы</button>' +
    '<button class="' + (state.view === "seller" ? "active" : "") + '" data-view="seller"><span>＋</span>Продавать</button>' +
    '<button class="' + (state.view === "favorites" ? "active" : "") + '" data-view="favorites"><span>♡</span>Избранное</button>' +
    (state.isAdmin ? '<button class="' + (state.view === "admin" ? "active" : "") + '" data-view="admin"><span>⚑</span>Модерация</button>' : '') +
    '</nav>';
}

function offerCard(offer) {
  const seller = offer.seller || {};
  const name = seller.first_name || "Игрок";
  const ratingText = Number(seller.rating_count) > 0
    ? '<span class="rating">★ ' + Number(seller.rating || 0).toFixed(2) + '</span><small>' + number(seller.rating_count) + ' отзывов</small>'
    : '<small>Новый продавец</small>';
  const saved=state.favorites.includes(String(offer.id)), compared=state.compareIds.includes(String(offer.id));
  return '<article class="offer-card" data-open-offer="' + escapeHtml(offer.id) + '">' +
    '<div class="card-top"><span class="category-label">' + escapeHtml(categoryNames[offer.category] || "Предложение") + '</span><div class="card-tools">' +
    (offer.demo || state.demo ? '<span class="demo-label">ПРИМЕР</span>' : '') +
    '<button class="icon-action ' + (saved?"selected":"") + '" type="button" data-favorite-id="' + escapeHtml(offer.id) + '" aria-label="Избранное" ' + (offer.demo || state.demo ? 'disabled' : '') + '>' + (saved?"♥":"♡") + '</button>' +
    '<button class="icon-action ' + (compared?"selected":"") + '" type="button" data-compare-id="' + escapeHtml(offer.id) + '" aria-label="Сравнить">⇄</button></div></div>' +
    '<h3>' + escapeHtml(offer.title) + '</h3>' +
    '<div class="card-quantity">' + escapeHtml(formatQuantity(offer)) + ' · до ' + escapeHtml(formatDelivery(offer.delivery_minutes)) + '</div>' +
    '<div class="card-bottom"><div><div class="price">' + money(offer.price_rub) + '</div><div class="seller-line"><span class="seller-avatar">' + initials(name) + '</span>' +
    '<span class="seller-meta"><button class="seller-link" type="button" data-open-seller="' + escapeHtml(seller.telegram_id || "") + '">' + escapeHtml(name) + '</button>' + ratingText + '</span></div></div>' +
    '<button class="open-card" type="button" data-open-offer="' + escapeHtml(offer.id) + '">Подробнее ↗</button></div></article>';
}

function filteredOffers() {
  const list = state.offers.filter(offer => {
    const categoryMatches = state.category === "all" || offer.category === state.category;
    const searchText = (String(offer.title || "") + " " + String(offer.description || "") + " " + String(offer.seller && offer.seller.first_name || "")).toLowerCase();
    return categoryMatches && searchText.includes(state.query.toLowerCase());
  });
  if (state.sort === "price_asc") list.sort((a,b) => Number(a.price_rub)-Number(b.price_rub));
  else if (state.sort === "price_desc") list.sort((a,b) => Number(b.price_rub)-Number(a.price_rub));
  else if (state.sort === "rating") list.sort((a,b) => Number(b.seller && b.seller.rating || 0)-Number(a.seller && a.seller.rating || 0));
  else list.sort((a,b) => new Date(b.created_at)-new Date(a.created_at));
  return list;
}

function marketScreen() {
  return '<main class="shell">' + header() + telegramNotice() +
    '<section><div class="market-head"><h2>Предложения</h2><span class="result-count" id="result-count"></span></div>' +
    '<div class="toolbar"><label class="search-wrap"><span class="search-icon">⌕</span><input id="search" type="search" placeholder="Найти услугу или количество…" value="' + escapeHtml(state.query) + '"></label>' +
    '<div class="filter-chips">' + Object.keys(categories).map(key => '<button class="chip ' + (state.category === key ? "active" : "") + '" data-category="' + key + '">' + categories[key] + '</button>').join("") + '</div>' +
    '<label class="sort-control">Сортировка <select id="sort-offers"><option value="newest">Сначала новые</option><option value="price_asc">Сначала дешевле</option><option value="price_desc">Сначала дороже</option><option value="rating">По рейтингу</option></select></label></div>' +
    '<div id="offer-grid" class="offer-grid"></div></section>' +
    footer() + '</main>';
}

function renderOfferGrid() {
  const grid = $("#offer-grid");
  if (!grid) return;
  const list = filteredOffers();
  $("#result-count").textContent = list.length + " " + (list.length === 1 ? "предложение" : "предложений");
  grid.innerHTML = list.length
    ? list.map(offerCard).join("")
    : '<div class="empty-state"><strong>Пока нет таких предложений</strong>Измени категорию или поисковый запрос.</div>';
  grid.querySelectorAll(".offer-card").forEach(node => node.addEventListener("click", event => {
    if (event.target.closest("button,a")) return;
    const offer=state.offers.find(item=>String(item.id)===String(node.dataset.openOffer));
    if(offer) openOffer(offer);
  }));
  grid.querySelectorAll("[data-favorite-id]").forEach(button=>button.addEventListener("click",event=>{event.stopPropagation();toggleFavorite(button.dataset.favoriteId);}));
  grid.querySelectorAll("[data-compare-id]").forEach(button=>button.addEventListener("click",event=>{event.stopPropagation();toggleCompare(button.dataset.compareId);}));
  grid.querySelectorAll("[data-open-seller]").forEach(button=>button.addEventListener("click",event=>{event.stopPropagation();openSellerProfile(button.dataset.openSeller);}));
}

function openModal(content) {
  closeModal();
  const layer = document.createElement("div");
  layer.className = "modal-backdrop";
  layer.id = "modal-layer";
  layer.innerHTML = '<section class="modal" role="dialog" aria-modal="true">' + content + '</section>';
  layer.addEventListener("click", event => {
    if (event.target === layer) closeModal();
  });
  document.body.appendChild(layer);
  const close = $("#modal-close", layer);
  if (close) close.addEventListener("click", closeModal);
}
function closeModal() {
  const layer = $("#modal-layer");
  if (layer) layer.remove();
}

async function openOffer(offer) {
  let reviews = [];
  if (!offer.demo && !state.demo) {
    try {
      const data = await api("/api/market/offers/" + encodeURIComponent(offer.id) + "/reviews");
      reviews = data.reviews || [];
    } catch {}
  }
  const seller = offer.seller || {};
  const sellerName = seller.first_name || "Игрок";
  const contact = seller.username
    ? '<a class="seller-contact" href="https://t.me/' + encodeURIComponent(seller.username) + '" target="_blank" rel="noopener">Написать продавцу ↗</a>'
    : '<span class="form-hint">У продавца не указан публичный Telegram username.</span>';
  const reviewHtml = reviews.length
    ? reviews.map(review => '<div class="review-item"><div class="rating">' + "★".repeat(Number(review.rating || 0)) + '</div><p>' + escapeHtml(review.comment || "Без комментария") + '</p><small class="form-hint">' + escapeHtml(review.buyer && review.buyer.first_name || "Покупатель") + '</small></div>').join("")
    : '<div class="form-hint">Отзывов пока нет. Они появятся после завершённых заказов.</div>';
  const buyButton = offer.demo || state.demo
    ? '<button class="secondary-btn wide" disabled>Демо-предложение · заказ недоступен</button>'
    : '<button class="primary-btn wide" id="order-offer">Оставить заявку · ' + money(offer.price_rub) + '</button>';
  openModal('<div class="modal-head"><h3>Предложение</h3><button class="close-btn" id="modal-close" aria-label="Закрыть">×</button></div>' +
    '<div class="detail-category">' + escapeHtml(categoryNames[offer.category] || "Услуга") + '</div>' +
    '<h2 class="detail-title">' + escapeHtml(offer.title) + '</h2>' +
    '<div class="detail-description">' + escapeHtml(offer.description) + '</div>' +
    '<div class="detail-facts"><div class="fact"><small>КОЛИЧЕСТВО</small><b>' + escapeHtml(formatQuantity(offer)) + '</b></div>' +
    '<div class="fact"><small>ЦЕНА</small><b>' + money(offer.price_rub) + '</b></div>' +
    '<div class="fact"><small>СРОК</small><b>' + escapeHtml(formatDelivery(offer.delivery_minutes)) + '</b></div></div>' +
    '<div class="seller-line"><span class="seller-avatar">' + initials(sellerName) + '</span><span class="seller-meta"><span>' + escapeHtml(sellerName) + '</span>' +
    '<small>' + (Number(seller.rating_count) ? '<span class="rating">★ ' + Number(seller.rating).toFixed(2) + '</span> · ' + number(seller.rating_count) + ' отзывов' : 'Новый продавец') + '</small></span></div>' +
    '<div style="margin:9px 0 18px">' + contact + '</div>' +
    '<div class="seller-profile-actions">' + (seller.telegram_id ? '<button class="secondary-btn" id="seller-profile-open" type="button">Профиль продавца</button>' : '') + (!offer.demo && !state.demo ? '<button class="secondary-btn" id="report-offer" type="button">Пожаловаться</button>' : '') + '<button class="secondary-btn" id="modal-favorite" type="button" ' + (offer.demo || state.demo ? 'disabled' : '') + '>' + (state.favorites.includes(String(offer.id))?"Убрать из избранного":"В избранное") + '</button><button class="secondary-btn" id="modal-compare" type="button">Сравнить</button></div>' +
    '<div class="modal-head"><h3>Отзывы</h3></div><div class="review-list">' + reviewHtml + '</div>' + buyButton);
  const button=$("#order-offer");
  if(button) button.addEventListener("click",()=>placeOrder(offer));
  const sellerButton=$("#seller-profile-open");
  if(sellerButton) sellerButton.addEventListener("click",()=>openSellerProfile(seller.telegram_id));
  const reportButton=$("#report-offer");
  if(reportButton) reportButton.addEventListener("click",()=>openReport(offer));
  const favoriteButton=$("#modal-favorite");
  if(favoriteButton) favoriteButton.addEventListener("click",async()=>{await toggleFavorite(offer.id);if($("#modal-favorite"))$("#modal-favorite").textContent=state.favorites.includes(String(offer.id))?"Убрать из избранного":"В избранное";});
  const compareButton=$("#modal-compare");
  if(compareButton) compareButton.addEventListener("click",()=>toggleCompare(offer.id));
}

async function placeOrder(offer) {
  if (!requireTelegram()) return;
  const button = $("#order-offer");
  if (button) { button.disabled = true; button.textContent = "Отправляем заявку…"; }
  try {
    await api("/api/market/orders", { method: "POST", body: JSON.stringify({ offerId: offer.id }) });
    closeModal();
    toast("Заявка отправлена продавцу.");
    state.view = "orders";
    await loadOrders();
    render();
  } catch (error) {
    if (button) { button.disabled = false; button.textContent = "Оставить заявку · " + money(offer.price_rub); }
    toast(error.message, true);
  }
}

function createOfferModal() {
  if (!requireTelegram()) return;
  openModal('<div class="modal-head"><h3>Новое предложение</h3><button class="close-btn" id="modal-close">×</button></div>' +
    '<form id="offer-form"><div class="form-grid">' +
    '<div class="field full"><label for="offer-title">НАЗВАНИЕ</label><input id="offer-title" name="title" maxlength="70" minlength="5" required placeholder="Например, Буст в PUBG Mobile"></div>' +
    '<div class="field"><label for="offer-category">КАТЕГОРИЯ</label><select id="offer-category" name="category"><option value="popularity">Популярность</option><option value="boost">Буст</option><option value="services">Услуги</option></select><span class="form-hint">Не размещайте услуги прокачки или игру с чужого аккаунта: правила PUBG MOBILE запрещают leveling-сервисы и доступ к чужим аккаунтам.</span></div>' +
    '<div class="field"><label for="offer-quantity">КОЛИЧЕСТВО</label><input id="offer-quantity" name="quantity" type="number" min="1" max="1000000" value="1000" required></div>' +
    '<div class="field"><label for="offer-price">ЦЕНА, ₽</label><input id="offer-price" name="priceRub" type="number" min="1" max="1000000" step="1" required placeholder="150"></div>' +
    '<div class="field"><label for="offer-delivery">СРОК, МИНУТ</label><input id="offer-delivery" name="deliveryMinutes" type="number" min="1" max="10080" value="30" required></div>' +
    '<div class="field full"><label for="offer-description">УСЛОВИЯ И ОПИСАНИЕ</label><textarea id="offer-description" name="description" minlength="15" maxlength="700" required placeholder="Что именно получает покупатель, как проходит выполнение и какие есть условия?"></textarea><span class="form-hint">Не указывайте пароли, коды доступа или просьбы передать аккаунт.</span></div>' +
    '<div class="field full"><button class="primary-btn wide" type="submit">Опубликовать предложение</button></div></div></form>');
  $("#offer-form").addEventListener("submit", publishOffer);
}

async function publishOffer(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = $("button[type=submit]", form);
  const data = Object.fromEntries(new FormData(form).entries());
  button.disabled = true;
  button.textContent = "Публикуем…";
  try {
    await api("/api/market/offers", { method: "POST", body: JSON.stringify(data) });
    closeModal();
    toast("Предложение опубликовано.");
    state.view = "market";
    await loadOffers();
    render();
  } catch (error) {
    button.disabled = false;
    button.textContent = "Опубликовать предложение";
    toast(error.message, true);
  }
}

async function loadOrders() {
  if (!requireTelegram()) return;
  try {
    const data = await api("/api/market/orders");
    state.orders = data.orders || [];
  } catch (error) {
    toast(error.message, true);
    state.orders = [];
  }
}
async function loadMyOffers(){
  if(!requireTelegram())return;
  const data=await api("/api/market/my-offers");state.myOffers=data.offers||[];
}
async function loadSellerStats(){
  if(!requireTelegram())return;
  const data=await api("/api/market/seller/stats");state.sellerStats=data.stats||{};
}

function orderCard(order) {
  const isSeller = Number(order.seller_id) === Number(state.user && state.user.id || state.profile && state.profile.telegram_id);
  const isBuyer = !isSeller;
  let actions = "";
  if (order.status === "pending" && isSeller) actions += '<button class="primary-btn" data-order-action="accept" data-order-id="' + escapeHtml(order.id) + '">Принять</button>';
  if (order.status === "accepted" && isSeller) actions += '<button class="primary-btn" data-order-action="delivered" data-order-id="' + escapeHtml(order.id) + '">Отметить выполненным</button>';
  if (order.status === "delivered" && isBuyer) actions += '<button class="primary-btn" data-order-action="complete" data-order-id="' + escapeHtml(order.id) + '">Подтвердить получение</button>';
  if ((order.status === "pending" || order.status === "accepted") && (isBuyer || isSeller)) actions += '<button class="secondary-btn" data-order-action="cancel" data-order-id="' + escapeHtml(order.id) + '">Отменить</button>';
  const hasReview = Array.isArray(order.review) ? order.review.length > 0 : Boolean(order.review);
  if (order.status === "completed" && isBuyer && !hasReview) actions += '<button class="secondary-btn" data-review-order="' + escapeHtml(order.id) + '">Оставить отзыв</button>';
  const labels={pending:"Заявка создана",accepted:"Продавец принял",delivered:"Отмечено выполненным",completed:"Покупатель подтвердил",cancelled:"Отменён"};
  const timeline=Array.isArray(order.events)&&order.events.length?'<div class="order-timeline">'+order.events.map(x=>'<span class="'+(x.status===order.status?"current":"")+'">'+escapeHtml(labels[x.status]||x.status)+'</span>').join("")+'</div>':'';
  const other = isSeller ? order.buyer : order.seller;
  const otherLabel = isSeller ? "Покупатель" : "Продавец";
  const contact = other && other.username ? '<a class="seller-contact" href="https://t.me/' + encodeURIComponent(other.username) + '" target="_blank" rel="noopener">' + otherLabel + ' · @' + escapeHtml(other.username) + ' ↗</a>' : "";
  return '<article class="order-card"><div class="order-main"><strong>' + escapeHtml(order.title || order.offer && order.offer.title || "Заказ PUBG Mobile") + '</strong>' +
    '<div class="order-info"><span>' + (isSeller ? "Вы продавец" : "Вы покупатель") + '</span><span>' + escapeHtml(new Date(order.created_at).toLocaleDateString("ru-RU")) + '</span>' + contact + '</div>' +
    '<span class="order-status ' + escapeHtml(order.status) + '">' + escapeHtml(statusNames[order.status] || order.status) + '</span>' +
    (actions ? '<div class="order-actions">' + actions + '</div>' : '') + timeline +
    '</div><div class="order-price">' + money(order.price_rub) + '</div></article>';
}

function ordersScreen() {
  return '<main class="shell">' + header() +
    '<section class="page-head"><div><div class="eyebrow">YOUR ACTIVITY</div><h1 class="page-title" style="margin-top:12px">Заказы</h1><p>Заявки, статусы и завершённые сделки.</p></div></section>' +
    '<section id="orders-list" class="order-list">' +
    (state.orders.length ? state.orders.map(orderCard).join("") : '<div class="empty-state"><strong>Заказов пока нет</strong>Когда ты отправишь или получишь заявку, она появится здесь.</div>') +
    '</section>' + footer() + '</main>';
}

function sellerScreen() {
  const stats=state.sellerStats||{};
  return '<main class="shell">' + header() +
    '<section class="page-head"><div><div class="eyebrow">SELLER SPACE</div><h1 class="page-title" style="margin-top:12px">Мои предложения</h1><p>Управляй своими объявлениями и добавляй новые.</p></div>' +
    '<button class="primary-btn" id="new-offer">＋ Разместить</button></section>' +
    '<div class="stats-grid seller-dashboard-stats"><div><b>'+number(stats.activeOffers)+'</b><small>Активных объявлений</small></div><div><b>'+number(stats.completedOrders)+'</b><small>Завершённых заказов</small></div><div><b>'+number(stats.completionRate)+'%</b><small>Доля выполнения</small></div></div>' +
    '<section id="my-offers" class="my-offers">' +
    (state.myOffers.length ? state.myOffers.map(item => '<article class="my-offer"><div class="order-main"><strong>' + escapeHtml(item.title) + '</strong><div class="order-info"><span>' + escapeHtml(categoryNames[item.category] || "Услуга") + '</span><span>' + money(item.price_rub) + '</span><span>' + (item.is_active ? "Опубликовано" : "Скрыто") + '</span></div></div><button class="secondary-btn" data-toggle-offer="' + escapeHtml(item.id) + '" data-active="' + String(item.is_active) + '">' + (item.is_active ? "Скрыть" : "Опубликовать") + '</button></article>').join("") :
    '<div class="empty-state"><strong>Ты ещё ничего не разместил</strong>Создай первое предложение — например, 1 000 популярности.</div>') +
    '</section>' +
    '<div class="disclaimer"><span class="disclaimer-mark">i</span><div><b>Совет продавцу</b>Указывай точную цену, срок и условия. Не проси у покупателей пароль или коды подтверждения.</div></div>' +
    footer() + '</main>';
}


async function loadFavorites(){if(!requireTelegram())return;const data=await api("/api/market/favorites");state.favorites=(data.favorites||[]).map(String);}
async function toggleFavorite(offerId){
  if(!requireTelegram())return;
  const id=String(offerId),saved=state.favorites.includes(id);
  try{
    await api("/api/market/favorites"+(saved?"/"+encodeURIComponent(id):""),{method:saved?"DELETE":"POST",body:saved?undefined:JSON.stringify({offerId:id})});
    state.favorites=saved?state.favorites.filter(x=>x!==id):[...state.favorites,id];
    toast(saved?"Убрано из избранного.":"Добавлено в избранное.");
    if(state.view==="favorites")render();else if(state.view==="market")renderOfferGrid();
  }catch(error){toast(error.message,true);}
}
function toggleCompare(offerId){
  const id=String(offerId);
  if(state.compareIds.includes(id))state.compareIds=state.compareIds.filter(x=>x!==id);
  else if(state.compareIds.length>=3)return toast("Можно сравнить не более трёх предложений.",true);
  else state.compareIds.push(id);
  const trigger=$("#open-compare");if(trigger)trigger.textContent="Сравнить · "+state.compareIds.length;
  if(state.view==="market")renderOfferGrid();
}
function openCompare(){
  const items=state.compareIds.map(id=>state.offers.find(x=>String(x.id)===id)).filter(Boolean);
  if(items.length<2)return toast("Выбери минимум два предложения.",true);
  const rows=[["Цена",x=>money(x.price_rub)],["Категория",x=>categoryNames[x.category]||"Услуга"],["Срок",x=>formatDelivery(x.delivery_minutes)],["Рейтинг",x=>Number(x.seller&&x.seller.rating_count)?Number(x.seller.rating).toFixed(2)+" ★":"Нет отзывов"],["Продавец",x=>x.seller&&x.seller.first_name||"Игрок"]];
  openModal('<div class="modal-head"><h3>Сравнение предложений</h3><button class="close-btn" id="modal-close">×</button></div><div class="compare-table"><table><thead><tr><th>Параметр</th>'+items.map(x=>'<th>'+escapeHtml(x.title)+'</th>').join("")+'</tr></thead><tbody>'+rows.map(row=>'<tr><td>'+row[0]+'</td>'+items.map(x=>'<td>'+escapeHtml(row[1](x))+'</td>').join("")+'</tr>').join("")+'</tbody></table></div>');
}
function favoritesScreen(){
  const items=state.offers.filter(x=>state.favorites.includes(String(x.id)));
  return '<main class="shell">'+header()+'<section class="page-head"><div><h1 class="page-title">Избранное</h1><p>Сохранённые предложения.</p></div></section>'+(items.length?'<div class="offer-grid">'+items.map(offerCard).join("")+'</div>':'<div class="empty-state"><strong>Пока ничего не сохранено</strong>Добавляй понравившиеся предложения в избранное.</div>')+footer()+'</main>';
}
async function openSellerProfile(sellerId){
  if(!sellerId)return toast("Профиль продавца недоступен.",true);
  try{
    const data=await api("/api/market/sellers/"+encodeURIComponent(sellerId)),p=data.profile||{},st=data.stats||{};
    const reviews=(data.reviews||[]).map(x=>'<div class="review-item"><b>'+"★".repeat(Number(x.rating||0))+'</b><p>'+escapeHtml(x.comment||"Без комментария")+'</p><small class="form-hint">'+escapeHtml(x.buyer&&x.buyer.first_name||"Покупатель")+'</small></div>').join("");
    const offers=(data.offers||[]).map(x=>'<div class="seller-offer-row"><span>'+escapeHtml(x.title)+'</span><b>'+money(x.price_rub)+'</b></div>').join("");
    openModal('<div class="modal-head"><h3>Профиль продавца</h3><button class="close-btn" id="modal-close">×</button></div><div class="seller-profile-head"><span class="seller-avatar large">'+initials(p.first_name)+'</span><div><h2>'+escapeHtml(p.first_name||"Игрок")+(p.is_verified?' <span class="verified-mark">✓ Проверен</span>':'')+'</h2><small class="form-hint">'+(p.username?"@"+escapeHtml(p.username):"Telegram-профиль")+'</small><div class="rating">★ '+Number(p.rating||0).toFixed(2)+' · '+number(p.rating_count)+' отзывов</div></div></div><div class="stats-grid"><div><b>'+number(st.completedOrders)+'</b><small>Завершено</small></div><div><b>'+number(st.activeOffers)+'</b><small>Активных</small></div><div><b>'+number(st.completionRate)+'%</b><small>Выполнение</small></div></div>'+(state.isAdmin?'<button class="secondary-btn wide" id="verify-seller" data-seller-id="'+escapeHtml(p.telegram_id)+'" data-verified="'+String(Boolean(p.is_verified))+'">'+(p.is_verified?"Снять отметку проверки":"Подтвердить продавца")+'</button>':'')+'<h3 class="section-mini-title">Предложения продавца</h3>'+(offers||'<p class="form-hint">Нет активных предложений.</p>')+'<h3 class="section-mini-title">Последние отзывы</h3>'+(reviews||'<p class="form-hint">Отзывов пока нет.</p>'));
    const verify=$("#verify-seller");
    if(verify)verify.addEventListener("click",async()=>{verify.disabled=true;try{await api("/api/market/admin/sellers/"+encodeURIComponent(verify.dataset.sellerId)+"/verification",{method:"PATCH",body:JSON.stringify({verified:verify.dataset.verified!=="true"})});closeModal();toast("Статус проверки обновлён.");openSellerProfile(sellerId);}catch(e){verify.disabled=false;toast(e.message,true);}});
  }catch(error){toast(error.message,true);}
}
function openReport(offer){
  openModal('<div class="modal-head"><h3>Пожаловаться</h3><button class="close-btn" id="modal-close">×</button></div><form id="report-form"><div class="field"><label for="report-reason">ПРИЧИНА</label><select id="report-reason" name="reason"><option value="fraud">Подозрение на обман</option><option value="fake">Ложное предложение</option><option value="prohibited">Запрещённое содержимое</option><option value="account_access">Запрашивают пароль или код входа</option><option value="other">Другое</option></select></div><div class="field" style="margin-top:12px"><label for="report-details">ПОДРОБНОСТИ</label><textarea id="report-details" name="details" maxlength="500" placeholder="Опиши проблему"></textarea></div><button class="primary-btn wide" style="margin-top:14px" type="submit">Отправить жалобу</button></form>');
  $("#report-form").addEventListener("submit",async event=>{event.preventDefault();const button=$("button[type=submit]",event.currentTarget);button.disabled=true;const values=Object.fromEntries(new FormData(event.currentTarget).entries());try{await api("/api/market/reports",{method:"POST",body:JSON.stringify({...values,offerId:offer.id,sellerId:offer.seller&&offer.seller.telegram_id})});closeModal();toast("Жалоба отправлена на проверку.");}catch(e){button.disabled=false;toast(e.message,true);}});
}
async function loadAdminReports(){if(!state.isAdmin)return;const data=await api("/api/market/admin/reports");state.adminReports=data.reports||[];}
function adminScreen(){
  return '<main class="shell">'+header()+'<section class="page-head"><div><h1 class="page-title">Модерация</h1><p>Проверка жалоб пользователей.</p></div></section><div class="report-list">'+(state.adminReports.length?state.adminReports.map(x=>'<article class="report-card"><div><b>'+escapeHtml(x.reason)+'</b><p>'+escapeHtml(x.details||"Без подробностей")+'</p><small>'+escapeHtml(x.offer&&x.offer.title||"Продавец")+' · '+escapeHtml(x.reporter&&x.reporter.first_name||"Пользователь")+' · '+escapeHtml(x.status)+'</small></div><div class="report-actions">'+(x.offer_id?'<button class="danger-btn" data-admin-hide-offer="'+escapeHtml(x.offer_id)+'">Скрыть объявление</button>':'')+'<button class="secondary-btn" data-report-status="reviewed" data-report-id="'+escapeHtml(x.id)+'">На проверке</button><button class="primary-btn" data-report-status="actioned" data-report-id="'+escapeHtml(x.id)+'">Обработана</button><button class="secondary-btn" data-report-status="dismissed" data-report-id="'+escapeHtml(x.id)+'">Отклонить</button></div></article>').join(""):'<div class="empty-state"><strong>Жалоб пока нет</strong>Новые обращения появятся здесь.</div>')+'</div>'+footer()+'</main>';
}
function bindAdmin(){
  root.querySelectorAll("[data-report-status]").forEach(button=>button.addEventListener("click",async()=>{button.disabled=true;try{await api("/api/market/admin/reports/"+encodeURIComponent(button.dataset.reportId),{method:"PATCH",body:JSON.stringify({status:button.dataset.reportStatus})});await loadAdminReports();render();toast("Жалоба обновлена.");}catch(e){button.disabled=false;toast(e.message,true);}}));
  root.querySelectorAll("[data-admin-hide-offer]").forEach(button=>button.addEventListener("click",async()=>{button.disabled=true;try{await api("/api/market/admin/offers/"+encodeURIComponent(button.dataset.adminHideOffer),{method:"PATCH",body:JSON.stringify({isActive:false})});toast("Объявление скрыто.");await loadAdminReports();render();}catch(e){button.disabled=false;toast(e.message,true);}}));
}
function profileModal(){
  const p=state.profile||state.user||{},st=state.sellerStats||{};
  openModal('<div class="modal-head"><h3>Мой профиль</h3><button class="close-btn" id="modal-close">×</button></div><div class="seller-profile-head"><span class="seller-avatar large">'+initials(userName(p))+'</span><div><h2>'+escapeHtml(userName(p))+'</h2><small class="form-hint">'+(p.username?"@"+escapeHtml(p.username):"Telegram-профиль")+'</small></div></div><div class="stats-grid"><div><b>'+number(st.completedOrders)+'</b><small>Завершено</small></div><div><b>'+number(st.activeOffers)+'</b><small>Активных</small></div><div><b>'+number(st.completionRate)+'%</b><small>Выполнение</small></div></div><p class="form-hint">Значок проверенного продавца выдаётся модератором после проверки.</p>');
}
function render() {
  if(state.view==="orders")root.innerHTML=ordersScreen();
  else if(state.view==="seller")root.innerHTML=sellerScreen();
  else if(state.view==="favorites")root.innerHTML=favoritesScreen();
  else if(state.view==="admin"&&state.isAdmin)root.innerHTML=adminScreen();
  else root.innerHTML=marketScreen();
  bindCommon();
  if (state.view === "market") {
    renderOfferGrid();
    bindMarket();
  }
  if(state.view==="orders")bindOrders();
  if(state.view==="seller")bindSeller();
  if(state.view==="favorites")bindFavoriteCards();
  if(state.view==="admin")bindAdmin();
}


function bindFavoriteCards(){
  root.querySelectorAll("[data-favorite-id]").forEach(b=>b.addEventListener("click",e=>{e.stopPropagation();toggleFavorite(b.dataset.favoriteId);}));
  root.querySelectorAll("[data-compare-id]").forEach(b=>b.addEventListener("click",e=>{e.stopPropagation();toggleCompare(b.dataset.compareId);}));
  root.querySelectorAll("[data-open-seller]").forEach(b=>b.addEventListener("click",e=>{e.stopPropagation();openSellerProfile(b.dataset.openSeller);}));
  root.querySelectorAll(".offer-card").forEach(node=>node.addEventListener("click",e=>{if(e.target.closest("button,a"))return;const item=state.offers.find(x=>String(x.id)===String(node.dataset.openOffer));if(item)openOffer(item);}));
}
function bindCommon(){
  root.querySelectorAll("[data-view]").forEach(button=>button.addEventListener("click",async event=>{
    event.preventDefault();const next=button.dataset.view;
    if(next!=="market"&&!requireTelegram())return;
    if(next==="admin"&&!state.isAdmin)return;
    state.view=next;
    try{
      if(next==="orders")await loadOrders();
      if(next==="seller"){await loadMyOffers();await loadSellerStats();}
      if(next==="favorites")await loadFavorites();
      if(next==="admin")await loadAdminReports();
    }catch(error){toast(error.message,true);}
    render();
  }));
  const compare=$("#open-compare");if(compare)compare.addEventListener("click",openCompare);
  const profile=$("#user-profile");if(profile)profile.addEventListener("click",profileModal);
}
function bindMarket(){
  const sort=$("#sort-offers");if(sort){sort.value=state.sort;sort.addEventListener("change",()=>{state.sort=sort.value;renderOfferGrid();});}
  const input = $("#search");
  if (input) input.addEventListener("input", () => {
    state.query = input.value;
    const cursor = input.selectionStart;
    renderOfferGrid();
    const next = $("#search");
    if (next) { next.focus(); next.setSelectionRange(cursor, cursor); }
  });
  root.querySelectorAll("[data-category]").forEach(button => button.addEventListener("click", () => {
    state.category = button.dataset.category;
    render();
  }));
}
function bindOrders() {
  root.querySelectorAll("[data-order-action]").forEach(button => button.addEventListener("click", () => transitionOrder(button)));
  root.querySelectorAll("[data-review-order]").forEach(button => button.addEventListener("click", () => openReview(button.dataset.reviewOrder)));
}
function bindSeller() {
  const create = $("#new-offer");
  if (create) create.addEventListener("click", createOfferModal);
  root.querySelectorAll("[data-toggle-offer]").forEach(button => button.addEventListener("click", () => toggleOffer(button)));
}
async function transitionOrder(button) {
  const orderId = button.dataset.orderId;
  button.disabled = true;
  try {
    await api("/api/market/orders/" + encodeURIComponent(orderId) + "/action", {
      method: "POST",
      body: JSON.stringify({ action: button.dataset.orderAction })
    });
    toast("Статус заказа обновлён.");
    await loadOrders();
    render();
  } catch (error) {
    button.disabled = false;
    toast(error.message, true);
  }
}
async function toggleOffer(button) {
  button.disabled = true;
  try {
    await api("/api/market/offers/" + encodeURIComponent(button.dataset.toggleOffer), {
      method: "PATCH",
      body: JSON.stringify({ isActive: button.dataset.active !== "true" })
    });
    await loadMyOffers();
    await loadOffers();
    render();
    toast("Предложение обновлено.");
  } catch (error) {
    button.disabled = false;
    toast(error.message, true);
  }
}
function openReview(orderId) {
  state.rating = 5;
  state.reviewOrder = orderId;
  openModal('<div class="modal-head"><h3>Оценить продавца</h3><button class="close-btn" id="modal-close">×</button></div>' +
    '<p class="form-hint">Оставить отзыв можно только после подтверждения получения заказа.</p>' +
    '<div class="star-row" id="rating-stars">' + [1,2,3,4,5].map(n => '<button type="button" class="star-btn ' + (n <= state.rating ? "active" : "") + '" data-rating="' + n + '">★</button>').join("") + '</div>' +
    '<div class="field" style="margin:14px 0"><label for="review-comment">КОММЕНТАРИЙ · НЕОБЯЗАТЕЛЬНО</label><textarea id="review-comment" maxlength="500" placeholder="Как прошла сделка?"></textarea></div>' +
    '<button class="primary-btn wide" id="send-review">Отправить отзыв</button>');
  $("#rating-stars").querySelectorAll("[data-rating]").forEach(button => button.addEventListener("click", () => {
    state.rating = Number(button.dataset.rating);
    $("#rating-stars").querySelectorAll("[data-rating]").forEach(star => star.classList.toggle("active", Number(star.dataset.rating) <= state.rating));
  }));
  $("#send-review").addEventListener("click", sendReview);
}
async function sendReview() {
  const button = $("#send-review");
  button.disabled = true;
  try {
    await api("/api/market/orders/" + encodeURIComponent(state.reviewOrder) + "/review", {
      method: "POST",
      body: JSON.stringify({ rating: state.rating, comment: $("#review-comment").value.trim() })
    });
    closeModal();
    toast("Спасибо за отзыв.");
    await loadOrders();
    await loadOffers();
    render();
  } catch (error) {
    button.disabled = false;
    toast(error.message, true);
  }
}

async function loadOffers() {
  try {
    const data = await api("/api/market/offers");
    state.offers = data.offers || [];
    state.demo = Boolean(data.demo);
  } catch (error) {
    state.offers = [];
    toast(error.message, true);
  }
}
async function boot() {
  const context = telegramRuntime ? telegramRuntime.getContext() : telegramContext;
  state.telegram.sdkAvailable = Boolean(context.sdkAvailable);
  state.telegram.isMiniAppContext = Boolean(context.isMiniAppContext);
  state.telegram.hasInitData = Boolean(context.hasInitData);
  state.telegram.platform = context.platform || "unknown";
  state.telegram.version = context.version || "";
  state.telegram.status = context.hasInitData
    ? "validating"
    : context.isMiniAppContext ? "telegram_without_init_data" : "browser";

  try {
    const data = await api("/api/market/offers");
    state.offers = data.offers || [];
    state.demo = Boolean(data.demo);
  } catch (error) {
    state.offers = [];
    toast(error.message, true);
  }

  const signedInitData = telegramRuntime ? telegramRuntime.getInitData() : "";
  if (signedInitData) {
    state.telegram.status = "validating";
    try {
      const session = await api("/api/telegram/session");
      state.telegram.authenticated = Boolean(session.authenticated);
      state.telegram.status = state.telegram.authenticated ? "authenticated" : "invalid_init_data";
      state.telegram.reason = null;
      state.user = session.user || null;
    } catch (error) {
      state.telegram.authenticated = false;
      if (error.code && String(error.code).startsWith("TELEGRAM_")) {
        state.telegram.reason = error.code.replace(/^TELEGRAM_/, "");
        state.telegram.status = state.telegram.reason === "BOT_NOT_CONFIGURED"
          ? "config_error"
          : state.telegram.reason === "INIT_DATA_MISSING"
            ? "telegram_without_init_data"
            : "invalid_init_data";
      } else {
        state.telegram.status = "validation_unavailable";
        toast(error.message, true);
      }
    }

    // Telegram identity and database profile are two separate stages.
    // A database outage must not turn a verified Mini App session into a guest session.
    if (state.telegram.authenticated) {
      try {
        const data = await api("/api/market/me");
        state.profile = data.profile;
        state.user = data.profile || state.user;
        state.isAdmin = Boolean(data.isAdmin);
        state.sellerStats = data.stats || null;
        await loadFavorites();
      } catch (error) {
        toast(error.message, true);
      }
    }
  }

  state.loading = false;
  render();
}
boot();
