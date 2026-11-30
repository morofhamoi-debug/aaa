import { createFighterManager } from "./fighters.js";

const tg = window.Telegram?.WebApp || null;
const initData = tg?.initData || "";
const state = { user:null, isAdmin:false, page:"events", tournament:null, fight:null, returnAdmin:false, paymentsEnabled:false, myForecasts:[], subscribed:false };
const main = document.getElementById("mainView");
const modalRoot = document.getElementById("modalRoot");
const toast = document.getElementById("toast");
let toastTimer;
if (tg) { tg.ready(); tg.expand(); try { tg.setHeaderColor("#09090b"); tg.setBackgroundColor("#09090b"); } catch {} }

function haptic() { try { tg?.HapticFeedback?.impactOccurred("light"); } catch {} }
function say(text) { toast.textContent = text; toast.classList.add("show"); clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.classList.remove("show"), 3200); }
function esc(value) { return String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
function date(value) { const d = new Date(value); return Number.isNaN(d.getTime()) ? "Дата уточняется" : new Intl.DateTimeFormat("ru-RU",{day:"numeric",month:"long",year:"numeric"}).format(d); }
function time(value) { const d = new Date(value); return Number.isNaN(d.getTime()) ? "" : new Intl.DateTimeFormat("ru-RU",{hour:"2-digit",minute:"2-digit"}).format(d); }
function tournamentStatus(value) {
  const labels = {draft:"Черновик",published:"Опубликован",finished:"Завершён",archived:"Скрыт",upcoming:"Предстоит",scheduled:"Предстоит",pending:"Предстоит",active:"Идёт",in_progress:"Идёт",completed:"Завершён",cancelled:"Отменён"};
  return labels[String(value || "").toLowerCase()] || "Статус уточняется";
}
function forecastStatus(value) {
  const labels = {pending:"Ожидается",win:"Победа",loss:"Поражение",void:"Без результата"};
  return labels[String(value || "").toLowerCase()] || "Не указан";
}
function auditEntity(value) {
  const labels = {tournament:"Турнир",fight:"Поединок",fighter:"Боец",forecast:"Прогноз",user:"Пользователь"};
  return labels[String(value || "").toLowerCase()] || "Другое";
}
function auditAction(value) {
  const labels = {
    tournament_created:"Создан турнир",tournament_updated:"Изменён турнир",
    fighter_created:"Добавлен боец",fighter_updated:"Изменён профиль бойца",fighter_deleted:"Удалён боец",
    fight_created:"Добавлен поединок",fight_updated:"Изменён поединок",
    forecast_created:"Создан прогноз",forecast_result_confirmed:"Подтверждён результат прогноза",
    forecast_payment_received:"Получена оплата прогноза",forecast_payment_refunded:"Возвращена оплата прогноза",
    tournament_deleted:"Удалён турнир",tournament_archived_with_sales:"Турнир архивирован с продажами",
    fight_deleted:"Удалён поединок",fight_archived_with_sales:"Поединок архивирован с продажами",
    forecast_deleted:"Удалён прогноз",forecast_archived_with_sales:"Прогноз архивирован с продажами"
  };
  return labels[String(value || "").toLowerCase()] || "Изменение";
}
async function api(url, opts = {}) {
  const headers = {...(opts.headers || {})};
  if (initData) headers["x-telegram-init-data"] = initData;
  let body = opts.body;
  if (body !== undefined) { headers["Content-Type"] = "application/json"; body = JSON.stringify(body); }
  const response = await fetch(url,{...opts,headers,body});
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Ошибка запроса.");
  return data;
}
function setNav(key) { document.querySelectorAll(".nav").forEach(el => el.classList.toggle("active",el.dataset.page === key)); }
function empty(title, text) { return '<div class="empty"><div class="empty-icon">⌁</div><h3>'+esc(title)+'</h3><p>'+esc(text)+'</p></div>'; }
function avatar(url,name,cls="") {
  return url ? '<img class="'+cls+'" src="'+esc(url)+'" alt="'+esc(name||"")+'" loading="lazy">' : '<div class="avatar-placeholder '+cls+'">'+esc(String(name||"U").charAt(0).toUpperCase())+'</div>';
}
function backButton(fn) { document.getElementById("back")?.addEventListener("click",()=>{haptic();fn();}); }
function showModal(title,content) {
  modalRoot.innerHTML = '<div class="modal-backdrop" id="backdrop"><section class="modal-panel" role="dialog" aria-modal="true"><div class="modal-head"><h3>'+esc(title)+'</h3><button class="modal-close" id="modalClose">×</button></div><div class="modal-body" id="modalBody">'+content+'</div></section></div>';
  document.getElementById("modalClose").onclick = closeModal;
  document.getElementById("backdrop").onclick = e => { if(e.target.id==="backdrop") closeModal(); };
}
function closeModal(){modalRoot.innerHTML="";}
function inputField(label,id,value="",type="text",hint="") {
  return '<div class="field"><label for="'+id+'">'+esc(label)+'</label><input id="'+id+'" type="'+type+'" value="'+esc(value)+'">'+(hint?'<small class="field-hint">'+esc(hint)+'</small>':"")+'</div>';
}
function showMainNavigation() {
  document.querySelector(".bottom-nav")?.classList.remove("subscription-hidden");
  main.classList.remove("subscription-screen");
}
function renderTelegramRequired() {
  document.querySelector(".bottom-nav")?.classList.add("subscription-hidden");
  main.classList.add("subscription-screen");
  main.innerHTML = '<section class="subscription-gate"><div class="subscription-gate-card"><div class="subscription-brand">ROUND<span>UFC ANALYTICS</span></div><div class="subscription-gate-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/></svg></div><p class="subscription-eyebrow">ДОСТУП К ПЛАТФОРМЕ</p><h1>Откройте ROUND через Telegram</h1><p class="subscription-description">Для проверки подписки и входа в приложение откройте Mini App из нашего Telegram-бота.</p></div></section>';
}
function renderSubscriptionGate(message = "") {
  document.querySelector(".bottom-nav")?.classList.add("subscription-hidden");
  main.classList.add("subscription-screen");
  main.innerHTML = '<section class="subscription-gate"><div class="subscription-gate-card"><div class="subscription-brand">ROUND<span>UFC ANALYTICS</span></div><div class="subscription-gate-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/></svg></div><p class="subscription-eyebrow">ДОСТУП К ПЛАТФОРМЕ</p><h1>Вы не подписаны</h1><p class="subscription-description">Чтобы пользоваться ROUND, подпишитесь на наш Telegram-канал.</p><div class="subscription-channel"><span class="subscription-channel-mark">●</span><span><strong>@khamoi</strong><small>Официальный канал</small></span></div><button class="subscription-primary" id="subscriptionOpenChannel" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg>Подписаться на канал</button><button class="subscription-secondary" id="subscriptionCheck" type="button">Я подписался — проверить</button><p class="subscription-feedback" id="subscriptionFeedback" role="status" aria-live="polite">'+(message?esc(message):'После подписки вернитесь сюда и нажмите «Проверить».')+'</p><p class="subscription-footnote">Доступ откроется сразу после подтверждения подписки.</p></div></section>';
  document.getElementById("subscriptionOpenChannel")?.addEventListener("click", () => {
    haptic();
    if (tg?.openTelegramLink) tg.openTelegramLink("https://t.me/khamoi");
    else window.open("https://t.me/khamoi", "_blank", "noopener");
  });
  document.getElementById("subscriptionCheck")?.addEventListener("click", async event => {
    haptic();
    const button = event.currentTarget;
    const feedback = document.getElementById("subscriptionFeedback");
    button.disabled = true;
    button.textContent = "Проверяем подписку…";
    if (feedback) feedback.textContent = "Обращаемся к Telegram для проверки статуса.";
    try {
      const result = await api("/api/subscription/status");
      state.subscribed = Boolean(result.subscribed);
      if (state.subscribed) {
        if (feedback) feedback.textContent = "Подписка подтверждена. Открываем ROUND…";
        await enterApp();
      } else if (feedback) {
        feedback.textContent = "Подписка пока не найдена. Подпишитесь на @khamoi и попробуйте ещё раз.";
      }
    } catch (error) {
      if (feedback) feedback.textContent = error.message || "Не удалось проверить подписку. Попробуйте ещё раз.";
    } finally {
      if (button.isConnected) {
        button.disabled = false;
        button.textContent = "Я подписался — проверить";
      }
    }
  });
}
async function enterApp() {
  const result = await api("/api/auth/telegram",{method:"POST",body:{initData}});
  state.user=result.user;
  state.isAdmin=Boolean(result.isAdmin);
  state.subscribed=true;
  showMainNavigation();
  document.getElementById("telegramNotice")?.classList.add("hidden");
  await renderEvents();
}
async function boot() {
  document.querySelector(".bottom-nav")?.classList.add("subscription-hidden");
  if (!initData) {
    renderTelegramRequired();
    return;
  }
  try {
    const config=await api("/api/config");
    state.paymentsEnabled=Boolean(config.paymentsEnabled);
    const subscription=await api("/api/subscription/status");
    state.subscribed=Boolean(subscription.subscribed);
    if (!state.subscribed) {
      renderSubscriptionGate();
      return;
    }
    await enterApp();
  } catch (error) {
    renderSubscriptionGate(error.message || "Не удалось проверить подписку.");
  }
}
async function renderEvents() {
  state.page="events";setNav("events");
  main.innerHTML='<section class="section"><div class="section-title"><h2>Ближайшие турниры</h2><span>Загрузка…</span></div><div class="event-grid"><div class="skeleton"></div><div class="skeleton"></div></div></section>';
  try {
    const events=await api("/api/tournaments");
    const cards=events.map(e=>{
      const dateText=date(e.event_date);
      const title = String(e.title || "Турнир").replace(/^UFC\s*/i,"");
      return '<article class="event-card" data-event="'+esc(e.id)+'"><div class="event-art">'+(e.poster_url?'<img src="'+esc(e.poster_url)+'" alt="">':"")+'</div><div class="event-body"><div class="event-meta"><span>'+esc(dateText)+'</span></div><div class="event-title-row"><span class="event-org">UFC</span><h3>'+esc(title)+'</h3></div><div class="event-place">'+esc([e.venue,e.location].filter(Boolean).join(" · ")||"Место проведения уточняется")+'</div><div class="event-foot"><span>Открыть турнир</span><span class="arrow">↗</span></div></div></article>';
    }).join("");
    main.innerHTML='<section class="section" id="events"><div class="section-title"><h2>Ближайшие турниры</h2><div class="event-section-actions"><span>Турниров: '+events.length+'</span>'+(state.isAdmin?'<button class="primary-btn" id="createTournament">+ Создать турнир</button>':'')+'</div></div>'+(state.isAdmin?'<p class="owner-flow-note">Сначала добавь бойцов во вкладке «Бойцы», затем создай турнир и выбери участников из готового списка.</p>':'')+'<div class="event-grid">'+(cards||empty("Турниры пока не добавлены","Здесь появятся турниры UFC после публикации владельцем."))+'</div><p class="legal">Информация о спорте и поединках. Приложение не принимает ставки и не гарантирует исходы боёв.</p></section>';
    document.getElementById("createTournament")?.addEventListener("click",()=>{haptic();eventForm();});
    document.querySelectorAll("[data-event]").forEach(el=>el.addEventListener("click",()=>{haptic();openEvent(el.dataset.event,false);}));
  } catch(e) { main.innerHTML=empty("Не удалось загрузить турниры",e.message); }
}
async function openEvent(id,admin=false) {
  try {
    const event=await api((admin?"/api/admin/tournaments/":"/api/tournaments/")+id);
    state.tournament=event;state.page="event";state.returnAdmin=admin;setNav("");
    const fights=event.fights||[];
    const rows=fights.map(f=>{
      const r=f.red_fighter||{},b=f.blue_fighter||{};
      return '<article class="fight-card" data-fight="'+esc(f.id)+'"><div class="fight-card-top"><span>'+(f.is_main_event?'<b class="main-tag">ГЛАВНЫЙ БОЙ</b>':"БОЙ "+String(f.card_order).padStart(2,"0"))+'</span><span>'+esc(tournamentStatus(f.status).toUpperCase())+'</span></div><div class="fighter-pair"><div class="fighter-mini">'+avatar(r.photo_url,r.full_name)+'<strong>'+esc(r.full_name||"Боец")+'</strong></div><div class="versus">ПРОТИВ</div><div class="fighter-mini">'+avatar(b.photo_url,b.full_name)+'<strong>'+esc(b.full_name||"Боец")+'</strong></div></div><div class="weight-label">'+esc(f.weight_class||"Весовая категория не указана")+' · '+Number(f.rounds||3)+' раунда</div>'+(admin?'<div class="fight-admin-actions"><button class="danger-btn" data-delete-fight="'+esc(f.id)+'" type="button">Удалить бой</button></div>':"")+'</article>';
    }).join("");
    main.innerHTML='<div class="page-head"><button class="back" id="back">←</button><div><h2>'+esc(event.title)+'</h2><p>Карточка турнира</p></div></div><section class="event-banner">'+(event.poster_url?'<img src="'+esc(event.poster_url)+'" alt="">':"")+'<p class="eyebrow">UFC · '+esc(tournamentStatus(event.status).toUpperCase())+'</p><h1>'+esc(event.title)+'</h1><p>'+date(event.event_date)+' · '+time(event.event_date)+' · '+esc([event.venue,event.location].filter(Boolean).join(", ")||"Место уточняется")+'</p></section><div class="section-title"><div><p class="eyebrow">КАРТОЧКА БОЁВ</p><h2>Поединки</h2></div><span>Поединков: '+fights.length+'</span></div>'+(admin?'<div class="admin-head"><h3>Карточка турнира</h3><div class="admin-actions"><button class="primary-btn" id="addFight">+ Добавить бой</button><button class="danger-btn" id="deleteTournament">Удалить турнир</button></div></div>':"")+'<div class="fight-list">'+(rows||empty("Карточка ещё не заполнена","Поединки появятся здесь после добавления администратором."))+'</div>';
    backButton(()=>admin?renderAdmin("tournaments"):renderEvents());
    document.querySelectorAll("[data-fight]").forEach(el=>el.addEventListener("click",()=>openFight(el.dataset.fight,admin)));
    document.querySelectorAll("[data-delete-fight]").forEach(button=>button.addEventListener("click",async ev=>{
      ev.stopPropagation();
      if(!confirm("Удалить этот бой? Если у него уже купили прогноз, бой и прогнозы будут архивированы, а доступ покупателей сохранится."))return;
      try{const result=await api("/api/admin/fights/"+button.dataset.deleteFight,{method:"DELETE"});say(result.message||"Бой удалён.");openEvent(event.id,true);}
      catch(error){say(error.message);}
    }));
    document.getElementById("deleteTournament")?.addEventListener("click",async()=>{
      if(!confirm("Удалить турнир вместе с его боями? Если в нём уже покупали прогнозы, турнир будет архивирован, а доступ покупателей сохранится."))return;
      try{const result=await api("/api/admin/tournaments/"+event.id,{method:"DELETE"});say(result.message||"Турнир удалён.");renderAdmin("tournaments");}
      catch(error){say(error.message);}
    });
    document.getElementById("addFight")?.addEventListener("click",()=>fightWizard(event.id,fights.length+1));
  } catch(e) { say(e.message); admin?renderAdmin("tournaments"):renderEvents(); }
}
async function openFight(id,admin=false) {
  try {
    const fight=await api((admin?"/api/admin/fights/":"/api/fights/")+id);
    state.fight=fight;state.returnAdmin=admin;await renderFight(fight,admin);
  } catch(e) { say(e.message); }
}
function stat(label,left,right) {
  return '<div class="stat-row"><div class="stat-value">'+esc(left??"—")+'</div><div class="stat-label">'+esc(label)+'</div><div class="stat-value">'+esc(right??"—")+'</div></div>';
}
async function openForecast(id) {
  try {
    const result = await api("/api/forecasts/" + id);
    if (result.locked) {
      const price = Number(result.forecast.price_stars||0);
      showModal(result.forecast.title,
        '<div class="forecast-buy-dialog"><div class="forecast-lock-icon">⌑</div><h3>Прогноз закрыт</h3><p>Полный анализ и имя победителя станут доступны после покупки.</p><div class="stars-price">'+price.toLocaleString("ru-RU")+' ⭐</div><label class="terms-check"><input id="purchaseTerms" type="checkbox"><span>Я прочитал(а) и принимаю условия покупки цифрового материала.</span></label><button class="primary-btn" id="modalBuyForecast" disabled>'+(state.paymentsEnabled?'Оплатить '+price.toLocaleString("ru-RU")+' ⭐':'Покупка временно отключена')+'</button><small class="field-hint">'+(state.paymentsEnabled?'После нажатия откроется окно оплаты самого Telegram.':'Платежи не включены для этой версии приложения.')+'</small><p class="field-hint">ROUND продаёт цифровой аналитический материал. Это мнение автора, а не ставка или гарантия результата. Поддержка по оплате: /paysupport.</p></div>');
      const terms=document.getElementById("purchaseTerms");
      const payButton=document.getElementById("modalBuyForecast");
      terms?.addEventListener("change",()=>{if(payButton)payButton.disabled=!terms.checked||!state.paymentsEnabled;});
      payButton?.addEventListener("click",event=>buyForecast(id,event.currentTarget));
      return;
    }
    const f=result.forecast||{};
    const body='<div class="'+(result.purchased?'forecast-owned':'')+'"><div class="winner-label">ПОБЕДИТЕЛЬ ПРОГНОЗА</div><div class="winner-highlight">'+esc(f.prediction||"Не указан")+'</div>'+(f.method?'<div class="forecast-pick">'+esc(f.method)+'</div>':"")+'<p class="field-hint">'+esc(f.teaser||"")+'</p><div class="forecast-analysis">'+esc(f.analysis||"")+'</div>'+(result.purchased?'<div class="purchase-confirmation">✓ Покупка подтверждена · доступ сохранён</div>':"")+'</div>';
    showModal(f.title,body);
  } catch(e) { say(e.message); }
}
async function buyForecast(id, button=null) {
  if (!state.paymentsEnabled) {
    say("Покупка временно отключена. Полный текст остаётся защищённым.");
    return;
  }
  if (!initData || !tg?.openInvoice) {
    say("Откройте ROUND внутри Telegram, чтобы оплатить прогноз.");
    return;
  }
  if (!document.getElementById("purchaseTerms")?.checked) {
    say("Перед оплатой подтвердите согласие с условиями покупки.");
    return;
  }
  await createForecastInvoice(id, button);
}
async function createForecastInvoice(id, button=null) {
  const originalLabel = button?.textContent || "Оплатить";
  if (button) { button.disabled=true; button.textContent="Создаём счёт…"; }
  try {
    const invoice = await api("/api/forecasts/"+id+"/invoice",{method:"POST",body:{terms_accepted:true}});
    if (invoice.purchased) { closeModal(); await openForecast(id); await renderAccess(false); return; }
    if (!invoice.invoice_url) throw new Error("Telegram не вернул ссылку на счёт. Попробуйте ещё раз.");
    closeModal();
    tg.openInvoice(invoice.invoice_url, async status => {
      if (status === "paid") {
        say("Telegram подтвердил оплату. Открываем прогноз…");
        for (let attempt=0;attempt<8;attempt++) {
          try {
            const unlocked=await api("/api/forecasts/"+id);
            if (!unlocked.locked) {
              state.myForecasts=await api("/api/my-forecasts").catch(()=>state.myForecasts);
              if (state.page==="fight" && state.fight) await renderFight(state.fight,false);
              await openForecast(id);
              return;
            }
          } catch {}
          await new Promise(resolve=>setTimeout(resolve,900));
        }
        say("Платёж получен. Откройте «Мои прогнозы» через несколько секунд.");
      } else if (status === "cancelled") {
        say("Оплата отменена. Деньги не списаны.");
      } else if (status === "failed") {
        say("Не удалось выполнить платёж. Попробуйте ещё раз.");
      } else if (status === "pending") {
        say("Платёж обрабатывается. Доступ откроется после подтверждения Telegram.");
      }
    });
  } catch(e) {
    say(e.message);
    if (button?.isConnected) { button.disabled=false; button.textContent=originalLabel; }
  }
}
async function renderFight(f,admin=false) {
  state.page="fight";
  const r=f.red_fighter||{},b=f.blue_fighter||{};
  const forecastById=new Map((f.forecasts||[]).map(item=>[item.id,item]));
  if (!admin && state.user) {
    try { state.myForecasts=await api("/api/my-forecasts"); } catch { state.myForecasts=[]; }
  }
  const ownedMap=new Map((state.myForecasts||[]).map(item=>[item.forecast?.id,item]));
  const record=x=>[x.wins||0,x.losses||0,x.draws||0].join("–")+" · ПОБЕДЫ – ПОРАЖЕНИЯ – НИЧЬИ";
  const list=(f.forecasts||[]).map(x=>{
    const price=Number(x.price_stars||0);
    const owned=ownedMap.get(x.id);
    const result=x.result_status!=="pending"?'<span class="chip '+(x.result_status==="win"?"win":"loss")+'">'+esc(forecastStatus(x.result_status).toUpperCase())+'</span>':'<span class="chip">ОЖИДАЕТСЯ</span>';
    if (price>0 && !owned && !admin) {
      return '<article class="forecast-card forecast-locked"><div class="forecast-top"><h3>'+esc(x.title)+'</h3><span class="chip">ЗАКРЫТЫЙ ПРОГНОЗ</span></div><div class="forecast-teaser">'+esc(x.teaser||"Авторский аналитический материал по этому поединку.")+'</div><div class="forecast-blur-wrap"><div class="forecast-blur-content"><span>ПОБЕДИТЕЛЬ</span><strong>████████████</strong><span>ПОЛНЫЙ АНАЛИЗ</span><strong>████████████████</strong><p>Тактика · сценарии · разбор боя</p></div><div class="forecast-lock-layer"><div class="forecast-lock-mark">⌑</div><strong>Прогноз скрыт</strong><span>Откройте полный материал</span><div class="stars-price">'+price.toLocaleString("ru-RU")+' ⭐</div><button class="primary-btn forecast-buy" data-id="'+esc(x.id)+'" '+(state.paymentsEnabled?'':'disabled')+'>'+(state.paymentsEnabled?'Открыть и оплатить':'Покупка временно отключена')+'</button></div></div><div class="forecast-foot"><span>'+(x.published_at?'Опубликован':'Аналитический материал')+'</span><b>'+price.toLocaleString("ru-RU")+' ⭐</b></div></article>';
    }
    const winner=owned?.forecast?.prediction || x.prediction || "";
    const method=owned?.forecast?.method || x.method || "";
    const actionText=price>0&&owned?"Открыть купленный прогноз":"Открыть анализ";
    return '<article class="forecast-card '+(price>0&&owned?'forecast-owned':'')+'"><div class="forecast-top"><h3>'+esc(x.title)+'</h3>'+result+'</div>'+(winner?'<div class="winner-label">ПОБЕДИТЕЛЬ</div><div class="winner-highlight">'+esc(winner)+'</div>':"")+(method?'<div class="forecast-pick">'+esc(method)+'</div>':"")+'<div class="forecast-teaser">'+esc(x.teaser||"Авторский разбор поединка.")+'</div><div class="forecast-foot"><span>'+(x.confidence?"Уверенность автора: "+x.confidence+"/10":"Аналитический материал")+'</span><b>'+(price?price.toLocaleString("ru-RU")+" ⭐":"БЕСПЛАТНО")+'</b></div><button class="secondary-btn forecast-open" data-id="'+esc(x.id)+'" style="width:100%;margin-top:10px">'+actionText+'</button></article>';
  }).join("");
  main.innerHTML='<div class="page-head"><button class="back" id="back">←</button><div><h2>Сравнение бойцов</h2><p>'+esc(f.tournament?.title||"UFC")+' · '+esc(f.weight_class||"Поединок")+'</p></div></div><div class="showdown"><article class="fighter-panel"><div class="fighter-photo">'+avatar(r.photo_url,r.full_name)+'</div><div class="fighter-name"><h2>'+esc(r.full_name)+'</h2>'+(r.nickname?'<div class="nickname">'+esc("“"+r.nickname+"”")+'</div>':'')+'<div class="record">'+record(r)+'</div></div></article><article class="fighter-panel blue"><div class="fighter-photo">'+avatar(b.photo_url,b.full_name)+'</div><div class="fighter-name"><h2>'+esc(b.full_name)+'</h2>'+(b.nickname?'<div class="nickname">'+esc("“"+b.nickname+"”")+'</div>':'')+'<div class="record">'+record(b)+'</div></div></article></div><div class="stats"><div class="stats-title">СРАВНЕНИЕ ХАРАКТЕРИСТИК</div>'+stat("РОСТ · СМ",r.height_cm,b.height_cm)+stat("ВЕС · КГ",r.weight_kg,b.weight_kg)+stat("ВОЗРАСТ",r.age_years,b.age_years)+stat("РАЗМАХ РУК · СМ",r.reach_cm,b.reach_cm)+stat("СТОЙКА",r.stance,b.stance)+stat("ПОБЕДЫ",r.wins,b.wins)+stat("ПОРАЖЕНИЯ",r.losses,b.losses)+stat("НИЧЬИ",r.draws,b.draws)+stat("ПОБЕДЫ KO / TKO",r.ko_wins,b.ko_wins)+stat("ПОБЕДЫ САБМИШЕНОМ",r.submission_wins,b.submission_wins)+'</div><section class="forecast-section"><div class="section-title"><div><p class="eyebrow">АНАЛИЗ ПОЕДИНКА</p><h2>Прогнозы и анализ</h2></div>'+(admin?'<button class="primary-btn" id="newForecast">+ Добавить</button>':"")+'</div>'+(list||empty("Аналитика пока не опубликована","Разборы поединков появятся здесь после публикации владельцем."))+'</section><p class="legal">Прогноз — мнение автора, а не гарантия результата. ROUND публикует спортивную аналитику, а не принимает ставки.</p>';
  backButton(()=>openEvent(f.tournament_id,admin));
  document.getElementById("newForecast")?.addEventListener("click",()=>forecastForm(f));
  document.querySelectorAll(".forecast-open").forEach(button=>button.addEventListener("click",async()=>{
    if(admin){
      const item=forecastById.get(button.dataset.id);
      if(item){showModal(item.title,'<div class="winner-label">ПОБЕДИТЕЛЬ ПРОГНОЗА</div><div class="winner-highlight">'+esc(item.prediction)+'</div><p class="field-hint">'+esc(item.method||"")+'</p><div class="forecast-analysis">'+esc(item.analysis)+'</div>');}
      return;
    }
    await openForecast(button.dataset.id);
  }));
  document.querySelectorAll(".forecast-buy").forEach(button=>button.addEventListener("click",()=>openForecast(button.dataset.id)));
}
function modalField(label,id,value="",type="text",hint="") {
  return '<div class="field"><label for="'+id+'">'+esc(label)+'</label><input id="'+id+'" type="'+type+'" value="'+esc(value)+'">'+(hint?'<small class="field-hint">'+esc(hint)+'</small>':"")+'</div>';
}
async function fileBase64(file) {
  return await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(",")[1]||"");reader.onerror=reject;reader.readAsDataURL(file);});
}
async function upload(file,scope) {
  if(!file)return null;
  if(!["image/png","image/webp","image/jpeg"].includes(file.type))throw new Error("Выберите PNG, WebP или JPEG.");
  if(file.size>10*1024*1024)throw new Error("Файл больше 10 МБ.");
  return await api("/api/admin/upload",{method:"POST",body:{data_base64:await fileBase64(file),mime_type:file.type,scope}});
}
async function loadFighterDirectory() {
  const fighters = [];
  let offset = 0;
  const pageSize = 250;
  let page;
  do {
    page = await api("/api/fighters?limit=" + pageSize + "&offset=" + offset);
    if (!Array.isArray(page)) throw new Error("Сервер вернул некорректный список бойцов.");
    fighters.push(...page);
    offset += page.length;
  } while (page.length === pageSize);
  return fighters;
}

const fighterManager = createFighterManager({
  api, haptic, say, esc, avatar, upload, main, setNav,
  isAdmin: () => state.isAdmin, showModal, closeModal
});
async function renderAdmin(tab="tournaments") {
  if(!state.isAdmin){say("Нет доступа к админ-панели.");return;}
  state.page="admin";setNav("");
  main.innerHTML='<div class="admin-intro"><div><p class="eyebrow">УПРАВЛЕНИЕ</p><h1>Админ-панель</h1><p>Управление турнирами, бойцами и аналитикой</p></div><span class="status-owner">ВЛАДЕЛЕЦ</span></div><div class="admin-tabs"><button class="admin-tab '+(tab==="tournaments"?"active":"")+'" data-tab="tournaments">Турниры</button><button class="admin-tab '+(tab==="fighters"?"active":"")+'" data-tab="fighters">Бойцы</button><button class="admin-tab '+(tab==="forecasts"?"active":"")+'" data-tab="forecasts">Прогнозы</button><button class="admin-tab '+(tab==="purchases"?"active":"")+'" data-tab="purchases">Покупки</button><button class="admin-tab '+(tab==="audit"?"active":"")+'" data-tab="audit">Журнал</button></div><div id="adminContent"><div class="skeleton"></div></div>';
  document.querySelectorAll("[data-tab]").forEach(x=>x.onclick=()=>renderAdmin(x.dataset.tab));
  const content=document.getElementById("adminContent");
  try {
    if(tab==="tournaments"){
      const events=await api("/api/admin/tournaments");
      const rows=events.map(e=>'<div class="admin-row"><div class="admin-main"><strong>'+esc(e.title)+'</strong><small>'+date(e.event_date)+' · '+esc(tournamentStatus(e.status).toUpperCase())+'</small></div><div class="admin-actions"><button data-open="'+e.id+'">Бои</button><button data-edit="'+e.id+'">Изменить</button><button class="danger-btn" data-delete-event="'+e.id+'">Удалить</button></div></div>').join("");
      content.innerHTML='<div class="admin-head"><h3>Турниры ('+events.length+')</h3><button class="primary-btn" id="newEvent">+ Турнир</button></div>'+(rows||'<div class="empty-small">Турниров пока нет. Создай первый UFC-турнир.</div>');
      document.getElementById("newEvent").onclick=()=>eventForm();
      document.querySelectorAll("[data-open]").forEach(x=>x.onclick=()=>openEvent(x.dataset.open,true));
      document.querySelectorAll("[data-edit]").forEach(x=>x.onclick=()=>eventForm(events.find(e=>e.id===x.dataset.edit)));
      document.querySelectorAll("[data-delete-event]").forEach(button=>button.onclick=async()=>{
        if(!confirm("Удалить турнир вместе с боями? При наличии купленных прогнозов турнир будет архивирован и доступ не пропадёт."))return;
        try{const result=await api("/api/admin/tournaments/"+button.dataset.deleteEvent,{method:"DELETE"});say(result.message||"Турнир удалён.");renderAdmin("tournaments");}
        catch(error){say(error.message);}
      });
    } else if(tab==="fighters"){
      const fighters=await loadFighterDirectory();
      content.innerHTML='<div class="admin-head"><h3>База бойцов ('+fighters.length+')</h3><button class="primary-btn" id="newFighter">+ Добавить бойца</button></div>'+(fighters.map(x=>'<div class="admin-row">'+avatar(x.photo_url,x.full_name)+'<div class="admin-main"><strong>'+esc(x.full_name)+'</strong><small>'+esc([x.weight_class,x.organization,[x.wins||0,x.losses||0,x.draws||0].join("–")].filter(Boolean).join(" · "))+'</small></div><div class="admin-actions"><button data-open-fighter-admin="'+x.id+'">Профиль</button><button data-edit-fighter="'+x.id+'">Изменить</button></div></div>').join("")||'<div class="empty-small">База бойцов пуста.</div>');
      document.getElementById("newFighter").onclick=()=>fighterManager.create(()=>renderAdmin("fighters"));
      document.querySelectorAll("[data-open-fighter-admin]").forEach(button=>button.onclick=()=>fighterManager.openProfile(button.dataset.openFighterAdmin));
      document.querySelectorAll("[data-edit-fighter]").forEach(button=>button.onclick=()=>fighterManager.edit(button.dataset.editFighter,()=>renderAdmin("fighters")));
    } else if(tab==="forecasts"){
      const list=await api("/api/admin/forecasts");
      content.innerHTML='<div class="admin-head"><h3>Прогнозы ('+list.length+')</h3></div>'+(list.map(x=>'<div class="admin-row"><div class="admin-main"><strong>'+esc(x.title)+'</strong><small>'+esc(tournamentStatus(x.status).toUpperCase()+" · "+forecastStatus(x.result_status).toUpperCase()+" · "+Number(x.price_stars||0).toLocaleString("ru-RU")+" ⭐")+'</small></div><div class="admin-actions">'+(x.status==="published"&&x.result_status==="pending"?'<button data-result="'+x.id+'" data-value="win">ПОБЕДА</button><button data-result="'+x.id+'" data-value="loss">ПОРАЖЕНИЕ</button><button data-result="'+x.id+'" data-value="void">БЕЗ РЕЗУЛЬТАТА</button>':"")+'<button class="danger-btn" data-delete-forecast="'+x.id+'">Удалить</button></div></div>').join("")||'<div class="empty-small">Прогнозов пока нет.</div>')+'<p class="legal">Опубликованные прогнозы неизменяемы. При наличии покупателей материал архивируется, а доступ сохраняется.</p>';
      document.querySelectorAll("[data-result]").forEach(x=>x.onclick=async()=>{const labels={win:"победу",loss:"поражение",void:"отсутствие результата"};if(!confirm("Зафиксировать "+(labels[x.dataset.value]||"результат")+"? Изменить это будет нельзя."))return;try{await api("/api/admin/forecasts/"+x.dataset.result+"/result",{method:"PATCH",body:{result_status:x.dataset.value}});say("Результат сохранён.");renderAdmin("forecasts");}catch(e){say(e.message);}});
      document.querySelectorAll("[data-delete-forecast]").forEach(button=>button.onclick=async()=>{if(!confirm("Удалить или архивировать прогноз? Купившие его пользователи сохранят доступ."))return;try{const result=await api("/api/admin/forecasts/"+button.dataset.deleteForecast,{method:"DELETE"});say(result.message||"Прогноз удалён.");renderAdmin("forecasts");}catch(error){say(error.message);}});
    } else if(tab==="purchases"){
      const purchases=await api("/api/admin/purchases");
      const total=purchases.filter(p=>p.status==="paid").reduce((sum,p)=>sum+Number(p.stars_amount||0),0);
      content.innerHTML='<div class="admin-head"><h3>Покупки ('+purchases.length+')</h3><strong class="stars-price">'+total.toLocaleString("ru-RU")+' ⭐</strong></div>'+(purchases.map(p=>'<div class="admin-row"><div class="admin-main"><strong>'+esc(p.forecast_title_snapshot)+'</strong><small>Пользователь: '+esc(p.buyer_telegram_id)+' · '+Number(p.stars_amount).toLocaleString("ru-RU")+' ⭐ · '+esc(p.status.toUpperCase())+'</small><small>'+date(p.paid_at||p.created_at)+'</small></div>'+(p.status==="paid"?'<div class="admin-actions"><button class="danger-btn" data-refund="'+p.id+'" '+(state.paymentsEnabled?'':'disabled')+'>Возврат</button></div>':"")+'</div>').join("")||'<div class="empty-small">Покупок пока нет.</div>')+'<p class="legal">Выручка отображает только подтверждённые платежи со статусом PAID. Возврат через Telegram доступен только при включённой платёжной системе.</p>';
      document.querySelectorAll("[data-refund]").forEach(button=>button.onclick=async()=>{if(!confirm("Вернуть пользователю "+button.dataset.refund+" стоимость прогноза в Telegram Stars?"))return;try{await api("/api/admin/purchases/"+button.dataset.refund+"/refund",{method:"POST",body:{}});say("Возврат выполнен.");renderAdmin("purchases");}catch(error){say(error.message);}});
    } else {
      const logs=await api("/api/admin/audit");
      content.innerHTML=logs.map(x=>'<div class="admin-row"><div class="admin-main"><strong>'+esc(auditAction(x.action))+'</strong><small>'+date(x.created_at)+' · '+esc(auditEntity(x.entity_type))+'</small></div></div>').join("")||'<div class="empty-small">Журнал пока пуст.</div>';
    }
  } catch(e) { content.innerHTML='<div class="empty-small">'+esc(e.message)+'</div>'; }
}
function localDate(value) {
  const d=value?new Date(value):new Date(Date.now()+7*86400000);
  const x=new Date(d.getTime()-d.getTimezoneOffset()*60000);
  return x.toISOString().slice(0,16);
}
function eventForm(event=null) {
  const edit=Boolean(event);
  const returnToAdmin = state.page === "admin";
  const body='<form id="eventForm">'+modalField("Название турнира","eventTitle",event?.title||"")+
  modalField("Дата и время","eventDate",localDate(event?.event_date),"datetime-local")+
  '<div class="field-grid">'+modalField("Арена","eventVenue",event?.venue||"")+modalField("Город / страна","eventLocation",event?.location||"")+'</div>'+
  '<div class="field"><label>Постер турнира</label><div class="upload-box"><input type="file" id="eventPoster" accept="image/png,image/webp,image/jpeg"><small class="field-hint">Необязательно, до 10 МБ.</small></div></div>'+
  '<div class="field"><label for="eventDesc">Описание</label><textarea id="eventDesc">'+esc(event?.description||"")+'</textarea></div>'+
  '<div class="field"><label for="eventStatus">Статус</label><select id="eventStatus"><option value="draft" '+(!event||event.status==="draft"?"selected":"")+'>Черновик</option><option value="published" '+(event?.status==="published"?"selected":"")+'>Опубликован</option><option value="finished" '+(event?.status==="finished"?"selected":"")+'>Завершён</option><option value="archived" '+(event?.status==="archived"?"selected":"")+'>Скрыт</option></select></div>'+
  '<div class="form-actions"><button type="button" class="secondary-btn" id="cancelEvent">Отмена</button><button type="submit" class="primary-btn">'+(edit?"Сохранить":"Создать турнир")+'</button></div></form>';
  showModal(edit?"Изменить турнир":"Новый турнир UFC",body);
  document.getElementById("cancelEvent").onclick=closeModal;
  document.getElementById("eventForm").onsubmit=async e=>{
    e.preventDefault();const button=e.target.querySelector('button[type="submit"]');button.disabled=true;button.textContent="Сохранение…";
    try{
      const payload={title:document.getElementById("eventTitle").value,event_date:document.getElementById("eventDate").value,venue:document.getElementById("eventVenue").value,location:document.getElementById("eventLocation").value,description:document.getElementById("eventDesc").value,status:document.getElementById("eventStatus").value};
      const file=document.getElementById("eventPoster").files[0];if(file){const image=await upload(file,"tournament");payload.poster_url=image.url;payload.poster_path=image.path;}
      const saved = await api(edit?"/api/admin/tournaments/"+event.id:"/api/admin/tournaments",{method:edit?"PATCH":"POST",body:payload});
      closeModal();
      if (edit) {
        say("Турнир обновлён.");
        if (returnToAdmin) renderAdmin("tournaments"); else renderEvents();
      } else {
        say("Турнир создан. Теперь добавь поединки из базы бойцов.");
        if (saved?.id) openEvent(saved.id,true); else renderAdmin("tournaments");
      }
    }catch(err){say(err.message);button.disabled=false;button.textContent=edit?"Сохранить":"Создать турнир";}
  };
}
async function fightWizard(tournamentId,suggestedOrder=1) {
  try {
    const fighters = await loadFighterDirectory();
    if (fighters.length < 2) {
      showModal("Сначала добавь бойцов",
        '<div class="wizard-empty"><p>Для создания поединка нужны два разных профиля в базе. Добавь бойцов и их характеристики в разделе «Бойцы» — здесь ты будешь только выбирать готовые профили.</p><div class="form-actions"><button class="secondary-btn" id="cancelWizard">Отмена</button><button class="primary-btn" id="openFighterLibrary">Открыть базу бойцов</button></div></div>');
      document.getElementById("cancelWizard").onclick = closeModal;
      document.getElementById("openFighterLibrary").onclick = () => { closeModal(); fighterManager.renderList(); };
      return;
    }

    const ids = [];
    let step = 0;
    const renderStep = () => {
      const fighterStep = step === 0 ? "первого" : "второго";
      const available = fighters.filter(fighter => step === 0 || fighter.id !== ids[0]);
      const options = available.map(fighter =>
        '<option value="' + esc(fighter.id) + '">' + esc(fighter.full_name) +
        (fighter.nickname ? ' — “' + esc(fighter.nickname) + '”' : '') + '</option>'
      ).join("");
      showModal("Состав поединка",
        '<span class="step">БОЕЦ ' + (step + 1) + ' ИЗ 2</span>' +
        '<p class="wizard-caption">Выбери готовый профиль для ' + fighterStep + ' бойца. Данные берутся из общей базы бойцов.</p>' +
        '<div class="field"><label for="fighterExisting">Боец</label><select id="fighterExisting" required><option value="" selected disabled>Выбрать из базы...</option>' + options + '</select></div>' +
        '<div class="wizard-selected-count">' + fighters.length + ' профилей в базе</div>' +
        '<div class="form-actions"><button class="secondary-btn" id="cancelWizard">Отмена</button><button class="primary-btn" id="nextWizard">' +
        (step === 0 ? "Выбрать второго бойца" : "Продолжить") + '</button></div>');
      document.getElementById("cancelWizard").onclick = closeModal;
      document.getElementById("nextWizard").onclick = () => {
        const selected = document.getElementById("fighterExisting").value;
        if (!selected) { say("Выбери бойца из списка."); return; }
        if (step === 1 && ids[0] === selected) { say("Нужны два разных бойца."); return; }
        ids[step] = selected;
        if (step === 0) { step = 1; renderStep(); }
        else renderFightStep();
      };
    };

    const renderFightStep = () => {
      const red = fighters.find(fighter => fighter.id === ids[0]);
      const blue = fighters.find(fighter => fighter.id === ids[1]);
      showModal("Параметры поединка",
        '<span class="step">ПОСЛЕДНИЙ ШАГ</span>' +
        '<div class="wizard-fighter-pair"><div><strong>' + esc(red?.full_name || "") + '</strong></div><b>ПРОТИВ</b><div><strong>' + esc(blue?.full_name || "") + '</strong></div></div>' +
        modalField("Порядок боя в карточке", "fightOrder", String(suggestedOrder), "number", "1 — главный бой, далее по порядку.") +
        modalField("Весовая категория", "fightWeight", red?.weight_class || blue?.weight_class || "", "text", "Можно изменить для конкретного поединка.") +
        '<div class="field"><label for="fightRounds">Количество раундов</label><select id="fightRounds"><option value="3">3 раунда</option><option value="5">5 раундов</option></select></div>' +
        '<div class="field"><label><input type="checkbox" id="fightMain" style="width:auto;margin-right:8px">Главный бой турнира</label></div>' +
        '<div class="form-actions"><button class="secondary-btn" id="cancelWizard">Назад</button><button class="primary-btn" id="saveFight">Добавить поединок</button></div>');
      document.getElementById("cancelWizard").onclick = () => { step = 1; renderStep(); };
      document.getElementById("saveFight").onclick = async () => {
        const button = document.getElementById("saveFight");
        button.disabled = true; button.textContent = "Сохранение...";
        try {
          await api("/api/admin/fights", {method:"POST", body:{
            tournament_id:tournamentId, red_fighter_id:ids[0], blue_fighter_id:ids[1],
            card_order:document.getElementById("fightOrder").value,
            weight_class:document.getElementById("fightWeight").value,
            rounds:document.getElementById("fightRounds").value,
            is_main_event:document.getElementById("fightMain").checked
          }});
          closeModal(); say("Поединок добавлен."); openEvent(tournamentId, true);
        } catch (error) { say(error.message); button.disabled=false; button.textContent="Добавить поединок"; }
      };
    };
    renderStep();
  } catch (error) { say(error.message || "Не удалось загрузить базу бойцов."); }
}
function forecastForm(fight){
  const red=fight.red_fighter||{},blue=fight.blue_fighter||{};
  const options='<option value="'+esc(fight.red_fighter_id)+'">'+esc(red.full_name||"Боец")+'</option><option value="'+esc(fight.blue_fighter_id)+'">'+esc(blue.full_name||"Боец")+'</option>';
  showModal("Новый прогноз",'<form id="forecastForm">'+modalField("Заголовок","fcTitle")+'<div class="field"><label for="fcWinner">Победитель</label><select id="fcWinner" required>'+options+'</select><small class="field-hint">Можно выбрать только одного из двух участников этого поединка.</small></div>'+modalField("Метод / исход","fcMethod","","text","Например: нокаут (KO), технический нокаут или решение судей")+'<div class="field-grid">'+modalField("Уверенность 1–10","fcConfidence","7","number")+modalField("Цена, ⭐","fcPriceStars","0","number","0 — бесплатный прогноз. Только целое число.")+'</div><div class="field"><label for="fcTeaser">Краткое описание (видно до покупки)</label><textarea id="fcTeaser" style="min-height:75px"></textarea></div><div class="field"><label for="fcAnalysis">Полный анализ (будет скрыт до покупки)</label><textarea id="fcAnalysis" placeholder="Стиль бойцов, сильные и слабые стороны, борьба, защита, темп, сценарии боя, риски и обоснование."></textarea></div><div class="field"><label for="fcStatus">Публикация</label><select id="fcStatus"><option value="draft">Черновик</option><option value="published">Опубликовать</option></select></div><div class="form-actions"><button type="button" class="secondary-btn" id="cancelFc">Отмена</button><button type="submit" class="primary-btn">Сохранить прогноз</button></div></form>');
  document.getElementById("cancelFc").onclick=closeModal;
  document.getElementById("forecastForm").onsubmit=async e=>{
    e.preventDefault();
    const button=e.target.querySelector('button[type="submit"]');
    button.disabled=true;button.textContent="Сохранение…";
    try{
      const stars=Number(document.getElementById("fcPriceStars").value);
      if(!Number.isInteger(stars)||stars<0||stars>100000)throw new Error("Цена должна быть целым числом от 0 до 100 000 Stars.");
      await api("/api/admin/forecasts",{method:"POST",body:{
        fight_id:fight.id,winner_fighter_id:document.getElementById("fcWinner").value,
        title:document.getElementById("fcTitle").value,method:document.getElementById("fcMethod").value,
        confidence:document.getElementById("fcConfidence").value,price_stars:stars,
        teaser:document.getElementById("fcTeaser").value,analysis:document.getElementById("fcAnalysis").value,
        status:document.getElementById("fcStatus").value
      }});
      closeModal();say("Прогноз сохранён.");openFight(fight.id,true);
    }catch(err){say(err.message);button.disabled=false;button.textContent="Сохранить прогноз";}
  };
}
async function renderAccess(showToast=true){
  state.page="access";setNav("access");
  main.innerHTML='<div class="page-head"><div><p class="eyebrow">МОИ МАТЕРИАЛЫ</p><h2>Мои прогнозы</h2><p>Купленные аналитические материалы</p></div></div><div class="skeleton"></div>';
  if(!state.user){main.innerHTML=empty("Откройте ROUND через Telegram","Покупки привязаны к проверенному Telegram-аккаунту.");return;}
  try{
    const rows=await api("/api/my-forecasts");
    state.myForecasts=rows;
    const cards=rows.map(({purchase,forecast})=>'<article class="forecast-card forecast-owned"><div class="forecast-top"><h3>'+esc(forecast.title)+'</h3><span class="chip win">КУПЛЕНО</span></div><div class="winner-label">ПОБЕДИТЕЛЬ ПРОГНОЗА</div><div class="winner-highlight">'+esc(forecast.prediction||"Не указан")+'</div>'+(forecast.method?'<div class="forecast-pick">'+esc(forecast.method)+'</div>':"")+'<div class="forecast-teaser">'+esc(forecast.teaser||"")+'</div><div class="forecast-foot"><span>'+date(purchase.paid_at)+'</span><b>'+Number(purchase.stars_amount||0).toLocaleString("ru-RU")+' ⭐</b></div><button class="secondary-btn" data-my-forecast="'+esc(forecast.id)+'" style="width:100%;margin-top:10px">Открыть полный анализ</button></article>').join("");
    main.innerHTML='<div class="page-head"><div><p class="eyebrow">МОИ МАТЕРИАЛЫ</p><h2>Мои прогнозы</h2><p>Все подтверждённые покупки привязаны к вашему Telegram</p></div></div>'+(cards||empty("Здесь пока пусто","Купленные прогнозы появятся здесь после подтверждения оплаты Telegram."))+'<p class="legal">Оплаченный доступ сохраняется за аккаунтом Telegram. Не передавайте доступ к своему аккаунту третьим лицам.</p>';
    document.querySelectorAll("[data-my-forecast]").forEach(button=>button.onclick=()=>openForecast(button.dataset.myForecast));
  }catch(error){main.innerHTML=empty("Не удалось загрузить покупки",error.message);}
}
function renderProfile(){
  state.page="profile";setNav("profile");
  if(!state.user){main.innerHTML='<div class="page-head"><div><p class="eyebrow">МОЙ АККАУНТ</p><h2>Профиль</h2></div></div>'+empty("Войдите через Telegram","Профиль и административные функции доступны при открытии Mini App из Telegram.");return;}
  const name=[state.user.first_name,state.user.last_name].filter(Boolean).join(" ");
  main.innerHTML='<div class="page-head"><div><p class="eyebrow">МОЙ АККАУНТ</p><h2>Профиль</h2></div></div><div class="profile-card">'+(state.user.photo_url?'<img class="profile-avatar" src="'+esc(state.user.photo_url)+'">':'<div class="profile-avatar">'+esc(name.charAt(0))+'</div>')+'<div><h3>'+esc(name)+'</h3><p>'+(state.user.username?"@"+esc(state.user.username):"Telegram-пользователь")+'</p></div></div><div class="profile-list"><div class="profile-line"><span>Telegram ID</span><b>'+esc(state.user.telegram_id)+'</b></div><div class="profile-line"><span>Статус</span><b>'+(state.isAdmin?"Владелец":"Пользователь")+'</b></div></div>'+(state.isAdmin?'<button class="primary-btn" id="profileAdmin" style="width:100%;margin-top:16px">Открыть админ-панель</button>':"")+'<p class="legal">Профиль создаётся автоматически после проверки Telegram. Мы не запрашиваем пароль или код входа.</p>';
  document.getElementById("profileAdmin")?.addEventListener("click",()=>renderAdmin());
}

document.querySelectorAll(".nav").forEach(el=>el.onclick=()=>{haptic();if(el.dataset.page==="fighters")fighterManager.renderList();if(el.dataset.page==="events")renderEvents();if(el.dataset.page==="profile")renderProfile();if(el.dataset.page==="access")renderAccess();});
boot();
