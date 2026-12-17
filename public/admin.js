const tg = window.Telegram?.WebApp;
const initData = tg?.initData || '';
const $ = (id) => document.getElementById(id);
const state = {
  page: 'overview',
  admin: null,
  settings: null,
  offsets: { feedback: 0, reports: 0, events: 0, users: 0, chat: 0, audit: 0 },
  pageSize: 40,
  currentUserId: null,
  currentUser: null,
  toastTimer: null,
};

const PAGE_META = {
  overview: ['Обзор', 'ОБЗОР', 'Состояние приложения и последние события.'],
  feedback: ['Обращения', 'ОБРАЩЕНИЯ', 'Сообщения об ошибках и предложения пользователей.'],
  reports: ['Жалобы', 'ЖАЛОБЫ', 'Модерация пользовательских меток.'],
  events: ['Метки', 'МЕТКИ', 'Все опубликованные метки и их статус.'],
  users: ['Пользователи', 'ПОЛЬЗОВАТЕЛИ', 'Профили, активность и модерация аккаунтов.'],
  chat: ['Общий чат', 'ОБЩИЙ ЧАТ', 'Модерация сообщений сообщества.'],
  system: ['Настройки приложения', 'СИСТЕМА', 'Центральное управление функциями приложения.'],
  audit: ['Журнал действий', 'ЖУРНАЛ', 'История действий администраторов.'],
};
const STATUS_LABELS = {
  new: 'Новое', reviewing: 'Рассматривается', resolved: 'Решено',
  rejected: 'Отклонено', dismissed: 'Отклонено', active: 'Активна',
  hidden: 'Скрыта', expired: 'Истекла',
};
const ACTION_LABELS = {
  'feedback.status_changed': 'Изменён статус обращения',
  'report.keep': 'Жалоба рассмотрена — метка оставлена',
  'report.hide': 'Метка скрыта по жалобе',
  'report.dismiss': 'Жалоба отклонена',
  'event.hidden': 'Метка скрыта',
  'event.restored': 'Метка восстановлена',
  'user.warn': 'Выдано предупреждение',
  'user.suspend': 'Пользователь временно ограничен',
  'user.ban': 'Пользователь заблокирован',
  'user.restore': 'Ограничения пользователя сняты',
  'user.access_updated': 'Изменён срок доступа пользователя',
  'user.admin_granted': 'Назначен администратор',
  'user.admin_revoked': 'Сняты права администратора',
  'chat_message.deleted': 'Сообщение удалено',
  'system.settings_updated': 'Изменены настройки приложения',
};
const dateFormat = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}
function date(value) {
  const parsed = value ? new Date(value) : null;
  return parsed && !Number.isNaN(parsed.getTime()) ? dateFormat.format(parsed) : '—';
}
function initials(value) {
  return String(value || 'М').trim().slice(0, 1).toLocaleUpperCase('ru-RU');
}
function displayName(profile) {
  if (!profile) return 'Пользователь';
  return profile.display_name || [profile.first_name, profile.last_name].filter(Boolean).join(' ') || 'Пользователь';
}
function username(profile) {
  return profile?.username ? '@' + profile.username : 'Telegram ID: ' + (profile?.telegram_id ?? '—');
}
function pill(status) {
  return '<span class="pill ' + esc(status || '') + '">' + esc(STATUS_LABELS[status] || status || '—') + '</span>';
}
function showToast(message, type = 'info') {
  const node = $('toast');
  node.textContent = message;
  node.dataset.type = type;
  node.classList.add('show');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => node.classList.remove('show'), 2800);
}
function setBusy(button, busy, label) {
  if (!button) return;
  if (busy) {
    button.dataset.originalText = button.textContent;
    button.textContent = label || 'Сохраняем…';
    button.disabled = true;
  } else {
    button.textContent = button.dataset.originalText || button.textContent;
    button.disabled = false;
  }
}
async function api(path, payload = {}, query = {}) {
  if (!initData) throw new Error('Нет подписанных данных Telegram. Откройте панель через Telegram Mini App.');
  const url = new URL(path, window.location.origin);
  for (const [key, value] of Object.entries(query)) {
    if (value !== '' && value !== null && value !== undefined) url.searchParams.set(key, String(value));
  }
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...payload, initData }),
    cache: 'no-store',
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'Сервер отклонил запрос (' + response.status + ').');
  return result;
}
function setAuthError(title, message) {
  $('authTitle').textContent = title;
  $('authDescription').textContent = message;
  $('authLoader').hidden = true;
  $('authBack').hidden = false;
}
function setAdminIdentity(admin) {
  $('adminName').textContent = admin.name || 'Администратор';
  $('adminUsername').textContent = admin.username ? '@' + admin.username : 'ID ' + admin.id;
  state.admin = admin;
  $('adminAvatar').textContent = initials(admin.name);
}
function openPage(page) {
  if (!PAGE_META[page]) return;
  state.page = page;
  document.querySelectorAll('.nav-item[data-page]').forEach((item) => item.classList.toggle('active', item.dataset.page === page));
  document.querySelectorAll('.page').forEach((item) => item.classList.toggle('active', item.id === 'page-' + page));
  const [title, crumb, subtitle] = PAGE_META[page];
  $('pageTitle').textContent = title;
  $('pageCrumb').textContent = crumb;
  $('pageSubtitle').textContent = subtitle;
  if (window.innerWidth <= 720) window.scrollTo({ top: 0, behavior: 'smooth' });
  loadPage(page).catch((error) => showToast(error.message, 'error'));
}
async function initialize() {
  tg?.ready?.();
  tg?.expand?.();
  $('authBack').addEventListener('click', () => window.location.assign('/'));
  if (!initData) {
    setAuthError('Откройте через Telegram', 'Административная панель доступна только внутри Telegram Mini App. Откройте её из профиля приложения.');
    return;
  }
  try {
    const session = await api('/api/admin/session');
    state.admin = session.admin;
    state.settings = session.settings;
    setAdminIdentity(session.admin);
    $('authShell').hidden = true;
    $('adminShell').hidden = false;
    applySystemState(session.settings);
    await loadPage('overview');
  } catch (error) {
    setAuthError('Доступ запрещён', error.message || 'Telegram-аккаунт не найден в списке администраторов.');
  }
}
async function loadPage(page) {
  if (page === 'overview') return loadOverview();
  if (page === 'feedback') return loadFeedback(true);
  if (page === 'reports') return loadReports(true);
  if (page === 'events') return loadEvents(true);
  if (page === 'users') return loadUsers(true);
  if (page === 'chat') return loadChat(true);
  if (page === 'system') return loadSystem();
  if (page === 'audit') return loadAudit(true);
}

function renderActivity(rows, admin = false) {
  if (!rows?.length) return '<div class="empty-state">Пока нет записей.</div>';
  return rows.map((row) => {
    const title = admin ? (ACTION_LABELS[row.action] || row.action) : row.title || 'Событие';
    const sub = admin
      ? displayName(row.actor) + ' · ' + (row.actor?.username ? '@' + row.actor.username : 'ID ' + row.actor_telegram_id)
      : ({ 'user.created': 'Новый пользователь', 'event.created': 'Опубликована метка', 'feedback.created': 'Новое обращение', 'chat.message': 'Сообщение в чате' }[row.type] || 'Активность');
    return '<div class="activity-item"><span class="activity-dot"></span><div class="activity-copy"><b>' + esc(title) + '</b><small>' + esc(sub) + '</small></div><time class="activity-time">' + esc(date(row.created_at)) + '</time></div>';
  }).join('');
}
async function loadOverview() {
  const data = await api('/api/admin/overview');
  const v = data.overview || {};
  const stats = [
    ['Пользователи', v.total_users, 'Всего зарегистрировано', ''],
    ['Новые сегодня', v.users_today, 'С начала текущего дня', ''],
    ['Новые за 7 дней', v.users_week, 'За последние семь дней', ''],
    ['Активные метки', v.active_markers, 'На карте прямо сейчас', ''],
    ['Новые обращения', v.new_feedback, 'Ожидают рассмотрения', ''],
    ['Открытые жалобы', v.open_reports, 'Требуют решения', ''],
  ];
  $('overviewStats').innerHTML = stats.map((item, index) =>
    '<article class="stat-card"><div class="stat-label">' + esc(item[0]) + '</div><strong class="stat-value ' + (index > 3 && Number(item[1]) > 0 ? 'stat-accent' : '') + '">' + esc(Number(item[1] || 0).toLocaleString('ru-RU')) + '</strong><div class="stat-foot">' + esc(item[2]) + '</div></article>'
  ).join('');
  $('activityList').innerHTML = renderActivity(v.recent_activity || []);
  $('adminActivityList').innerHTML = renderActivity(v.recent_admin_actions || [], true);
  setBadge('feedbackBadge', v.new_feedback);
  setBadge('reportsBadge', v.open_reports);
  $('maintenanceBanner').hidden = state.settings?.maintenanceMode !== true;
}
function setBadge(id, count) {
  const node = $(id);
  const number = Number(count || 0);
  node.textContent = number > 99 ? '99+' : String(number);
  node.hidden = number <= 0;
}
function appendOrReplace(target, html, reset) {
  if (reset) $(target).innerHTML = html || '<div class="empty-state">Ничего не найдено.</div>';
  else if (html) $(target).insertAdjacentHTML('beforeend', html);
}

async function loadFeedback(reset) {
  if (reset) state.offsets.feedback = 0;
  const rows = await api('/api/admin/feedback/list', {}, {
    limit: state.pageSize, offset: state.offsets.feedback,
    status: $('feedbackStatus').value, kind: $('feedbackKind').value, q: $('feedbackSearch').value.trim(),
  });
  const list = rows.feedback || [];
  appendOrReplace('feedbackList', list.map(renderFeedback).join(''), reset);
  state.offsets.feedback += list.length;
  $('feedbackMore').hidden = list.length < state.pageSize;
}
function renderFeedback(item) {
  const author = displayName(item.author);
  const note = item.admin_note || '';
  const statusOptions = ['new', 'reviewing', 'resolved', 'rejected'].map((status) =>
    '<option value="' + status + '"' + (item.status === status ? ' selected' : '') + '>' + esc(STATUS_LABELS[status]) + '</option>'
  ).join('');
  return '<article class="record-card" data-record-id="' + esc(item.id) + '"><div class="record-top"><div><h3 class="record-title">' + (item.kind === 'bug' ? 'Сообщение об ошибке' : 'Предложение') + '</h3><div class="record-meta"><span>' + esc(author) + '</span><span>' + esc(username(item.author)) + '</span><span>' + esc(date(item.created_at)) + '</span></div></div>' + pill(item.status) + '</div><p class="record-text">' + esc(item.message) + '</p><div class="record-author"><span class="mini-avatar">' + esc(initials(author)) + '</span><div class="record-author-copy"><b>' + esc(author) + '</b><small>ID ' + esc(item.author_telegram_id) + '</small></div></div><div class="record-actions"><select aria-label="Новый статус" data-feedback-status="' + esc(item.id) + '">' + statusOptions + '</select><input class="note-input" data-feedback-note="' + esc(item.id) + '" value="' + esc(note) + '" maxlength="500" placeholder="Внутренняя заметка"><button class="small-button good" data-action="feedback-save" data-id="' + esc(item.id) + '">Сохранить</button></div></article>';
}

async function loadReports(reset) {
  if (reset) state.offsets.reports = 0;
  const rows = await api('/api/admin/reports/list', {}, {
    limit: state.pageSize, offset: state.offsets.reports, status: $('reportStatus').value,
  });
  const list = rows.reports || [];
  appendOrReplace('reportsList', list.map(renderReport).join(''), reset);
  state.offsets.reports += list.length;
  $('reportsMore').hidden = list.length < state.pageSize;
}
function renderReport(report) {
  const event = report.event;
  const reporter = displayName(report.reporter);
  if (!event) {
    return '<article class="record-card"><div class="record-top"><div><h3 class="record-title">Жалоба на отсутствующую метку</h3><div class="record-meta"><span>' + esc(reporter) + '</span><span>' + esc(date(report.created_at)) + '</span></div></div>' + pill(report.status) + '</div><p class="record-text">Метка удалена или больше недоступна.</p></article>';
  }
  const author = displayName(report.author);
  const mapUrl = 'https://www.openstreetmap.org/?mlat=' + encodeURIComponent(event.latitude) + '&mlon=' + encodeURIComponent(event.longitude) + '#map=16/' + encodeURIComponent(event.latitude) + '/' + encodeURIComponent(event.longitude);
  const actions = report.status === 'new' || report.status === 'reviewing'
    ? '<div class="record-actions"><button class="small-button good" data-action="report-keep" data-event="' + esc(event.id) + '" data-reporter="' + esc(report.reporter_telegram_id) + '">Оставить метку</button><button class="small-button danger" data-action="report-hide" data-event="' + esc(event.id) + '" data-reporter="' + esc(report.reporter_telegram_id) + '">Скрыть метку</button><button class="small-button" data-action="report-dismiss" data-event="' + esc(event.id) + '" data-reporter="' + esc(report.reporter_telegram_id) + '">Отклонить жалобу</button></div>'
    : '';
  return '<article class="record-card"><div class="record-top"><div><h3 class="record-title">Жалоба на метку</h3><div class="record-meta"><span>' + esc(date(report.created_at)) + '</span><span>Автор метки: ' + esc(author) + '</span></div></div>' + pill(report.status) + '</div><p class="record-text">' + esc(event.description) + '</p><p class="record-text"><b>Причина жалобы:</b> ' + esc(report.reason || 'Не указана (старая жалоба)') + '</p><div class="record-meta"><span>Жалоба от: ' + esc(reporter) + ' · ID ' + esc(report.reporter_telegram_id) + '</span><span>Метка: ' + esc(event.id) + '</span></div><div class="record-meta" style="margin-top:8px"><span>Координаты: ' + esc(Number(event.latitude).toFixed(5)) + ', ' + esc(Number(event.longitude).toFixed(5)) + '</span><span>Истекает: ' + esc(date(event.expires_at)) + '</span></div><div class="record-actions"><a class="small-button" href="' + esc(mapUrl) + '" target="_blank" rel="noopener noreferrer">Открыть на карте ↗</a>' + actions + '</div></article>';
}

async function loadEvents(reset) {
  if (reset) state.offsets.events = 0;
  const rows = await api('/api/admin/events/list', {}, {
    limit: state.pageSize, offset: state.offsets.events,
    status: $('eventsStatus').value, q: $('eventsSearch').value.trim(),
  });
  const list = rows.events || [];
  appendOrReplace('eventsList', list.map(renderEvent).join(''), reset);
  state.offsets.events += list.length;
  $('eventsMore').hidden = list.length < state.pageSize;
}
function renderEvent(item) {
  const name = displayName(item.author);
  const expired = new Date(item.expires_at).getTime() <= Date.now();
  const status = expired ? 'expired' : item.status;
  const canRestore = status !== 'active' && !expired;
  const action = status === 'active'
    ? '<button class="small-button danger" data-action="event-hide" data-id="' + esc(item.id) + '">Скрыть</button>'
    : canRestore ? '<button class="small-button good" data-action="event-restore" data-id="' + esc(item.id) + '">Восстановить</button>' : '';
  const mapUrl = 'https://www.openstreetmap.org/?mlat=' + encodeURIComponent(item.latitude) + '&mlon=' + encodeURIComponent(item.longitude) + '#map=16/' + encodeURIComponent(item.latitude) + '/' + encodeURIComponent(item.longitude);
  return '<article class="record-card"><div class="record-top"><div><h3 class="record-title">' + esc(item.description.slice(0, 110)) + '</h3><div class="record-meta"><span>Автор: ' + esc(name) + '</span><span>ID ' + esc(item.author_telegram_id) + '</span><span>' + esc(date(item.created_at)) + '</span></div></div>' + pill(status) + '</div><div class="record-meta" style="margin-top:10px"><span>ID метки: ' + esc(item.id) + '</span><span>Координаты: ' + esc(Number(item.latitude).toFixed(5)) + ', ' + esc(Number(item.longitude).toFixed(5)) + '</span><span>До: ' + esc(date(item.expires_at)) + '</span></div><p class="record-text">' + esc(item.description) + '</p><div class="record-actions"><a class="small-button" href="' + esc(mapUrl) + '" target="_blank" rel="noopener noreferrer">Открыть на карте ↗</a>' + action + '</div></article>';
}

async function loadUsers(reset) {
  if (reset) state.offsets.users = 0;
  const rows = await api('/api/admin/users/list', {}, {
    limit: state.pageSize, offset: state.offsets.users, q: $('usersSearch').value.trim(),
  });
  const list = rows.users || [];
  appendOrReplace('usersList', list.map(renderUser).join(''), reset);
  state.offsets.users += list.length;
  $('usersMore').hidden = list.length < state.pageSize;
}
function renderUser(user) {
  const name = displayName(user);
  const expired = user.access_expires_at && new Date(user.access_expires_at).getTime() <= Date.now();
  let status = user.is_owner ? 'Владелец' : user.is_admin ? 'Администратор' : user.is_blocked ? 'Заблокирован' : expired ? 'Доступ истёк' : user.suspended_until && new Date(user.suspended_until).getTime() > Date.now() ? 'Ограничен' : 'Активен';
  const statusClass = user.is_owner || user.is_admin ? 'reviewing' : user.is_blocked || expired ? 'blocked' : 'active';
  const avatar = user.photo_url
    ? '<img class="user-avatar-image" src="' + esc(user.photo_url) + '" alt="" referrerpolicy="no-referrer">'
    : '<span>' + esc(initials(name)) + '</span>';
  return '<button class="record-card user-row" data-action="user-open" data-id="' + esc(user.telegram_id) + '" style="width:100%;text-align:left"><span class="user-row-avatar">' + avatar + '</span><span class="user-row-copy"><b>' + esc(name) + '</b><small>' + esc(user.username ? '@' + user.username : 'ID ' + user.telegram_id) + '</small></span><span class="user-row-status"><span class="pill ' + statusClass + '">' + esc(status) + '</span><span class="user-row-chevron">›</span></span></button>';
}

function localDateTimeValue(value) {
  if (!value) return '';
  const dateValue = new Date(value);
  if (Number.isNaN(dateValue.getTime())) return '';
  const local = new Date(dateValue.getTime() - dateValue.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}
async function openUserDetail(id) {
  state.currentUserId = id;
  const detail = await api('/api/admin/users/detail', { telegramId: id });
  const p = detail.profile;
  state.currentUser = p;
  const name = displayName(p);
  const isOwner = p.is_owner === true;
  const isAdmin = p.is_admin === true || isOwner;
  const expired = p.access_expires_at && new Date(p.access_expires_at).getTime() <= Date.now();
  const active = !p.is_blocked && !expired && !(p.suspended_until && new Date(p.suspended_until).getTime() > Date.now());
  const markerRows = (detail.events || []).slice(0, 8).map((item) => '<div class="detail-line"><span>' + esc(date(item.created_at)) + '</span><span>' + esc(item.description.slice(0, 100)) + ' · ' + esc(STATUS_LABELS[item.status] || item.status) + '</span></div>').join('') || '<p class="muted">Метки отсутствуют.</p>';
  const messageRows = (detail.messages || []).slice(0, 8).map((item) => '<div class="detail-line"><span>' + esc(date(item.created_at)) + '</span><span>' + esc(item.deleted_at ? 'Сообщение удалено' : item.message.slice(0, 100)) + '</span></div>').join('') || '<p class="muted">Сообщений нет.</p>';
  const moderationRows = (detail.moderation || []).map((item) => '<div class="detail-line"><span>' + esc(date(item.created_at)) + '</span><span>' + esc(item.action) + ': ' + esc(item.reason) + '</span></div>').join('') || '<p class="muted">История модерации пуста.</p>';
  const accessLabel = isOwner ? 'Бессрочно (владелец)' : !p.access_expires_at ? 'Навсегда' : expired ? 'Истёк ' + date(p.access_expires_at) : 'До ' + date(p.access_expires_at);
  const roleLabel = isOwner ? 'Владелец проекта' : isAdmin ? 'Администратор' : 'Пользователь';
  $('dialogTitle').textContent = name;
  $('dialogBody').innerHTML =
    '<section class="dialog-section"><h3>Профиль пользователя</h3>' +
      '<div class="detail-line"><span>Telegram</span><span>' + esc(username(p)) + '</span></div>' +
      '<div class="detail-line"><span>ID</span><span>' + esc(p.telegram_id) + '</span></div>' +
      '<div class="detail-line"><span>Роль</span><span>' + esc(roleLabel) + '</span></div>' +
      '<div class="detail-line"><span>Доступ</span><span>' + esc(accessLabel) + '</span></div>' +
      '<div class="detail-line"><span>Зарегистрирован</span><span>' + esc(date(p.created_at)) + '</span></div>' +
      '<div class="detail-line"><span>Статус</span><span>' + (active ? 'Активен' : p.is_blocked ? 'Заблокирован' : expired ? 'Срок доступа истёк' : 'Временное ограничение до ' + esc(date(p.suspended_until))) + '</span></div>' +
      (p.moderation_note ? '<div class="detail-line"><span>Причина</span><span>' + esc(p.moderation_note) + '</span></div>' : '') +
    '</section>' +
    '<section class="dialog-section"><h3>Управление доступом к приложению</h3>' +
      (isOwner ? '<p class="muted">У владельца проекта бессрочный доступ. Изменять его нельзя.</p>' : isAdmin ? '<p class="muted">Администраторы имеют постоянный доступ. Чтобы ограничить доступ, сначала снимите административную роль.</p>' :
        '<form class="dialog-form" id="accessForm"><label for="accessExpiresAt">Доступ до (оставьте пустым для «Навсегда»)</label><input id="accessExpiresAt" type="datetime-local" value="' + esc(localDateTimeValue(p.access_expires_at)) + '"><button class="button primary" type="submit">Сохранить срок доступа</button></form>') +
    '</section>' +
    (state.admin?.isOwner && !isOwner && !p.is_env_admin ? '<section class="dialog-section"><h3>Права администратора</h3><form class="dialog-form" id="roleForm"><p class="muted">' + (isAdmin ? 'Пользователь сейчас имеет права администратора.' : 'Назначить этому пользователю права администратора.') + '</p><button class="button ' + (isAdmin ? 'secondary' : 'primary') + '" type="submit">' + (isAdmin ? 'Снять права администратора' : 'Сделать администратором') + '</button></form></section>' : '') +
    '<section class="dialog-section"><h3>Последние метки</h3>' + markerRows + '</section>' +
    '<section class="dialog-section"><h3>Последние сообщения</h3>' + messageRows + '</section>' +
    '<section class="dialog-section"><h3>История модерации</h3>' + moderationRows + '</section>' +
    (isOwner || isAdmin ? '<p class="muted">Для владельца и администратора пользовательские санкции недоступны.</p>' :
      '<form class="dialog-form" id="moderationForm">' +
        '<h3>Действие модерации</h3>' +
        '<label for="moderationAction">Операция</label><select id="moderationAction"><option value="warn">Предупреждение</option><option value="suspend">Временное ограничение</option><option value="ban">Блокировка</option><option value="restore">Снять ограничения</option></select>' +
        '<div class="dialog-form-row"><div><label for="moderationHours">Срок, часов</label><input id="moderationHours" type="number" min="1" max="720" value="24"></div><div><label for="moderationReason">Причина</label><input id="moderationReason" maxlength="500" placeholder="Обязательна для санкции"></div></div>' +
        '<button class="button primary" type="submit">Применить действие</button>' +
      '</form>');
  $('detailDialog').showModal();
}
async function submitAccess(event) {
  event.preventDefault();
  const value = $('accessExpiresAt').value;
  const accessExpiresAt = value ? new Date(value).toISOString() : null;
  if (accessExpiresAt && new Date(accessExpiresAt).getTime() <= Date.now()) {
    return showToast('Дата окончания доступа должна быть в будущем.', 'error');
  }
  const button = $('accessForm').querySelector('button[type="submit"]');
  setBusy(button, true);
  try {
    await api('/api/admin/users/access', { telegramId: state.currentUserId, accessExpiresAt });
    showToast(accessExpiresAt ? 'Срок доступа обновлён.' : 'Выдан бессрочный доступ.');
    await openUserDetail(state.currentUserId);
    await loadUsers(true);
  } catch (error) { showToast(error.message, 'error'); }
  finally { if (button.isConnected) setBusy(button, false); }
}
async function submitRole(event) {
  event.preventDefault();
  if (!state.admin?.isOwner || !state.currentUser) return;
  const target = state.currentUser;
  const name = displayName(target);
  const handle = target.username ? '@' + target.username : 'Telegram ID ' + target.telegram_id;
  const action = target.is_admin ? 'revoke' : 'grant';
  if (action === 'grant') {
    if (!window.confirm('Вы уверены, что хотите назначить ' + name + ' администратором?')) return;
    if (!window.confirm('Вы ТОЧНО хотите сделать пользователя ' + name + ' (' + handle + ') администратором? Он получит доступ к административной панели и управлению приложением.')) return;
  } else {
    if (!window.confirm('Снять права администратора у ' + name + ' (' + handle + ')?')) return;
    if (!window.confirm('Подтвердите ещё раз: вы точно хотите лишить ' + name + ' (' + handle + ') прав администратора?')) return;
  }
  const button = $('roleForm').querySelector('button[type="submit"]');
  setBusy(button, true);
  try {
    await api('/api/admin/users/role', { telegramId: state.currentUserId, action });
    showToast(action === 'grant' ? 'Пользователь назначен администратором.' : 'Права администратора сняты.');
    await openUserDetail(state.currentUserId);
    await loadUsers(true);
  } catch (error) { showToast(error.message, 'error'); }
  finally { if (button.isConnected) setBusy(button, false); }
}
async function submitModeration(event) {
  event.preventDefault();
  const action = $('moderationAction').value;
  const reason = $('moderationReason').value.trim();
  if (action !== 'restore' && reason.length < 3) return showToast('Укажите причину не короче 3 символов.', 'error');
  const label = { warn: 'выдать предупреждение', suspend: 'временно ограничить пользователя', ban: 'заблокировать пользователя', restore: 'снять ограничения' }[action];
  if (!window.confirm('Подтвердите действие: ' + label + '?')) return;
  const button = $('moderationForm').querySelector('button[type="submit"]');
  setBusy(button, true);
  try {
    await api('/api/admin/users/moderate', {
      telegramId: state.currentUserId, action, reason, hours: Number($('moderationHours').value),
    });
    showToast('Действие модерации сохранено.');
    $('detailDialog').close();
    await loadUsers(true);
  } catch (error) {
    showToast(error.message, 'error');
  } finally { setBusy(button, false); }
}

async function loadChat(reset) {
  if (reset) state.offsets.chat = 0;
  const rows = await api('/api/admin/chat/list', {}, { limit: state.pageSize, offset: state.offsets.chat });
  const list = rows.messages || [];
  appendOrReplace('chatList', list.map(renderChat).join(''), reset);
  state.offsets.chat += list.length;
  $('chatMore').hidden = list.length < state.pageSize;
}
function renderChat(item) {
  const removed = Boolean(item.deleted_at);
  return '<article class="record-card"><div class="record-top"><div class="record-author"><span class="mini-avatar">' + esc(initials(item.author_name)) + '</span><div class="record-author-copy"><b>' + esc(item.author_name) + '</b><small>' + esc(item.author_username ? '@' + item.author_username : 'ID ' + item.author_telegram_id) + ' · ' + esc(date(item.created_at)) + '</small></div></div>' + (removed ? '<span class="pill dismissed">Удалено</span>' : '<span class="pill active">Опубликовано</span>') + '</div><p class="record-text">' + esc(item.message) + '</p>' + (!removed ? '<div class="record-actions"><button class="small-button danger" data-action="chat-delete" data-id="' + esc(item.id) + '">Удалить у всех</button></div>' : '') + '</article>';
}

function applySystemState(settings) {
  state.settings = settings;
  $('systemMaintenance').checked = settings.maintenanceMode === true;
  $('systemPublishing').checked = settings.publishingEnabled !== false;
  $('systemChat').checked = settings.chatEnabled !== false;
  $('systemFeedback').checked = settings.feedbackEnabled !== false;
  $('systemAnnouncement').value = settings.announcement || '';
  $('systemSavedAt').textContent = 'Настройки загружены с сервера';
  $('maintenanceBanner').hidden = settings.maintenanceMode !== true;
}
async function loadSystem() {
  const data = await api('/api/admin/system/settings');
  applySystemState(data.settings);
}
async function saveSystem(button) {
  const settings = {
    maintenanceMode: $('systemMaintenance').checked,
    publishingEnabled: $('systemPublishing').checked,
    chatEnabled: $('systemChat').checked,
    feedbackEnabled: $('systemFeedback').checked,
    announcement: $('systemAnnouncement').value.trim(),
  };
  if (settings.maintenanceMode && !window.confirm('Включить режим обслуживания? Публикации, чат и обращения будут недоступны пользователям.')) return;
  setBusy(button, true);
  try {
    const data = await api('/api/admin/system/update', { settings });
    applySystemState(data.settings);
    showToast('Настройки приложения сохранены.');
  } catch (error) {
    showToast(error.message, 'error');
  } finally { setBusy(button, false); }
}

async function loadAudit(reset) {
  if (reset) state.offsets.audit = 0;
  const data = await api('/api/admin/audit/list', {}, { limit: state.pageSize, offset: state.offsets.audit });
  const rows = data.entries || [];
  appendOrReplace('auditList', rows.map(renderAudit).join(''), reset);
  state.offsets.audit += rows.length;
  $('auditMore').hidden = rows.length < state.pageSize;
}
function renderAudit(item) {
  const actor = displayName(item.actor);
  const label = ACTION_LABELS[item.action] || item.action;
  return '<article class="record-card"><div class="record-top"><div><h3 class="record-title">' + esc(label) + '</h3><div class="record-meta"><span>' + esc(actor) + '</span><span>ID ' + esc(item.actor_telegram_id) + '</span><span>' + esc(date(item.created_at)) + '</span></div></div><span class="pill reviewing">' + esc(item.entity_type) + '</span></div><div class="record-meta" style="margin-top:10px"><span>Объект: ' + esc(item.entity_id || '—') + '</span></div><details style="margin-top:10px"><summary class="text-button">Детали операции</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere;font-size:10px;color:#777d8c">' + esc(JSON.stringify(item.details || {}, null, 2)) + '</pre></details></article>';
}

async function updateFeedback(id) {
  const status = document.querySelector('[data-feedback-status="' + CSS.escape(id) + '"]')?.value;
  const note = document.querySelector('[data-feedback-note="' + CSS.escape(id) + '"]')?.value || '';
  await api('/api/admin/feedback/update', { id, status, note });
  showToast('Статус обращения обновлён.');
  await loadFeedback(true);
}
async function updateReport(button, action) {
  const actionText = { keep: 'оставить метку на карте', hide: 'скрыть метку', dismiss: 'отклонить жалобу' }[action];
  if (!window.confirm('Подтвердите: ' + actionText + '?')) return;
  const note = window.prompt('Комментарий к решению (необязательно):', '') || '';
  await api('/api/admin/reports/update', {
    eventId: button.dataset.event, reporterTelegramId: button.dataset.reporter, action, note,
  });
  showToast('Решение по жалобе сохранено.');
  await loadReports(true);
}
async function updateEvent(id, status) {
  const action = status === 'hidden' ? 'скрыть' : 'восстановить';
  if (!window.confirm('Подтвердите: ' + action + ' метку?')) return;
  await api('/api/admin/events/update', { eventId: id, status });
  showToast('Статус метки изменён.');
  await loadEvents(true);
}
async function deleteChat(id) {
  if (!window.confirm('Удалить сообщение у всех участников чата? Оно будет скрыто, но факт модерации сохранится в журнале.')) return;
  await api('/api/admin/chat/delete', { messageId: id });
  showToast('Сообщение удалено.');
  await loadChat(true);
}
function closeAdmin() {
  if (window.history.length > 1) window.history.back();
  else window.location.assign('/');
}

document.querySelectorAll('.nav-item[data-page]').forEach((item) => item.addEventListener('click', () => openPage(item.dataset.page)));
document.querySelectorAll('[data-go]').forEach((item) => item.addEventListener('click', () => openPage(item.dataset.go)));
$('refreshPage').addEventListener('click', () => loadPage(state.page).then(() => showToast('Данные обновлены.')).catch((error) => showToast(error.message, 'error')));
document.querySelectorAll('[data-refresh]').forEach((item) => item.addEventListener('click', () => loadPage(item.dataset.refresh).catch((error) => showToast(error.message, 'error'))));
$('feedbackMore').addEventListener('click', () => loadFeedback(false).catch((error) => showToast(error.message, 'error')));
$('reportsMore').addEventListener('click', () => loadReports(false).catch((error) => showToast(error.message, 'error')));
$('eventsMore').addEventListener('click', () => loadEvents(false).catch((error) => showToast(error.message, 'error')));
$('usersMore').addEventListener('click', () => loadUsers(false).catch((error) => showToast(error.message, 'error')));
$('chatMore').addEventListener('click', () => loadChat(false).catch((error) => showToast(error.message, 'error')));
$('auditMore').addEventListener('click', () => loadAudit(false).catch((error) => showToast(error.message, 'error')));
$('saveSystem').addEventListener('click', (event) => saveSystem(event.currentTarget));
$('closeAdmin').addEventListener('click', closeAdmin);
$('dialogClose').addEventListener('click', () => $('detailDialog').close());
$('detailDialog').addEventListener('click', (event) => {
  if (event.target === $('detailDialog')) $('detailDialog').close();
});
$('dialogBody').addEventListener('submit', (event) => {
  if (event.target.id === 'moderationForm') submitModeration(event);
  else if (event.target.id === 'accessForm') submitAccess(event);
  else if (event.target.id === 'roleForm') submitRole(event);
});
$('dialogBody').addEventListener('change', (event) => {
  if (event.target.id === 'moderationAction') {
    const isRestore = event.target.value === 'restore';
    $('moderationReason').disabled = isRestore;
    $('moderationHours').disabled = event.target.value !== 'suspend';
  }
});
$('eventsSearch').addEventListener('keydown', (event) => { if (event.key === 'Enter') loadEvents(true).catch((error) => showToast(error.message, 'error')); });
$('usersSearch').addEventListener('keydown', (event) => { if (event.key === 'Enter') loadUsers(true).catch((error) => showToast(error.message, 'error')); });
$('feedbackSearch').addEventListener('keydown', (event) => { if (event.key === 'Enter') loadFeedback(true).catch((error) => showToast(error.message, 'error')); });

document.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  const id = button.dataset.id;
  setBusy(button, true);
  try {
    if (action === 'feedback-save') await updateFeedback(id);
    else if (action === 'report-keep') await updateReport(button, 'keep');
    else if (action === 'report-hide') await updateReport(button, 'hide');
    else if (action === 'report-dismiss') await updateReport(button, 'dismiss');
    else if (action === 'event-hide') await updateEvent(id, 'hidden');
    else if (action === 'event-restore') await updateEvent(id, 'active');
    else if (action === 'user-open') await openUserDetail(id);
    else if (action === 'chat-delete') await deleteChat(id);
  } catch (error) {
    showToast(error.message || 'Не удалось выполнить действие.', 'error');
  } finally {
    if (button.isConnected) setBusy(button, false);
  }
});

initialize();
