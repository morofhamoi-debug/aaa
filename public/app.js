const tg = window.Telegram?.WebApp || null;
const initData = tg?.initData || "";
const state = { user:null, isAdmin:false, page:"events", tournament:null, fight:null, returnAdmin:false };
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
async function boot() {
  if (initData) {
    try {
      const result = await api("/api/auth/telegram",{method:"POST",body:{initData}});
      state.user=result.user;state.isAdmin=Boolean(result.isAdmin);
      document.getElementById("adminButton").classList.toggle("hidden",!state.isAdmin);
    } catch (e) { say(e.message); }
  } else {
    document.getElementById("telegramNotice").classList.remove("hidden");
    document.getElementById("adminButton").classList.add("hidden");
  }
  await renderEvents();
}
async function renderEvents() {
  state.page="events";setNav("events");
  main.innerHTML='<section class="section"><div class="section-title"><div><p class="eyebrow">FIGHT CALENDAR</p><h2>Ближайшие турниры</h2></div><span>ЗАГРУЗКА</span></div><div class="event-grid"><div class="skeleton"></div><div class="skeleton"></div></div></section>';
  try {
    const events=await api("/api/tournaments");
    const cards=events.map(e=>{
      const dateText=date(e.event_date);
      return '<article class="event-card" data-event="'+esc(e.id)+'"><div class="event-art">'+(e.poster_url?'<img src="'+esc(e.poster_url)+'" alt="">':"")+'<div class="art-label">UFC<b>'+esc(e.title.replace(/^UFC\s*/i,""))+'</b></div></div><div class="event-body"><div class="event-meta"><span>'+esc(dateText)+'</span><span>UPCOMING EVENT</span></div><h3>'+esc(e.title)+'</h3><div class="event-place">'+esc([e.venue,e.location].filter(Boolean).join(" · ")||"Место проведения уточняется")+'</div><div class="event-foot"><span>Открыть турнир</span><span class="arrow">↗</span></div></div></article>';
    }).join("");
    const hero='<section class="hero"><div class="kicker"><i></i> UFC · FIGHT CALENDAR</div><div class="hero-row"><div class="hero-copy"><p class="eyebrow">ROUND BY ROUND</p><h1>Ближе к<br><em>октагону.</em></h1><p>Календарь UFC, профили бойцов, статистика и независимый разбор поединков.</p><button class="primary-btn" id="browse">Смотреть турниры <span>↗</span></button></div><div class="hero-symbol"><div class="orbit o1"></div><div class="orbit o2"></div><b>VS</b><small>FIGHT<br>INSIGHT</small></div></div><div class="hero-foot"><span>01 / UFC</span><span>SPORT ANALYTICS · NOT A BOOKMAKER</span></div></section>';
    main.innerHTML=hero+'<section class="section" id="events"><div class="section-title"><div><p class="eyebrow">FIGHT CALENDAR</p><h2>Ближайшие турниры</h2></div><span>'+events.length+' EVENTS</span></div><div class="event-grid">'+(cards||empty("Турниры пока не добавлены","Здесь появятся ближайшие события UFC после того, как владелец добавит их через админ-панель."))+'</div><p class="legal">ROUND — площадка спортивной информации и аналитики. Мы не принимаем ставки, не устанавливаем коэффициенты и не гарантируем исходы боёв.</p></section>';
    document.getElementById("browse")?.addEventListener("click",()=>document.getElementById("events")?.scrollIntoView({behavior:"smooth"}));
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
      return '<article class="fight-card" data-fight="'+esc(f.id)+'"><div class="fight-card-top"><span>'+(f.is_main_event?'<b class="main-tag">MAIN EVENT</b>':"BOUT "+String(f.card_order).padStart(2,"0"))+'</span><span>'+esc(f.status==="cancelled"?"ОТМЕНЁН":f.status==="completed"?"ЗАВЕРШЁН":"ПРЕДСТОИТ")+'</span></div><div class="fighter-pair"><div class="fighter-mini">'+avatar(r.photo_url,r.full_name)+'<strong>'+esc(r.full_name||"Боец")+'</strong></div><div class="versus">VS</div><div class="fighter-mini">'+avatar(b.photo_url,b.full_name)+'<strong>'+esc(b.full_name||"Боец")+'</strong></div></div><div class="weight-label">'+esc(f.weight_class||"Весовая категория не указана")+' · '+Number(f.rounds||3)+' раунда</div></article>';
    }).join("");
    main.innerHTML='<div class="page-head"><button class="back" id="back">←</button><div><h2>'+esc(event.title)+'</h2><p>Карточка турнира</p></div></div><section class="event-banner">'+(event.poster_url?'<img src="'+esc(event.poster_url)+'" alt="">':"")+'<p class="eyebrow">UFC · '+esc(event.status.toUpperCase())+'</p><h1>'+esc(event.title)+'</h1><p>'+date(event.event_date)+' · '+time(event.event_date)+' · '+esc([event.venue,event.location].filter(Boolean).join(", ")||"Место уточняется")+'</p></section><div class="section-title"><div><p class="eyebrow">OFFICIAL FIGHT CARD</p><h2>Поединки</h2></div><span>'+fights.length+' BOUTS</span></div>'+(admin?'<div class="admin-head"><h3>Карточка турнира</h3><button class="primary-btn" id="addFight">+ Добавить бой</button></div>':"")+'<div class="fight-list">'+(rows||empty("Карточка ещё не заполнена","Поединки появятся здесь после добавления администратором."))+'</div>';
    backButton(()=>admin?renderAdmin("tournaments"):renderEvents());
    document.querySelectorAll("[data-fight]").forEach(el=>el.addEventListener("click",()=>openFight(el.dataset.fight,admin)));
    document.getElementById("addFight")?.addEventListener("click",()=>fightWizard(event.id,fights.length+1));
  } catch(e) { say(e.message); admin?renderAdmin("tournaments"):renderEvents(); }
}
async function openFight(id,admin=false) {
  try {
    const fight=await api((admin?"/api/admin/fights/":"/api/fights/")+id);
    state.fight=fight;state.returnAdmin=admin;renderFight(fight,admin);
  } catch(e) { say(e.message); }
}
function stat(label,left,right) {
  return '<div class="stat-row"><div class="stat-value">'+esc(left??"—")+'</div><div class="stat-label">'+esc(label)+'</div><div class="stat-value">'+esc(right??"—")+'</div></div>';
}
function renderFight(f,admin=false) {
  const r=f.red_fighter||{},b=f.blue_fighter||{};
  const forecastById=new Map((f.forecasts||[]).map(item=>[item.id,item]));
  const record=x=>[x.wins||0,x.losses||0,x.draws||0].join("–")+" · W–L–D";
  const list=(f.forecasts||[]).map(x=>{
    const price=Number(x.price_rub||0),result=x.result_status!=="pending"?'<span class="chip '+(x.result_status==="win"?"win":"loss")+'">'+esc(x.result_status.toUpperCase())+'</span>':'<span class="chip">ОЖИДАЕТСЯ</span>';
    return '<article class="forecast-card"><div class="forecast-top"><h3>'+esc(x.title)+'</h3>'+result+'</div><div class="forecast-pick">'+esc(x.prediction)+(x.method?" · "+esc(x.method):"")+'</div><div class="forecast-teaser">'+esc(x.teaser||"Авторский разбор поединка.")+'</div><div class="forecast-foot"><span>'+(x.confidence?"Уверенность автора: "+x.confidence+"/10":"Аналитический материал")+'</span><b>'+(price?price.toLocaleString("ru-RU")+" ₽":"БЕСПЛАТНО")+'</b></div><button class="secondary-btn forecast-open" data-id="'+esc(x.id)+'" data-price="'+price+'" style="width:100%;margin-top:10px">'+(price?"Платный доступ скоро":"Открыть анализ")+'</button></article>';
  }).join("");
  main.innerHTML='<div class="page-head"><button class="back" id="back">←</button><div><h2>Сравнение бойцов</h2><p>'+esc(f.tournament?.title||"UFC")+' · '+esc(f.weight_class||"Поединок")+'</p></div></div><div class="showdown"><article class="fighter-panel"><div class="fighter-photo"><span class="corner">RED CORNER</span>'+avatar(r.photo_url,r.full_name)+'</div><div class="fighter-name"><h2>'+esc(r.full_name)+'</h2><div class="nickname">'+esc(r.nickname?"“"+r.nickname+"”":"Красный угол")+'</div><div class="record">'+record(r)+'</div></div></article><article class="fighter-panel blue"><div class="fighter-photo"><span class="corner">BLUE CORNER</span>'+avatar(b.photo_url,b.full_name)+'</div><div class="fighter-name"><h2>'+esc(b.full_name)+'</h2><div class="nickname">'+esc(b.nickname?"“"+b.nickname+"”":"Синий угол")+'</div><div class="record">'+record(b)+'</div></div></article></div><div class="stats"><div class="stats-title">СРАВНЕНИЕ ХАРАКТЕРИСТИК</div>'+stat("РОСТ · СМ",r.height_cm,b.height_cm)+stat("ВЕС · КГ",r.weight_kg,b.weight_kg)+stat("ВОЗРАСТ",r.age_years,b.age_years)+stat("РАЗМАХ РУК · СМ",r.reach_cm,b.reach_cm)+stat("СТОЙКА",r.stance,b.stance)+stat("ПОБЕДЫ",r.wins,b.wins)+stat("ПОРАЖЕНИЯ",r.losses,b.losses)+stat("НИЧЬИ",r.draws,b.draws)+'</div><section class="forecast-section"><div class="section-title"><div><p class="eyebrow">FIGHT BREAKDOWN</p><h2>Прогнозы и анализ</h2></div>'+(admin?'<button class="primary-btn" id="newForecast">+ Добавить</button>':"")+'</div>'+(list||empty("Аналитика пока не опубликована","Разборы поединков появятся здесь после публикации владельцем."))+'</section><p class="legal">Прогноз — мнение автора, а не гарантия результата. ROUND не принимает ставки и не оказывает букмекерские услуги.</p>';
  backButton(()=>openEvent(f.tournament_id,admin));
  document.getElementById("newForecast")?.addEventListener("click",()=>forecastForm(f));
  document.querySelectorAll(".forecast-open").forEach(button=>button.addEventListener("click",async()=>{
    if(Number(button.dataset.price)>0&&!admin){say("Платный доступ пока не подключён. Полный текст остаётся закрытым.");return;}
    if(admin){
      const item=forecastById.get(button.dataset.id);
      if(item){
        showModal(item.title,'<div class="forecast-pick">'+esc(item.prediction)+'</div><p class="field-hint">'+esc(item.teaser||"")+'</p><div style="white-space:pre-wrap;font-size:12px;line-height:1.7;color:#d1d1d8">'+esc(item.analysis)+'</div>');
      }
      return;
    }
    try {
      const item=await api("/api/forecasts/"+button.dataset.id);
      showModal(item.title,'<div class="forecast-pick">'+esc(item.prediction)+'</div><p class="field-hint">'+esc(item.teaser||"")+'</p><div style="white-space:pre-wrap;font-size:12px;line-height:1.7;color:#d1d1d8">'+esc(item.analysis)+'</div>');
    } catch(e) { say(e.message); }
  }));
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
async function renderAdmin(tab="tournaments") {
  if(!state.isAdmin){say("Нет доступа к админ-панели.");return;}
  state.page="admin";setNav("");
  main.innerHTML='<div class="admin-intro"><div><p class="eyebrow">OWNER CONTROL</p><h1>Админ-панель</h1><p>Управление турнирами, бойцами и аналитикой</p></div><span class="status-owner">OWNER</span></div><div class="admin-tabs"><button class="admin-tab '+(tab==="tournaments"?"active":"")+'" data-tab="tournaments">Турниры</button><button class="admin-tab '+(tab==="fighters"?"active":"")+'" data-tab="fighters">Бойцы</button><button class="admin-tab '+(tab==="forecasts"?"active":"")+'" data-tab="forecasts">Прогнозы</button><button class="admin-tab '+(tab==="audit"?"active":"")+'" data-tab="audit">Журнал</button></div><div id="adminContent"><div class="skeleton"></div></div>';
  document.querySelectorAll("[data-tab]").forEach(x=>x.onclick=()=>renderAdmin(x.dataset.tab));
  const content=document.getElementById("adminContent");
  try {
    if(tab==="tournaments"){
      const events=await api("/api/admin/tournaments");
      const rows=events.map(e=>'<div class="admin-row"><div class="admin-main"><strong>'+esc(e.title)+'</strong><small>'+date(e.event_date)+' · '+esc(e.status.toUpperCase())+'</small></div><div class="admin-actions"><button data-open="'+e.id+'">Бои</button><button data-edit="'+e.id+'">Изменить</button></div></div>').join("");
      content.innerHTML='<div class="admin-head"><h3>Турниры ('+events.length+')</h3><button class="primary-btn" id="newEvent">+ Турнир</button></div>'+(rows||'<div class="empty-small">Турниров пока нет. Создай первый UFC-турнир.</div>');
      document.getElementById("newEvent").onclick=()=>eventForm();
      document.querySelectorAll("[data-open]").forEach(x=>x.onclick=()=>openEvent(x.dataset.open,true));
      document.querySelectorAll("[data-edit]").forEach(x=>x.onclick=()=>eventForm(events.find(e=>e.id===x.dataset.edit)));
    } else if(tab==="fighters"){
      const fighters=await api("/api/admin/fighters");
      content.innerHTML='<div class="admin-head"><h3>База бойцов ('+fighters.length+')</h3><button class="primary-btn" id="newFighter">+ Боец</button></div>'+(fighters.map(x=>'<div class="admin-row">'+avatar(x.photo_url,x.full_name)+'<div class="admin-main"><strong>'+esc(x.full_name)+'</strong><small>'+esc(x.height_cm+" см · "+x.weight_kg+" кг · "+x.wins+"–"+x.losses+"–"+x.draws)+'</small></div><div class="admin-actions"><button data-edit-fighter="'+x.id+'">Изменить</button></div></div>').join("")||'<div class="empty-small">База бойцов пуста.</div>');
      document.getElementById("newFighter").onclick=()=>standaloneFighterForm();
      document.querySelectorAll("[data-edit-fighter]").forEach(button=>button.onclick=()=>editFighterForm(fighters.find(x=>x.id===button.dataset.editFighter)));
    } else if(tab==="forecasts"){
      const list=await api("/api/admin/forecasts");
      content.innerHTML='<div class="admin-head"><h3>Прогнозы ('+list.length+')</h3></div>'+(list.map(x=>'<div class="admin-row"><div class="admin-main"><strong>'+esc(x.title)+'</strong><small>'+esc(x.status.toUpperCase()+" · "+x.result_status.toUpperCase()+" · "+Number(x.price_rub).toLocaleString("ru-RU")+" ₽")+'</small></div>'+(x.status==="published"&&x.result_status==="pending"?'<div class="admin-actions"><button data-result="'+x.id+'" data-value="win">WIN</button><button data-result="'+x.id+'" data-value="loss">LOSS</button><button data-result="'+x.id+'" data-value="void">VOID</button></div>':"")+'</div>').join("")||'<div class="empty-small">Прогнозов пока нет.</div>')+'<p class="legal">После публикации текст анализа нельзя редактировать или удалять. Результат фиксируется один раз.</p>';
      document.querySelectorAll("[data-result]").forEach(x=>x.onclick=async()=>{if(!confirm("Зафиксировать "+x.dataset.value.toUpperCase()+"? Изменить это будет нельзя."))return;try{await api("/api/admin/forecasts/"+x.dataset.result+"/result",{method:"PATCH",body:{result_status:x.dataset.value}});say("Результат сохранён.");renderAdmin("forecasts");}catch(e){say(e.message);}});
    } else {
      const logs=await api("/api/admin/audit");
      content.innerHTML=logs.map(x=>'<div class="admin-row"><div class="admin-main"><strong>'+esc(x.action.replaceAll("_"," "))+'</strong><small>'+date(x.created_at)+' · '+esc(x.entity_type)+'</small></div></div>').join("")||'<div class="empty-small">Журнал пока пуст.</div>';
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
      await api(edit?"/api/admin/tournaments/"+event.id:"/api/admin/tournaments",{method:edit?"PATCH":"POST",body:payload});
      closeModal();say(edit?"Турнир обновлён.":"Турнир создан.");renderAdmin("tournaments");
    }catch(err){say(err.message);button.disabled=false;button.textContent=edit?"Сохранить":"Создать турнир";}
  };
}
function fighterStatsText(f) {
  return [f.full_name,f.height_cm,f.weight_kg,f.age_years,f.reach_cm??"",f.stance??"",f.wins,f.losses,f.draws].map(x=>x??"").join("\n");
}
function fighterForm(fields=true, fighter=null) {
  return (fields?'<div class="field"><label>Фотография бойца без фона</label><div class="upload-box">'+(fighter?.photo_url?'<img src="'+esc(fighter.photo_url)+'" class="upload-preview" alt="Текущая фотография">':"")+'<input class="fighter-photo" type="file" accept="image/png,image/webp,image/jpeg"><small class="field-hint">PNG или WebP с прозрачным фоном предпочтительнее. До 10 МБ. Новая фотография заменит текущую.</small></div></div>':"")+
  '<div class="field"><label>Характеристики — каждая с новой строки</label><textarea class="fighter-lines" placeholder="Имя и фамилия\nРост в см\nВес в кг\nВозраст\nРазмах рук в см\nСтойка\nПобеды\nПоражения\nНичьи">'+esc(fighter?fighterStatsText(fighter):"")+'</textarea><small class="field-hint">Порядок фиксированный: имя, рост, вес, возраст, размах рук, стойка, победы, поражения, ничьи. Размах рук и стойку можно оставить пустыми.</small></div>'+
  '<div class="field-grid"><div class="field"><label>Прозвище</label><input class="fighter-nick" value="'+esc(fighter?.nickname||"")+'"></div><div class="field"><label>Страна</label><input class="fighter-country" value="'+esc(fighter?.nationality||"")+'"></div></div>'+
  '<div class="field"><label>Краткая биография</label><textarea class="fighter-bio" style="min-height:70px">'+esc(fighter?.bio||"")+'</textarea></div>';
}
async function saveFighter(container, fighter=null) {
  const lines=container.querySelector(".fighter-lines").value;
  if(!lines.trim())throw new Error("Вставь характеристики бойца одним столбцом.");
  let image=null;const file=container.querySelector(".fighter-photo")?.files?.[0];if(file)image=await upload(file,"fighter");
  const payload={characteristics_text:lines,nickname:container.querySelector(".fighter-nick")?.value||"",nationality:container.querySelector(".fighter-country")?.value||"",bio:container.querySelector(".fighter-bio")?.value||""};
  if(image){payload.photo_url=image.url;payload.photo_path=image.path;}
  const result=await api(fighter?"/api/admin/fighters/"+fighter.id:"/api/admin/fighters",{method:fighter?"PATCH":"POST",body:payload});
  return result.id;
}
async function editFighterForm(fighter) {
  if(!fighter)return;
  showModal("Изменить бойца",fighterForm(true,fighter)+'<div class="form-actions"><button class="secondary-btn" id="cancelEditFighter">Отмена</button><button class="primary-btn" id="saveEditFighter">Сохранить</button></div>');
  document.getElementById("cancelEditFighter").onclick=closeModal;
  document.getElementById("saveEditFighter").onclick=async()=>{
    const button=document.getElementById("saveEditFighter");button.disabled=true;button.textContent="Сохранение…";
    try{await saveFighter(document.getElementById("modalBody"),fighter);closeModal();say("Профиль бойца обновлён.");renderAdmin("fighters");}
    catch(e){say(e.message);button.disabled=false;button.textContent="Сохранить";}
  };
}
async function fighterWizard(tournamentId,suggestedOrder=1) {
  try {
    const fighters=await api("/api/admin/fighters");let step=0;const ids=[];
    const renderStep=()=>{
      const title=step===0?"Первый боец · красный угол":"Второй боец · синий угол";
      const choices='<div class="field"><label>'+title+' — выбрать из базы</label><select id="fighterExisting"><option value="">Создать нового бойца</option>'+fighters.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.full_name)+'</option>').join("")+'</select></div>';
      showModal("Добавление боя",'<span class="step">ШАГ '+(step+1)+' ИЗ 3</span>'+choices+'<div id="fighterNewFields">'+fighterForm()+'</div><div class="form-actions"><button class="secondary-btn" id="cancelWizard">Отмена</button><button class="primary-btn" id="nextWizard">'+(step===0?"Сохранить и добавить второго":"Сохранить второго бойца")+'</button></div>');
      const select=document.getElementById("fighterExisting");const fields=document.getElementById("fighterNewFields");const toggle=()=>fields.classList.toggle("hidden",Boolean(select.value));select.onchange=toggle;toggle();
      document.getElementById("cancelWizard").onclick=closeModal;
      document.getElementById("nextWizard").onclick=async()=>{
        const button=document.getElementById("nextWizard");button.disabled=true;button.textContent="Сохранение…";
        try{
          const id=select.value||await saveFighter(fields);ids[step]=id;
          if(step===0){step=1;say("Первый боец сохранён. Добавь второго.");renderStep();}else renderFightStep();
        }catch(e){say(e.message);button.disabled=false;button.textContent=step===0?"Сохранить и добавить второго":"Сохранить второго бойца";}
      };
    };
    const renderFightStep=()=>{
      showModal("Параметры поединка",'<span class="step">ШАГ 3 ИЗ 3</span>'+modalField("Порядок боя в карточке","fightOrder",String(suggestedOrder),"number","1 — главный бой, далее по порядку.")+modalField("Весовая категория","fightWeight","","text","Например: Lightweight")+'<div class="field"><label for="fightRounds">Количество раундов</label><select id="fightRounds"><option value="3">3 раунда</option><option value="5">5 раундов</option></select></div><div class="field"><label><input type="checkbox" id="fightMain" style="width:auto;margin-right:8px">Главный бой турнира</label></div><div class="form-actions"><button class="secondary-btn" id="cancelWizard">Отмена</button><button class="primary-btn" id="saveFight">Создать бой</button></div>');
      document.getElementById("cancelWizard").onclick=closeModal;
      document.getElementById("saveFight").onclick=async()=>{
        const button=document.getElementById("saveFight");button.disabled=true;button.textContent="Создание…";
        try{await api("/api/admin/fights",{method:"POST",body:{tournament_id:tournamentId,red_fighter_id:ids[0],blue_fighter_id:ids[1],card_order:document.getElementById("fightOrder").value,weight_class:document.getElementById("fightWeight").value,rounds:document.getElementById("fightRounds").value,is_main_event:document.getElementById("fightMain").checked}});closeModal();say("Поединок добавлен.");openEvent(tournamentId,true);}
        catch(e){say(e.message);button.disabled=false;button.textContent="Создать бой";}
      };
    };
    renderStep();
  }catch(e){say(e.message);}
}
async function standaloneFighterForm(){
  showModal("Добавить бойца в базу",fighterForm()+'<div class="form-actions"><button class="secondary-btn" id="cancelF">Отмена</button><button class="primary-btn" id="saveF">Сохранить бойца</button></div>');
  document.getElementById("cancelF").onclick=closeModal;
  document.getElementById("saveF").onclick=async()=>{
    const button=document.getElementById("saveF");button.disabled=true;button.textContent="Сохранение…";
    try{await saveFighter(document.getElementById("modalBody"));closeModal();say("Боец добавлен.");renderAdmin("fighters");}catch(e){say(e.message);button.disabled=false;button.textContent="Сохранить бойца";}
  };
}
function forecastForm(fight){
  showModal("Новый прогноз",'<form id="forecastForm">'+modalField("Заголовок","fcTitle")+modalField("Прогноз автора","fcPick")+modalField("Метод / исход","fcMethod","","text","Например: решение судей, KO/TKO или сабмишен")+'<div class="field-grid">'+modalField("Уверенность 1–10","fcConfidence","7","number")+modalField("Цена, ₽","fcPrice","0","number","0 — бесплатный материал")+'</div><div class="field"><label for="fcTeaser">Краткое описание</label><textarea id="fcTeaser" style="min-height:75px"></textarea></div><div class="field"><label for="fcAnalysis">Полный анализ</label><textarea id="fcAnalysis" placeholder="Стиль бойцов, сильные и слабые стороны, борьба, защита, темп, сценарии боя, риски и обоснование."></textarea></div><div class="field"><label for="fcStatus">Публикация</label><select id="fcStatus"><option value="draft">Черновик</option><option value="published">Опубликовать</option></select></div><div class="form-actions"><button type="button" class="secondary-btn" id="cancelFc">Отмена</button><button type="submit" class="primary-btn">Сохранить</button></div></form>');
  document.getElementById("cancelFc").onclick=closeModal;
  document.getElementById("forecastForm").onsubmit=async e=>{
    e.preventDefault();const button=e.target.querySelector('button[type="submit"]');button.disabled=true;button.textContent="Сохранение…";
    try{await api("/api/admin/forecasts",{method:"POST",body:{fight_id:fight.id,title:document.getElementById("fcTitle").value,prediction:document.getElementById("fcPick").value,method:document.getElementById("fcMethod").value,confidence:document.getElementById("fcConfidence").value,price_rub:document.getElementById("fcPrice").value,teaser:document.getElementById("fcTeaser").value,analysis:document.getElementById("fcAnalysis").value,status:document.getElementById("fcStatus").value}});closeModal();say("Прогноз сохранён.");openFight(fight.id,true);}
    catch(err){say(err.message);button.disabled=false;button.textContent="Сохранить";}
  };
}
function renderAccess(){state.page="access";setNav("access");main.innerHTML='<div class="page-head"><div><p class="eyebrow">YOUR CONTENT</p><h2>Мои прогнозы</h2><p>Сохранённые и доступные аналитические материалы</p></div></div>'+empty("Здесь пока пусто","После подключения системы доступа сохранённые материалы будут отображаться здесь.")+'<p class="legal">Оплата прогнозов пока не подключена. Не отправляйте деньги напрямую продавцам через приложение.</p>';}
function renderProfile(){
  state.page="profile";setNav("profile");
  if(!state.user){main.innerHTML='<div class="page-head"><div><p class="eyebrow">ACCOUNT</p><h2>Профиль</h2></div></div>'+empty("Войдите через Telegram","Профиль и административные функции доступны при открытии Mini App из Telegram.");return;}
  const name=[state.user.first_name,state.user.last_name].filter(Boolean).join(" ");
  main.innerHTML='<div class="page-head"><div><p class="eyebrow">ACCOUNT</p><h2>Профиль</h2></div></div><div class="profile-card">'+(state.user.photo_url?'<img class="profile-avatar" src="'+esc(state.user.photo_url)+'">':'<div class="profile-avatar">'+esc(name.charAt(0))+'</div>')+'<div><h3>'+esc(name)+'</h3><p>'+(state.user.username?"@"+esc(state.user.username):"Telegram-пользователь")+'</p></div></div><div class="profile-list"><div class="profile-line"><span>Telegram ID</span><b>'+esc(state.user.telegram_id)+'</b></div><div class="profile-line"><span>Статус</span><b>'+(state.isAdmin?"Владелец":"Пользователь")+'</b></div></div>'+(state.isAdmin?'<button class="primary-btn" id="profileAdmin" style="width:100%;margin-top:16px">Открыть админ-панель</button>':"")+'<p class="legal">Профиль создаётся автоматически после проверки Telegram. Мы не запрашиваем пароль или код входа.</p>';
  document.getElementById("profileAdmin")?.addEventListener("click",()=>renderAdmin());
}

document.getElementById("homeButton").onclick=()=>{haptic();renderEvents();};
document.getElementById("adminButton").onclick=()=>{haptic();renderAdmin();};
document.querySelectorAll(".nav").forEach(el=>el.onclick=()=>{haptic();if(el.dataset.page==="events")renderEvents();if(el.dataset.page==="access")renderAccess();if(el.dataset.page==="profile")renderProfile();});
boot();
