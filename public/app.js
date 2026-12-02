const tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
if (tg) {
  tg.ready();
  tg.expand();
  try { tg.setHeaderColor("#0b0b0a"); tg.setBackgroundColor("#0b0b0a"); } catch {}
}
const initData = tg && tg.initData ? tg.initData : "";
const app = document.getElementById("app");
const state = { services: [], barbers: [], config: {}, selectedService: "", selectedBarber: "", selectedDate: "", selectedTime: "", phone: "" };

function esc(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}
function money(value) { return Number(value || 0).toLocaleString("ru-RU") + " ₽"; }
function dateToday() {
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
function dateLabel(value) {
  if (!value) return "";
  return new Date(value + "T12:00:00").toLocaleDateString("ru-RU", { day: "numeric", month: "long", weekday: "long" });
}
function api(path, options = {}) {
  const headers = { "Content-Type": "application/json" };
  if (initData) headers["X-Telegram-Init-Data"] = initData;
  return fetch(path, { ...options, headers: { ...headers, ...(options.headers || {}) } }).then(async response => {
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || data.error || "Ошибка запроса");
    return data;
  });
}
function toast(message, type) {
  const node = document.createElement("div");
  node.className = "toast " + (type || "");
  node.textContent = message;
  document.body.appendChild(node);
  setTimeout(() => node.classList.add("toast-visible"), 10);
  setTimeout(() => { node.classList.remove("toast-visible"); setTimeout(() => node.remove(), 250); }, 3200);
}
function icon(name) {
  const paths = {
    home: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    scissors: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="m8.1 8.1 12 12M14 6l6-6M8.1 15.9 12 12"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    pin: '<path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>'
  };
  return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' + (paths[name] || paths.home) + '</svg>';
}
function brand() {
  return '<a class="brand" href="/" data-link aria-label="PRIME главная"><span class="brand-word">PRIME</span><span class="brand-sub">BARBERSHOP</span></a>';
}
function navLink(path, label, iconName) {
  const active = location.pathname === path ? " active" : "";
  return '<a class="nav-link' + active + '" href="' + path + '" data-link>' + icon(iconName) + '<span>' + label + '</span></a>';
}
function shell(content) {
  app.innerHTML =
    '<header class="site-header"><div class="header-inner">' + brand() +
    '<nav class="desktop-nav">' +
    '<a href="/services" data-link>Услуги</a><a href="/about" data-link>О PRIME</a><a class="nav-book" href="/booking" data-link>Записаться</a></nav>' +
    '<a class="header-menu" href="/admin" data-link aria-label="Администрирование">ADMIN</a></div></header>' +
    '<main class="page-wrap">' + content + '</main>' +
    '<footer class="site-footer"><div>' + brand() + '<p>Стиль. Качество. Детали.</p></div><div class="footer-meta"><span>EST. 2026</span><span>PRIME BARBERSHOP</span></div></footer>' +
    '<nav class="mobile-nav">' + navLink("/", "Главная", "home") + navLink("/services", "Услуги", "scissors") + navLink("/booking", "Запись", "calendar") + navLink("/my-bookings", "Мои записи", "user") + '</nav>';
}
function sectionEyebrow(value) { return '<div class="eyebrow"><span></span>' + value + '</div>'; }

function renderHome() {
  shell(
    '<section class="hero-grid"><div class="hero-copy">' + sectionEyebrow("BARBER CULTURE / 2026") +
    '<h1>Точность<br><em>в каждой</em><br>детали.</h1><p class="lead">Место, где индивидуальный стиль встречается с мастерством барбера.</p>' +
    '<div class="hero-actions"><a class="button button-light" href="/booking" data-link>Записаться ' + icon("arrow") + '</a><a class="text-link" href="/services" data-link>Смотреть услуги</a></div>' +
    '<div class="hero-index"><span>01</span><i></i><span>PRIME / BARBERSHOP</span></div></div>' +
    '<article class="photo-card photo-card-main"><img src="/assets/prime-photo-01.heic" alt="Фотография PRIME BARBERSHOP" onerror="this.onerror=null;this.src=&quot;/assets/prime-photo-02.jpg&quot;"><div class="photo-shade"></div><div class="photo-copy"><span>YOUR STYLE, OUR CRAFT</span><h2>Сделано<br>с характером.</h2></div><span class="photo-number">01 / PRIME</span></article></section>' +
    '<section class="intro-strip"><div><span class="tiny-label">THE PRIME STANDARD</span><h2>Не просто стрижка.<br><em>Твой образ.</em></h2></div><p>Чистые линии, внимание к форме и персональный подход. Выбери услугу, мастера и удобное время — всё в несколько касаний.</p></section>' +
    '<section class="feature-grid"><article class="feature-card"><div class="feature-top"><span>01 — SERVICES</span><span>↗</span></div><h3>Твой следующий<br>точный образ.</h3><p>Стрижки, борода, комплексы и дополнительные услуги.</p><a class="text-link" href="/services" data-link>Открыть прайс ' + icon("arrow") + '</a></article>' +
    '<article class="photo-card photo-card-secondary"><img src="/assets/prime-photo-02.jpg" alt="Картина с мужским портретом в тёмном интерьере"><div class="photo-shade"></div><div class="photo-copy"><span>ART IN FOCUS</span><h2>Образ<br>с характером.</h2></div></article></section>' +
    '<section class="booking-banner"><div>' + sectionEyebrow("YOUR TIME / YOUR STYLE") + '<h2>Время обновить<br><em>свой стиль.</em></h2></div><a class="button button-light" href="/booking" data-link>Выбрать время ' + icon("arrow") + '</a></section>'
  );
}

function categoryTitle(category) {
  return ({ haircuts: "Стрижки", beard: "Борода", complexes: "Комплексы", additional: "Дополнительные услуги" })[category] || category;
}
function renderServices() {
  const categories = ["haircuts", "beard", "complexes", "additional"];
  const list = categories.map(category => {
    const items = state.services.filter(item => item.category === category);
    if (!items.length) return "";
    return '<section class="service-section"><div class="service-heading"><span class="tiny-label">' + categoryTitle(category).toUpperCase() + '</span><span>' + String(items.length).padStart(2, "0") + ' SERVICES</span></div>' +
      '<div class="service-list">' + items.map(item =>
        '<article class="service-row"><div><h3>' + esc(item.name) + '</h3><span>' + Number(item.duration_minutes || 60) + ' МИНУТ</span></div><strong>' + money(item.price_rub) + '</strong></article>'
      ).join("") + '</div></section>';
  }).join("");
  shell('<section class="page-heading">' + sectionEyebrow("PRIME / PRICE LIST") + '<h1>Прайс-лист<em>.</em></h1><p>Выбери услугу, которая подходит именно тебе.</p></section>' + list +
    '<section class="booking-banner compact"><div><span class="tiny-label">READY WHEN YOU ARE</span><h2>Твой слот ждёт.</h2></div><a class="button button-light" href="/booking" data-link>Записаться ' + icon("arrow") + '</a></section>');
}

function renderBooking() {
  const minDate = dateToday();
  const maxDate = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);
  const telegramName = tg && tg.initDataUnsafe && tg.initDataUnsafe.user ? tg.initDataUnsafe.user.first_name || "" : "";
  const serviceOptions = state.services.map(item => '<option value="' + esc(item.id) + '"' + (state.selectedService === item.id ? " selected" : "") + '>' + esc(item.name) + ' — ' + money(item.price_rub) + '</option>').join("");
  const barberOptions = state.barbers.map(item => '<option value="' + esc(item.id) + '"' + (state.selectedBarber === item.id ? " selected" : "") + '>' + esc(item.name) + '</option>').join("");
  const noBarbers = !state.barbers.length;
  shell('<section class="page-heading">' + sectionEyebrow("BOOK YOUR VISIT") + '<h1>Онлайн-запись<em>.</em></h1><p>Выбери услугу, мастера и свободное время.</p></section>' +
    '<section class="booking-layout"><div class="booking-form panel">' +
    '<div class="step-label"><b>01</b><span>УСЛУГА И МАСТЕР</span></div>' +
    '<label class="field"><span>Услуга</span><select id="book-service"><option value="">Выбрать услугу</option>' + serviceOptions + '</select></label>' +
    '<label class="field"><span>Мастер</span><select id="book-barber"><option value="">Выбрать мастера</option>' + barberOptions + '</select></label>' +
    '<div class="step-label"><b>02</b><span>ДАТА И ВРЕМЯ</span></div>' +
    '<label class="field"><span>Дата визита</span><input id="book-date" type="date" min="' + minDate + '" max="' + maxDate + '" value="' + esc(state.selectedDate || minDate) + '"></label>' +
    '<div id="slot-area" class="slot-area"><span class="muted">Сначала выбери услугу и мастера.</span></div>' +
    '<div class="step-label"><b>03</b><span>КОНТАКТЫ</span></div>' +
    '<label class="field"><span>Твоё имя</span><input id="book-name" type="text" maxlength="80" placeholder="Как к тебе обращаться" value="' + esc(telegramName) + '"></label>' +
    '<label class="field"><span>Номер телефона</span><input id="book-phone" type="tel" maxlength="24" placeholder="+7 900 000-00-00"></label>' +
    '<button class="button button-light button-wide" id="book-submit" type="button" disabled>Подтвердить запись ' + icon("arrow") + '</button>' +
    '<p class="form-note">Оплата в приложении не требуется. Администратор получит уведомление о записи.</p></div>' +
    '<aside class="booking-aside"><div class="summary-card"><span class="tiny-label">PRIME / BOOKING</span><h2>Твой визит<br><em>начинается здесь.</em></h2><div class="summary-line"><span>Рабочее время</span><strong>10:30 — 20:00</strong></div><div class="summary-line"><span>Длительность слота</span><strong>60 минут</strong></div><div class="summary-line"><span>Запись</span><strong>Бесплатно</strong></div></div><p class="muted small">Свободное время обновляется после подтверждения каждой записи. Владелец также может вручную закрыть слот, занятый по телефону.</p></aside></section>');
  setupBooking();
}

function setupBooking() {
  const service = document.getElementById("book-service");
  const barber = document.getElementById("book-barber");
  const date = document.getElementById("book-date");
  const area = document.getElementById("slot-area");
  const submit = document.getElementById("book-submit");
  if (!service || !barber || !date) return;
  service.addEventListener("change", () => { state.selectedService = service.value; updateSubmit(); });
  barber.addEventListener("change", () => { state.selectedBarber = barber.value; state.selectedTime = ""; loadSlots(); });
  date.addEventListener("change", () => { state.selectedDate = date.value; state.selectedTime = ""; loadSlots(); });
  function updateSubmit() { submit.disabled = !(state.selectedService && state.selectedBarber && state.selectedDate && state.selectedTime); }
  async function loadSlots() {
    if (!state.selectedBarber) { area.innerHTML = '<span class="muted">Выбери мастера, чтобы увидеть свободное время.</span>'; updateSubmit(); return; }
    area.innerHTML = '<span class="muted">Загружаем свободное время…</span>';
    try {
      const result = await api("/api/slots?date=" + encodeURIComponent(date.value) + "&barberId=" + encodeURIComponent(state.selectedBarber));
      area.innerHTML = '<div class="slots-title">СВОБОДНОЕ ВРЕМЯ · ' + esc(dateLabel(date.value)) + '</div><div class="slots-grid">' +
        result.slots.map(slot => '<button class="slot-button' + (slot.available ? "" : " slot-busy") + (state.selectedTime === slot.time ? " slot-selected" : "") + '" data-time="' + slot.time + '"' + (slot.available ? "" : " disabled") + '>' + slot.time + '</button>').join("") + '</div>' +
        '<p class="small muted">Слот длится один час. Последнее стандартное начало — 18:30.</p>';
      area.querySelectorAll("[data-time]").forEach(button => button.addEventListener("click", () => {
        state.selectedTime = button.dataset.time;
        area.querySelectorAll("[data-time]").forEach(item => item.classList.toggle("slot-selected", item.dataset.time === state.selectedTime));
        updateSubmit();
      }));
    } catch (error) {
      area.innerHTML = '<p class="notice notice-warn">' + esc(error.message) + '</p>';
    }
    updateSubmit();
  }
  submit.addEventListener("click", async () => {
    const name = document.getElementById("book-name").value.trim();
    const phone = document.getElementById("book-phone").value.trim();
    if (name.length < 2 || phone.replace(/\D/g, "").length < 7) return toast("Укажи имя и корректный номер телефона.", "error");
    submit.disabled = true;
    submit.textContent = "Отправляем запись…";
    try {
      await api("/api/appointments", { method: "POST", body: JSON.stringify({
        clientName: name, phone, serviceId: state.selectedService, barberId: state.selectedBarber,
        date: date.value, time: state.selectedTime
      }) });
      shell('<section class="success-state"><div class="success-mark">✓</div><span class="tiny-label">BOOKING CONFIRMED</span><h1>До встречи<em>.</em></h1><p>Запись подтверждена. Администратор PRIME получил уведомление.</p><a class="button button-light" href="/my-bookings" data-link>Мои записи ' + icon("arrow") + '</a><a class="text-link" href="/" data-link>На главную</a></section>');
      if (tg && tg.HapticFeedback) tg.HapticFeedback.notificationOccurred("success");
    } catch (error) {
      toast(error.message, "error");
      submit.disabled = false;
      submit.innerHTML = 'Подтвердить запись ' + icon("arrow");
      await loadSlots();
    }
  });
  if (!state.barbers.length) {
    area.innerHTML = '<p class="notice notice-warn">Список мастеров ещё не настроен. Администратор добавит барберов в панели PRIME, после этого откроется онлайн-запись.</p>';
    submit.disabled = true;
  } else {
    if (state.selectedBarber) loadSlots();
  }
  updateSubmit();
}

function renderMyBookings() {
  const user = tg && tg.initDataUnsafe ? tg.initDataUnsafe.user : null;
  shell('<section class="page-heading">' + sectionEyebrow("YOUR VISITS") + '<h1>Мои записи<em>.</em></h1><p>Проверь детали предстоящего визита.</p></section>' +
    '<section class="panel lookup-panel"><label class="field"><span>Номер телефона</span><input id="lookup-phone" type="tel" placeholder="+7 900 000-00-00"></label><button class="button button-light" id="lookup-submit">Найти запись</button><div id="booking-results"></div></section>');
  const button = document.getElementById("lookup-submit");
  const phone = document.getElementById("lookup-phone");
  const results = document.getElementById("booking-results");
  if (user && user.first_name) phone.placeholder = "Введите телефон, указанный при записи";
  button.addEventListener("click", async () => {
    const query = "/api/my-appointments?phone=" + encodeURIComponent(phone.value.trim());
    results.innerHTML = '<p class="muted">Ищем записи…</p>';
    try {
      const data = await api(query);
      if (!data.appointments.length) return results.innerHTML = '<p class="empty-state">Активных записей не найдено.</p>';
      results.innerHTML = data.appointments.map(item => '<article class="appointment-card"><div><span class="tiny-label">' + esc(new Date(item.start_at).toLocaleString("ru-RU")) + '</span><h3>' + esc(item.service && item.service.name || "Услуга") + '</h3><p>' + esc(item.barber && item.barber.name || "Мастер") + '</p></div><strong>' + esc(item.status) + '</strong></article>').join("");
    } catch (error) { results.innerHTML = '<p class="notice notice-warn">' + esc(error.message) + '</p>'; }
  });
}

function renderAbout() {
  const config = state.config || {};
  shell('<section class="page-heading">' + sectionEyebrow("ABOUT PRIME") + '<h1>Стиль.<br><em>Качество.</em><br>Детали.</h1><p>Пространство мужского стиля и точной работы.</p></section>' +
    '<section class="about-grid"><article class="photo-card about-photo"><img src="/assets/prime-photo-02.jpg" alt="PRIME BARBERSHOP"><div class="photo-shade"></div><div class="photo-copy"><span>EST. 2026</span><h2>Made with<br>precision.</h2></div></article><div class="about-copy"><span class="tiny-label">OUR APPROACH</span><h2>Твой стиль<br>— наш стандарт.</h2><p>Внимание к деталям, чистая техника и уважение к индивидуальности. Выбирай услугу и записывайся в удобное время.</p><div class="summary-line"><span>Часы работы</span><strong>' + esc(config.openingTime || "10:30") + ' — ' + esc(config.closingTime || "20:00") + '</strong></div><div class="summary-line"><span>Адрес</span><strong>' + esc(config.businessAddress || "Уточняется") + '</strong></div><div class="summary-line"><span>Телефон</span><strong>' + esc(config.businessPhone || "Уточняется") + '</strong></div><a class="button button-light" href="/booking" data-link>Записаться ' + icon("arrow") + '</a></div></section>');
}

async function renderAdmin() {
  const module = await import("/admin.js");
  await module.mount(app, { initData, api, esc, money, dateToday, toast, icon });
}

async function load() {
  try {
    const [servicesResult, barbersResult, configResult] = await Promise.all([
      api("/api/services"), api("/api/barbers"), api("/api/config")
    ]);
    state.services = servicesResult.services || [];
    state.barbers = barbersResult.barbers || [];
    state.config = configResult || {};
  } catch (error) { console.error(error); }
  const route = location.pathname.replace(/\/+$/, "") || "/";
  if (route === "/services") renderServices();
  else if (route === "/booking") renderBooking();
  else if (route === "/my-bookings") renderMyBookings();
  else if (route === "/about") renderAbout();
  else if (route === "/admin") await renderAdmin();
  else renderHome();
}

document.addEventListener("click", event => {
  const anchor = event.target.closest("a[data-link]");
  if (!anchor || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  history.pushState({}, "", anchor.getAttribute("href"));
  window.scrollTo({ top: 0, behavior: "smooth" });
  load();
});
window.addEventListener("popstate", load);
load();