const DEFAULT_SETTINGS = Object.freeze({
  maintenanceMode: false,
  publishingEnabled: true,
  chatEnabled: true,
  feedbackEnabled: true,
  announcement: '',
});

const PROFILE_COLUMNS = 'telegram_id,username,first_name,last_name,display_name,photo_url,created_at,is_blocked,suspended_until,moderation_note,is_admin,access_expires_at';
const EVENT_COLUMNS = 'id,author_telegram_id,description,latitude,longitude,created_at,expires_at,status';

export function parseAdminTelegramIds(value = process.env.ADMIN_TELEGRAM_IDS) {
  return [...new Set(String(value || '').split(/[,\s;]+/).map((part) => part.trim()).filter((part) => /^\d{1,20}$/.test(part)))];
}

export function isOwnerTelegramId(telegramId, value = process.env.ADMIN_TELEGRAM_IDS) {
  const id = String(telegramId ?? '').trim();
  return /^\d{1,20}$/.test(id) && parseAdminTelegramIds(value)[0] === id;
}

export function isAdminTelegramId(telegramId, value = process.env.ADMIN_TELEGRAM_IDS) {
  const id = String(telegramId ?? '').trim();
  return /^\d{1,20}$/.test(id) && parseAdminTelegramIds(value).includes(id);
}

export function sanitizeMetkiAdminSettings(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ...DEFAULT_SETTINGS };
  return {
    maintenanceMode: input.maintenanceMode === true,
    publishingEnabled: input.publishingEnabled !== false,
    chatEnabled: input.chatEnabled !== false,
    feedbackEnabled: input.feedbackEnabled !== false,
    announcement: typeof input.announcement === 'string' ? input.announcement.trim().slice(0, 300) : '',
  };
}

export async function getMetkiSystemSettings(supabaseRequest) {
  const rows = await supabaseRequest('metki_app_settings?select=settings&id=eq.1&limit=1');
  return sanitizeMetkiAdminSettings(rows?.[0]?.settings || DEFAULT_SETTINGS);
}

export async function getMetkiUserRestriction(telegramId, supabaseRequest) {
  const rows = await supabaseRequest(
    'metki_profiles?select=is_blocked,suspended_until,moderation_note,is_admin,access_expires_at&telegram_id=eq.' + encodeURIComponent(telegramId) + '&limit=1'
  );
  const profile = rows?.[0];
  if (!profile || profile.is_admin || isAdminTelegramId(telegramId)) return null;
  if (profile.is_blocked) {
    return { code: 'account_blocked', message: profile.moderation_note || 'Возможности аккаунта временно ограничены администрацией.' };
  }
  if (profile.suspended_until && new Date(profile.suspended_until).getTime() > Date.now()) {
    const until = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(profile.suspended_until));
    return { code: 'account_suspended', message: 'Действие аккаунта ограничено до ' + until + '. ' + (profile.moderation_note || '') };
  }
  if (profile.access_expires_at && new Date(profile.access_expires_at).getTime() <= Date.now()) {
    return { code: 'access_expired', message: 'Срок доступа к приложению истёк. Обратитесь к администрации для продления доступа.' };
  }
  return null;
}

const safeSearch = (value) => typeof value === 'string'
  ? value.replace(/[^\p{L}\p{N}_\- ]/gu, '').trim().replace(/\s+/g, '*').slice(0, 60)
  : '';
const validTelegramId = (value) => /^\d{1,20}$/.test(String(value ?? ''));
const validUuid = (value) => typeof value === 'string'
  && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const clampInt = (value, fallback, min, max) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
};
const inFilter = (values) => 'in.(' + values.map((value) => String(value)).join(',') + ')';
const nowIso = () => new Date().toISOString();
const actorName = (admin) => [admin.first_name, admin.last_name].filter(Boolean).join(' ').slice(0, 80) || 'Администратор';

async function audit(supabaseRequest, admin, action, entityType, entityId, details = {}) {
  await supabaseRequest('metki_admin_audit', {
    method: 'POST',
    headers: { prefer: 'return=minimal' },
    body: JSON.stringify({
      actor_telegram_id: admin.id,
      action,
      entity_type: entityType,
      entity_id: entityId == null ? null : String(entityId),
      details: details && typeof details === 'object' ? details : {},
    }),
  });
}

async function loadProfiles(ids, supabaseRequest) {
  const unique = [...new Set(ids.map(String).filter(validTelegramId))];
  if (!unique.length) return new Map();
  const rows = await supabaseRequest('metki_profiles?select=' + PROFILE_COLUMNS + '&telegram_id=' + inFilter(unique));
  return new Map((rows || []).map((row) => [String(row.telegram_id), row]));
}

function queryParams(input) {
  return {
    limit: clampInt(input.get('limit'), 40, 1, 100),
    offset: clampInt(input.get('offset'), 0, 0, 1000000),
  };
}

async function listFeedback(url, supabaseRequest) {
  const paging = queryParams(url.searchParams);
  const params = new URLSearchParams({ select: '*', order: 'created_at.desc', limit: String(paging.limit), offset: String(paging.offset) });
  const status = url.searchParams.get('status');
  const kind = url.searchParams.get('kind');
  const search = safeSearch(url.searchParams.get('q'));
  if (['new', 'reviewing', 'resolved', 'rejected'].includes(status)) params.set('status', 'eq.' + status);
  if (['bug', 'suggestion'].includes(kind)) params.set('kind', 'eq.' + kind);
  if (search) params.set('or', '(message.ilike.*' + search + '*)');
  const rows = await supabaseRequest('metki_feedback?' + params.toString());
  const profiles = await loadProfiles((rows || []).map((row) => row.author_telegram_id), supabaseRequest);
  return (rows || []).map((row) => ({ ...row, author: profiles.get(String(row.author_telegram_id)) || null }));
}

async function listReports(url, supabaseRequest) {
  const paging = queryParams(url.searchParams);
  const params = new URLSearchParams({ select: '*', order: 'created_at.desc', limit: String(paging.limit), offset: String(paging.offset) });
  const status = url.searchParams.get('status');
  if (['new', 'reviewing', 'resolved', 'dismissed'].includes(status)) params.set('status', 'eq.' + status);
  const reports = await supabaseRequest('metki_event_reports?' + params.toString());
  const eventIds = [...new Set((reports || []).map((row) => row.event_id).filter(validUuid))];
  const reporterIds = (reports || []).map((row) => String(row.reporter_telegram_id));
  const events = eventIds.length
    ? await supabaseRequest('metki_events?select=' + EVENT_COLUMNS + '&id=' + inFilter(eventIds))
    : [];
  const eventMap = new Map((events || []).map((row) => [row.id, row]));
  const authorIds = (events || []).map((row) => row.author_telegram_id);
  const profiles = await loadProfiles([...reporterIds, ...authorIds], supabaseRequest);
  return (reports || []).map((row) => ({
    ...row,
    event: eventMap.get(row.event_id) || null,
    reporter: profiles.get(String(row.reporter_telegram_id)) || null,
    author: profiles.get(String(eventMap.get(row.event_id)?.author_telegram_id)) || null,
  }));
}

async function listEvents(url, supabaseRequest) {
  const paging = queryParams(url.searchParams);
  const params = new URLSearchParams({ select: EVENT_COLUMNS, order: 'created_at.desc', limit: String(paging.limit), offset: String(paging.offset) });
  const status = url.searchParams.get('status');
  const search = safeSearch(url.searchParams.get('q'));
  if (status === 'expired') params.set('expires_at', 'lte.' + new Date().toISOString());
  else if (status === 'active') {
    params.set('status', 'eq.active');
    params.set('expires_at', 'gt.' + new Date().toISOString());
  } else if (status === 'hidden') params.set('status', 'eq.hidden');
  if (search) {
    if (validUuid(search)) params.set('id', 'eq.' + search);
    else params.set('or', '(description.ilike.*' + search + '*)');
  }
  const rows = await supabaseRequest('metki_events?' + params.toString());
  const profiles = await loadProfiles((rows || []).map((row) => row.author_telegram_id), supabaseRequest);
  return (rows || []).map((row) => ({ ...row, author: profiles.get(String(row.author_telegram_id)) || null }));
}

async function listUsers(url, supabaseRequest) {
  const paging = queryParams(url.searchParams);
  const params = new URLSearchParams({ select: PROFILE_COLUMNS, order: 'created_at.desc', limit: String(paging.limit), offset: String(paging.offset) });
  const search = safeSearch(url.searchParams.get('q'));
  if (search) {
    if (validTelegramId(search)) params.set('telegram_id', 'eq.' + search);
    else params.set('or', '(username.ilike.*' + search + '*,first_name.ilike.*' + search + '*,last_name.ilike.*' + search + '*,display_name.ilike.*' + search + '*)');
  }
  const users = await supabaseRequest('metki_profiles?' + params.toString());
  const ids = (users || []).map((row) => String(row.telegram_id));
  if (!ids.length) return [];
  const [events, messages, feedback] = await Promise.all([
    supabaseRequest('metki_events?select=author_telegram_id&author_telegram_id=' + inFilter(ids)),
    supabaseRequest('metki_chat_messages?select=author_telegram_id&author_telegram_id=' + inFilter(ids) + '&deleted_at=is.null'),
    supabaseRequest('metki_feedback?select=author_telegram_id&author_telegram_id=' + inFilter(ids)),
  ]);
  const countBy = (rows) => {
    const counts = new Map();
    for (const row of rows || []) {
      const id = String(row.author_telegram_id);
      counts.set(id, (counts.get(id) || 0) + 1);
    }
    return counts;
  };
  const eventCounts = countBy(events);
  const messageCounts = countBy(messages);
  const feedbackCounts = countBy(feedback);
  return (users || []).map((user) => ({
    ...user,
    is_owner: isOwnerTelegramId(user.telegram_id),
    is_admin: user.is_admin === true || isAdminTelegramId(user.telegram_id),
    marker_count: eventCounts.get(String(user.telegram_id)) || 0,
    message_count: messageCounts.get(String(user.telegram_id)) || 0,
    feedback_count: feedbackCounts.get(String(user.telegram_id)) || 0,
  }));
}

async function userDetail(telegramId, supabaseRequest) {
  const profiles = await loadProfiles([telegramId], supabaseRequest);
  const profile = profiles.get(String(telegramId));
  if (!profile) return null;
  const [events, messages, feedback, moderation] = await Promise.all([
    supabaseRequest('metki_events?select=' + EVENT_COLUMNS + '&author_telegram_id=eq.' + encodeURIComponent(telegramId) + '&order=created_at.desc&limit=30'),
    supabaseRequest('metki_chat_messages?select=id,message,created_at,deleted_at&author_telegram_id=eq.' + encodeURIComponent(telegramId) + '&order=created_at.desc&limit=30'),
    supabaseRequest('metki_feedback?select=id,kind,status,message,created_at&author_telegram_id=eq.' + encodeURIComponent(telegramId) + '&order=created_at.desc&limit=20'),
    supabaseRequest('metki_user_moderation?select=id,action,reason,expires_at,created_at,actor_telegram_id&telegram_id=eq.' + encodeURIComponent(telegramId) + '&order=created_at.desc&limit=30'),
  ]);
  profile.is_owner = isOwnerTelegramId(telegramId);
  profile.is_env_admin = isAdminTelegramId(telegramId);
  profile.is_admin = profile.is_admin === true || profile.is_env_admin;
  return { profile, events: events || [], messages: messages || [], feedback: feedback || [], moderation: moderation || [] };
}

async function listAudit(url, supabaseRequest) {
  const paging = queryParams(url.searchParams);
  const rows = await supabaseRequest(
    'metki_admin_audit?select=id,actor_telegram_id,action,entity_type,entity_id,details,created_at&order=created_at.desc&limit=' + paging.limit + '&offset=' + paging.offset
  );
  const profiles = await loadProfiles((rows || []).map((row) => row.actor_telegram_id), supabaseRequest);
  return (rows || []).map((row) => ({ ...row, actor: profiles.get(String(row.actor_telegram_id)) || null }));
}

export async function handleAdminRequest(req, res, dependencies) {
  const { url, authenticate, readJson, send, supabaseRequest, fail } = dependencies;
  if (!url.pathname.startsWith('/api/admin/')) return false;
  if (req.method !== 'POST') {
    send(res, 405, { error: 'Method not allowed' });
    return true;
  }
  try {
    const body = await readJson(req, 32000);
    const admin = authenticate(body.initData);
    if (!admin) {
      send(res, 403, { error: 'Доступ к административной панели запрещён.' });
      return true;
    }
    const adminProfileRows = isAdminTelegramId(admin.id)
      ? []
      : await supabaseRequest('metki_profiles?select=is_admin&telegram_id=eq.' + encodeURIComponent(admin.id) + '&limit=1');
    const isOwner = isOwnerTelegramId(admin.id);
    const isAdmin = isOwner || isAdminTelegramId(admin.id) || adminProfileRows?.[0]?.is_admin === true;
    if (!isAdmin) {
      send(res, 403, { error: 'Доступ к административной панели запрещён.' });
      return true;
    }
    if (!limitedAdminRequest(String(admin.id), pathKey(url.pathname))) {
      send(res, 429, { error: 'Слишком много запросов. Повторите немного позже.' });
      return true;
    }

    const path = url.pathname;
    if (path === '/api/admin/session') {
      const settings = await getMetkiSystemSettings(supabaseRequest);
      send(res, 200, {
        admin: { id: String(admin.id), name: actorName(admin), username: admin.username || '', isOwner },
        settings,
        sections: ['overview', 'feedback', 'reports', 'events', 'users', 'chat', 'system', 'audit'],
      });
      return true;
    }

    if (path === '/api/admin/overview') {
      const overview = await supabaseRequest('rpc/metki_admin_overview', { method: 'POST', body: '{}' });
      send(res, 200, { overview: overview || {} });
      return true;
    }

    if (path === '/api/admin/feedback/list') {
      send(res, 200, { feedback: await listFeedback(url, supabaseRequest) });
      return true;
    }

    if (path === '/api/admin/feedback/update') {
      if (!validUuid(body.id) || !['new', 'reviewing', 'resolved', 'rejected'].includes(body.status)) {
        send(res, 400, { error: 'Некорректный статус или ID обращения.' }); return true;
      }
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) : '';
      const rows = await supabaseRequest('metki_feedback?id=eq.' + encodeURIComponent(body.id), {
        method: 'PATCH', headers: { prefer: 'return=representation' },
        body: JSON.stringify({ status: body.status, admin_note: note || null, reviewed_by: admin.id, reviewed_at: nowIso() }),
      });
      if (!rows?.length) { send(res, 404, { error: 'Обращение не найдено.' }); return true; }
      await audit(supabaseRequest, admin, 'feedback.status_changed', 'feedback', body.id, { status: body.status, note });
      send(res, 200, { feedback: rows[0] }); return true;
    }

    if (path === '/api/admin/reports/list') {
      send(res, 200, { reports: await listReports(url, supabaseRequest) }); return true;
    }

    if (path === '/api/admin/reports/update') {
      if (!validUuid(body.eventId) || !validTelegramId(body.reporterTelegramId)) {
        send(res, 400, { error: 'Некорректная жалоба.' }); return true;
      }
      const action = body.action;
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) : '';
      if (!['keep', 'hide', 'dismiss'].includes(action)) {
        send(res, 400, { error: 'Недопустимое действие с жалобой.' }); return true;
      }
      const openReports = await supabaseRequest(
        'metki_event_reports?select=event_id,reporter_telegram_id,reason&event_id=eq.' + encodeURIComponent(body.eventId)
          + '&reporter_telegram_id=eq.' + encodeURIComponent(body.reporterTelegramId)
          + '&status=in.(new,reviewing)&limit=1'
      );
      if (!openReports?.length) { send(res, 409, { error: 'Эта жалоба уже рассмотрена или закрыта.' }); return true; }
      const markerRows = await supabaseRequest('metki_events?select=id,expires_at,status&id=eq.' + encodeURIComponent(body.eventId) + '&limit=1');
      if (!markerRows?.length) { send(res, 404, { error: 'Метка уже удалена или не найдена.' }); return true; }
      if (action === 'hide' || action === 'keep') {
        if (action === 'keep' && new Date(markerRows[0].expires_at).getTime() <= Date.now()) {
          send(res, 409, { error: 'Срок действия метки истёк. Восстановить её нельзя.' }); return true;
        }
        await supabaseRequest('metki_events?id=eq.' + encodeURIComponent(body.eventId), {
          method: 'PATCH', headers: { prefer: 'return=minimal' },
          body: JSON.stringify({ status: action === 'hide' ? 'hidden' : 'active' }),
        });
        await supabaseRequest('metki_event_reports?event_id=eq.' + encodeURIComponent(body.eventId) + '&status=in.(new,reviewing)', {
          method: 'PATCH', headers: { prefer: 'return=minimal' },
          body: JSON.stringify({
            status: action === 'hide' ? 'resolved' : 'resolved',
            admin_note: note || (action === 'hide' ? 'Метка скрыта после рассмотрения жалоб.' : 'Метка оставлена на карте.'),
            reviewed_by: admin.id, reviewed_at: nowIso(),
          }),
        });
      } else {
        const rows = await supabaseRequest(
          'metki_event_reports?event_id=eq.' + encodeURIComponent(body.eventId) + '&reporter_telegram_id=eq.' + encodeURIComponent(body.reporterTelegramId) + '&status=in.(new,reviewing)',
          { method: 'PATCH', headers: { prefer: 'return=representation' },
            body: JSON.stringify({ status: 'dismissed', admin_note: note || null, reviewed_by: admin.id, reviewed_at: nowIso() }) },
        );
        if (!rows?.length) { send(res, 404, { error: 'Жалоба уже закрыта или не найдена.' }); return true; }
      }
      await audit(supabaseRequest, admin, 'report.' + action, 'event', body.eventId, {
        reporterTelegramId: String(body.reporterTelegramId), reportReason: openReports[0].reason || null, note,
      });
      send(res, 200, { updated: true, action }); return true;
    }

    if (path === '/api/admin/events/list') {
      send(res, 200, { events: await listEvents(url, supabaseRequest) }); return true;
    }

    if (path === '/api/admin/events/update') {
      if (!validUuid(body.eventId) || !['active', 'hidden'].includes(body.status)) {
        send(res, 400, { error: 'Некорректная команда модерации метки.' }); return true;
      }
      const existing = await supabaseRequest('metki_events?select=id,expires_at&id=eq.' + encodeURIComponent(body.eventId) + '&limit=1');
      if (!existing?.length) { send(res, 404, { error: 'Метка не найдена.' }); return true; }
      if (body.status === 'active' && new Date(existing[0].expires_at).getTime() <= Date.now()) {
        send(res, 409, { error: 'Срок действия метки истёк. Восстановить её нельзя.' }); return true;
      }
      const rows = await supabaseRequest('metki_events?id=eq.' + encodeURIComponent(body.eventId), {
        method: 'PATCH', headers: { prefer: 'return=representation' }, body: JSON.stringify({ status: body.status }),
      });
      if (!rows?.length) { send(res, 404, { error: 'Метка не найдена.' }); return true; }
      await audit(supabaseRequest, admin, body.status === 'hidden' ? 'event.hidden' : 'event.restored', 'event', body.eventId, {});
      send(res, 200, { event: rows[0] }); return true;
    }

    if (path === '/api/admin/users/list') {
      send(res, 200, { users: await listUsers(url, supabaseRequest) }); return true;
    }

    if (path === '/api/admin/users/detail') {
      if (!validTelegramId(body.telegramId)) { send(res, 400, { error: 'Некорректный Telegram ID.' }); return true; }
      const detail = await userDetail(body.telegramId, supabaseRequest);
      if (!detail) { send(res, 404, { error: 'Пользователь не найден.' }); return true; }
      send(res, 200, detail); return true;
    }

    if (path === '/api/admin/users/access') {
      if (!validTelegramId(body.telegramId)) { send(res, 400, { error: 'Некорректный Telegram ID.' }); return true; }
      const existing = await loadProfiles([body.telegramId], supabaseRequest);
      const target = existing.get(String(body.telegramId));
      if (!target) { send(res, 404, { error: 'Пользователь не найден.' }); return true; }
      if (isOwnerTelegramId(body.telegramId) || target.is_admin || isAdminTelegramId(body.telegramId)) { send(res, 409, { error: 'Срок доступа владельца и администраторов не изменяется. Сначала снимите административную роль.' }); return true; }
      let accessExpiresAt = null;
      if (body.accessExpiresAt !== null && body.accessExpiresAt !== '') {
        const parsed = new Date(body.accessExpiresAt);
        if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
          send(res, 400, { error: 'Укажите корректную дату окончания доступа в будущем или выберите «Навсегда».' }); return true;
        }
        accessExpiresAt = parsed.toISOString();
      }
      const rows = await supabaseRequest('metki_profiles?telegram_id=eq.' + encodeURIComponent(body.telegramId), {
        method: 'PATCH', headers: { prefer: 'return=representation' },
        body: JSON.stringify({ access_expires_at: accessExpiresAt, updated_at: nowIso() }),
      });
      await audit(supabaseRequest, admin, 'user.access_updated', 'user', body.telegramId, { accessExpiresAt });
      send(res, 200, { updated: true, accessExpiresAt: rows?.[0]?.access_expires_at ?? null }); return true;
    }

    if (path === '/api/admin/users/role') {
      if (!isOwner) { send(res, 403, { error: 'Назначать администраторов может только владелец проекта.' }); return true; }
      if (!validTelegramId(body.telegramId) || !['grant', 'revoke'].includes(body.action)) {
        send(res, 400, { error: 'Некорректная команда назначения роли.' }); return true;
      }
      if (isOwnerTelegramId(body.telegramId) || isAdminTelegramId(body.telegramId)) { send(res, 409, { error: 'Владелец и ID из Render ADMIN_TELEGRAM_IDS не изменяются через эту операцию.' }); return true; }
      const existing = await loadProfiles([body.telegramId], supabaseRequest);
      if (!existing.has(String(body.telegramId))) { send(res, 404, { error: 'Пользователь не найден.' }); return true; }
      const makeAdmin = body.action === 'grant';
      await supabaseRequest('metki_profiles?telegram_id=eq.' + encodeURIComponent(body.telegramId), {
        method: 'PATCH', headers: { prefer: 'return=minimal' },
        body: JSON.stringify({ is_admin: makeAdmin, updated_at: nowIso() }),
      });
      await audit(supabaseRequest, admin, makeAdmin ? 'user.admin_granted' : 'user.admin_revoked', 'user', body.telegramId, {});
      send(res, 200, { updated: true, isAdmin: makeAdmin }); return true;
    }

    if (path === '/api/admin/users/moderate') {
      if (!validTelegramId(body.telegramId)) { send(res, 400, { error: 'Некорректный Telegram ID.' }); return true; }
      const action = body.action;
      if (!['warn', 'suspend', 'ban', 'restore'].includes(action)) {
        send(res, 400, { error: 'Недопустимое действие модерации.' }); return true;
      }
      const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : '';
      if (action !== 'restore' && reason.length < 3) {
        send(res, 400, { error: 'Укажите причину длиной не менее 3 символов.' }); return true;
      }
      const existing = await loadProfiles([body.telegramId], supabaseRequest);
      const targetProfile = existing.get(String(body.telegramId));
      if (!targetProfile) { send(res, 404, { error: 'Пользователь не найден.' }); return true; }
      if (String(body.telegramId) === String(admin.id) || isOwnerTelegramId(body.telegramId) || isAdminTelegramId(body.telegramId) || targetProfile.is_admin) {
        send(res, 409, { error: 'Нельзя применять пользовательскую модерацию к владельцу или администратору.' }); return true;
      }
      const hours = clampInt(body.hours, 24, 1, 720);
      const expiresAt = action === 'suspend' ? new Date(Date.now() + hours * 3600000).toISOString() : null;
      if (action !== 'warn') {
        await supabaseRequest('metki_profiles?telegram_id=eq.' + encodeURIComponent(body.telegramId), {
          method: 'PATCH', headers: { prefer: 'return=minimal' },
          body: JSON.stringify({
            is_blocked: action === 'ban',
            suspended_until: action === 'suspend' ? expiresAt : null,
            moderation_note: action === 'restore' ? null : reason,
            updated_at: nowIso(),
          }),
        });
      }
      await supabaseRequest('metki_user_moderation', {
        method: 'POST', headers: { prefer: 'return=minimal' },
        body: JSON.stringify({
          telegram_id: body.telegramId, actor_telegram_id: admin.id, action,
          reason: reason || 'Ограничение снято администратором.', expires_at: expiresAt,
        }),
      });
      await audit(supabaseRequest, admin, 'user.' + action, 'user', body.telegramId, { reason, hours: action === 'suspend' ? hours : null });
      send(res, 200, { updated: true, action, expiresAt }); return true;
    }

    if (path === '/api/admin/chat/list') {
      const paging = queryParams(url.searchParams);
      const rows = await supabaseRequest(
        'metki_chat_messages?select=id,author_telegram_id,author_name,author_username,author_photo_url,message,created_at,deleted_at&order=created_at.desc&limit=' + paging.limit + '&offset=' + paging.offset
      );
      send(res, 200, { messages: rows || [] }); return true;
    }

    if (path === '/api/admin/chat/delete') {
      if (!validUuid(body.messageId)) { send(res, 400, { error: 'Некорректный ID сообщения.' }); return true; }
      const rows = await supabaseRequest('metki_chat_messages?id=eq.' + encodeURIComponent(body.messageId) + '&deleted_at=is.null', {
        method: 'PATCH', headers: { prefer: 'return=representation' }, body: JSON.stringify({ deleted_at: nowIso() }),
      });
      if (!rows?.length) { send(res, 404, { error: 'Сообщение уже удалено или не найдено.' }); return true; }
      await audit(supabaseRequest, admin, 'chat_message.deleted', 'chat_message', body.messageId, { authorTelegramId: String(rows[0].author_telegram_id) });
      send(res, 200, { deleted: true }); return true;
    }

    if (path === '/api/admin/system/settings') {
      send(res, 200, { settings: await getMetkiSystemSettings(supabaseRequest) }); return true;
    }

    if (path === '/api/admin/system/update') {
      const settings = sanitizeMetkiAdminSettings(body.settings);
      await supabaseRequest('metki_app_settings?on_conflict=id', {
        method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=representation' },
        body: JSON.stringify({ id: 1, settings, updated_at: nowIso(), updated_by: admin.id }),
      });
      await audit(supabaseRequest, admin, 'system.settings_updated', 'system', '1', {
        maintenanceMode: settings.maintenanceMode, publishingEnabled: settings.publishingEnabled,
        chatEnabled: settings.chatEnabled, feedbackEnabled: settings.feedbackEnabled,
      });
      send(res, 200, { settings }); return true;
    }

    if (path === '/api/admin/audit/list') {
      send(res, 200, { entries: await listAudit(url, supabaseRequest) }); return true;
    }

    send(res, 404, { error: 'Административный маршрут не найден.' });
    return true;
  } catch (error) {
    fail(res, error, 'Не удалось выполнить административную операцию.');
    return true;
  }
}

const adminLimits = new Map();
function pathKey(path) {
  if (path.endsWith('/list') || path.endsWith('/detail') || path.endsWith('/overview') || path.endsWith('/session')) return 'read';
  return 'write';
}
function limitedAdminRequest(id, action) {
  if (action === 'read') return true;
  const key = id + ':' + action;
  const interval = 350;
  const now = Date.now();
  const previous = adminLimits.get(key) || 0;
  if (now - previous < interval) return false;
  adminLimits.set(key, now);
  if (adminLimits.size > 2000) {
    for (const [entry, time] of adminLimits) if (now - time > 60000) adminLimits.delete(entry);
  }
  return true;
}
