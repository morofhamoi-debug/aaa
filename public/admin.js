export async function mount(root, context) {
  const initData = context.initData;
  const api = async (path, options = {}) => {
    const headers = { "Content-Type": "application/json" };
    if (initData) headers["X-Telegram-Init-Data"] = initData;
    const response = await fetch(path, { ...options, headers: { ...headers, ...(options.headers || {}) } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || data.error || "Ошибка запроса");
    return data;
  };
  const date = context.dateToday();
  root.innerHTML = '<header class="site-header"><div class="header-inner"><a class="brand" href="/" data-link><span class="brand-word">PRIME</span><span class="brand-sub">BARBERSHOP</span></a><a class="header-menu" href="/" data-link>НАЗАД</a></div></header>' +
    '<main class="page-wrap admin-wrap"><section class="page-heading"><div class="eyebrow"><span></span>PRIME / CONTROL ROOM</div><h1>Панель<br><em>управления.</em></h1><p>Записи, мастера и закрытые интервалы.</p></section>' +
    '<section id="admin-content" class="admin-content"><div class="panel"><p class="muted">Проверяем доступ…</p></div></section></main>';
  const content = document.getElementById("admin-content");
  let session = false;

  async function check() {
    try {
      await api("/api/admin/appointments?date=" + date);
      session = true;
      dashboard(date);
    } catch (error) {
      login(error.message);
    }
  }

  function login(message) {
    content.innerHTML = '<div class="panel admin-login"><span class="tiny-label">SECURE ACCESS</span><h2>Вход администратора</h2><p class="muted">Открой панель из Telegram Mini App с разрешённым Telegram ID или войди паролем, настроенным в Render.</p>' +
      '<label class="field"><span>Пароль администратора</span><input id="admin-password" type="password" autocomplete="current-password"></label><button class="button button-light" id="admin-login">Войти</button><p class="small muted" id="admin-error">' + context.esc(message || "") + '</p></div>';
    document.getElementById("admin-login").addEventListener("click", async () => {
      try {
        await api("/api/admin/login", { method: "POST", body: JSON.stringify({ password: document.getElementById("admin-password").value }) });
        session = true;
        dashboard(date);
      } catch (error) { document.getElementById("admin-error").textContent = error.message; }
    });
  }

  async function dashboard(selectedDate) {
    const currentDate = selectedDate || date;
    content.innerHTML = '<div class="admin-toolbar"><label class="field"><span>Дата</span><input id="admin-date" type="date" value="' + currentDate + '"></label><button class="button button-outline" id="admin-refresh">Обновить</button></div>' +
      '<div class="admin-stats" id="admin-stats"></div><div class="panel admin-panel"><div class="panel-head"><div><span class="tiny-label">DAILY SCHEDULE</span><h2>Записи</h2></div><span class="small muted" id="admin-count"></span></div><div id="admin-appointments"></div></div>' +
      '<div class="admin-grid"><section class="panel"><span class="tiny-label">TIME MANAGEMENT</span><h2>Закрыть время</h2><label class="field"><span>Мастер</span><select id="block-barber"><option value="">Все мастера</option></select></label><label class="field"><span>Время</span><select id="block-time"></select></label><label class="field"><span>Причина</span><input id="block-note" value="Занято по телефону"></label><button class="button button-light" id="block-submit">Заблокировать</button><div id="block-list"></div></section>' +
      '<section class="panel"><span class="tiny-label">TEAM</span><h2>Мастера</h2><label class="field"><span>Имя мастера</span><input id="new-barber" placeholder="Имя и фамилия"></label><label class="field"><span>Должность</span><input id="new-title" value="Барбер"></label><button class="button button-light" id="add-barber">Добавить мастера</button><div id="barber-list"></div></section></div>' +
      '<section class="panel manual-panel"><span class="tiny-label">PHONE BOOKINGS</span><h2>Добавить запись вручную</h2><div class="manual-grid"><label class="field"><span>Клиент</span><input id="manual-name" placeholder="Имя клиента"></label><label class="field"><span>Телефон</span><input id="manual-phone" placeholder="+7 900 000-00-00"></label><label class="field"><span>Услуга</span><select id="manual-service"></select></label><label class="field"><span>Мастер</span><select id="manual-barber"></select></label><label class="field"><span>Время</span><select id="manual-time"></select></label></div><button class="button button-light" id="manual-submit">Сохранить запись</button></section>';
    await refreshLists(currentDate);
    document.getElementById("admin-date").addEventListener("change", event => dashboard(event.target.value));
    document.getElementById("admin-refresh").addEventListener("click", () => dashboard(document.getElementById("admin-date").value));
    document.getElementById("block-submit").addEventListener("click", async () => {
      try {
        await api("/api/admin/blocks", { method: "POST", body: JSON.stringify({
          date: currentDate, time: document.getElementById("block-time").value,
          barberId: document.getElementById("block-barber").value || null,
          note: document.getElementById("block-note").value
        }) });
        context.toast("Время заблокировано.");
        dashboard(currentDate);
      } catch (error) { context.toast(error.message, "error"); }
    });
    document.getElementById("add-barber").addEventListener("click", async () => {
      try {
        await api("/api/admin/barbers", { method: "POST", body: JSON.stringify({
          name: document.getElementById("new-barber").value,
          title: document.getElementById("new-title").value
        }) });
        context.toast("Барбер добавлен.");
        dashboard(currentDate);
      } catch (error) { context.toast(error.message, "error"); }
    });
    document.getElementById("manual-submit").addEventListener("click", async () => {
      try {
        await api("/api/admin/appointments", { method: "POST", body: JSON.stringify({
          date: currentDate,
          time: document.getElementById("manual-time").value,
          clientName: document.getElementById("manual-name").value,
          phone: document.getElementById("manual-phone").value,
          serviceId: document.getElementById("manual-service").value,
          barberId: document.getElementById("manual-barber").value
        }) });
        context.toast("Запись добавлена.");
        dashboard(currentDate);
      } catch (error) { context.toast(error.message, "error"); }
    });
  }

  async function refreshLists(currentDate) {
    const [appointmentData, blockData, barberData, serviceData] = await Promise.all([
      api("/api/admin/appointments?date=" + currentDate),
      api("/api/admin/blocks?date=" + currentDate),
      api("/api/barbers"),
      api("/api/services")
    ]);
    const appointments = appointmentData.appointments || [];
    const blocks = blockData.blocks || [];
    const barbers = barberData.barbers || [];
    const services = serviceData.services || [];
    document.getElementById("admin-stats").innerHTML =
      '<div class="stat-card"><span>ЗАПИСЕЙ</span><b>' + appointments.filter(item => item.status === "confirmed").length + '</b></div>' +
      '<div class="stat-card"><span>МАСТЕРОВ</span><b>' + barbers.length + '</b></div>' +
      '<div class="stat-card"><span>БЛОКИРОВОК</span><b>' + blocks.length + '</b></div>';
    document.getElementById("admin-count").textContent = appointments.length + " всего";
    document.getElementById("admin-appointments").innerHTML = appointments.length ? appointments.map(item => {
      const time = new Date(item.start_at).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" });
      return '<article class="admin-row"><div class="admin-time">' + time + '</div><div class="admin-row-main"><b>' + context.esc(item.client_name) + '</b><span>' + context.esc(item.service && item.service.name || "Услуга") + ' · ' + context.esc(item.barber && item.barber.name || "Мастер") + '</span><small>' + context.esc(item.client_phone) + '</small></div><div class="admin-row-actions"><span class="status status-' + item.status + '">' + item.status + '</span>' +
        (item.status === "confirmed" ? '<button class="mini-action" data-cancel="' + item.id + '">Отменить</button><button class="mini-action" data-done="' + item.id + '">Завершить</button>' : '') + '</div></article>';
    }).join("") : '<p class="empty-state">На эту дату записей пока нет.</p>';
    document.getElementById("block-barber").innerHTML = '<option value="">Все мастера</option>' + barbers.map(item => '<option value="' + item.id + '">' + context.esc(item.name) + '</option>').join("");
    const slotOptions = [];
    for (let hour = 10; hour <= 18; hour += 1) {
      const time = (hour < 10 ? "0" : "") + hour + ":30";
      slotOptions.push('<option value="' + time + '">' + time + '</option>');
    }
    document.getElementById("block-time").innerHTML = slotOptions.join("");
    document.getElementById("manual-time").innerHTML = slotOptions.join("");
    document.getElementById("manual-service").innerHTML = services.map(item => '<option value="' + item.id + '">' + context.esc(item.name) + ' · ' + context.money(item.price_rub) + '</option>').join("");
    document.getElementById("manual-barber").innerHTML = barbers.map(item => '<option value="' + item.id + '">' + context.esc(item.name) + '</option>').join("");
    document.getElementById("barber-list").innerHTML = barbers.map(item => '<div class="simple-list-row"><span>' + context.esc(item.name) + '</span><small>' + context.esc(item.title || "Барбер") + '</small></div>').join("") || '<p class="muted small">Добавь первого барбера, чтобы открыть запись.</p>';
    document.getElementById("block-list").innerHTML = blocks.map(item => {
      const time = new Date(item.start_at).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" });
      return '<div class="simple-list-row"><span>' + time + ' · ' + context.esc(item.barber && item.barber.name || "Все мастера") + '</span><button class="mini-action" data-unblock="' + item.id + '">Открыть</button></div>';
    }).join("") || '<p class="muted small">Нет закрытых интервалов.</p>';

    document.querySelectorAll("[data-cancel]").forEach(button => button.addEventListener("click", () => changeStatus(button.dataset.cancel, "cancelled", currentDate)));
    document.querySelectorAll("[data-done]").forEach(button => button.addEventListener("click", () => changeStatus(button.dataset.done, "completed", currentDate)));
    document.querySelectorAll("[data-unblock]").forEach(button => button.addEventListener("click", async () => {
      try { await api("/api/admin/blocks/" + button.dataset.unblock, { method: "DELETE" }); context.toast("Время снова доступно."); dashboard(currentDate); }
      catch (error) { context.toast(error.message, "error"); }
    }));
  }

  async function changeStatus(id, status, currentDate) {
    try {
      await api("/api/admin/appointments/" + id, { method: "PATCH", body: JSON.stringify({ status }) });
      context.toast(status === "cancelled" ? "Запись отменена." : "Запись отмечена как завершённая.");
      dashboard(currentDate);
    } catch (error) { context.toast(error.message, "error"); }
  }

  await check();
}