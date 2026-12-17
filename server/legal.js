import { createHash } from 'node:crypto';

const DOCUMENT_TYPES = new Set([
  'terms_of_use',
  'personal_data_consent',
  'distribution_consent'
]);
const REQUEST_TYPES = new Set([
  'access',
  'rectify',
  'erase',
  'restrict',
  'withdraw_consent'
]);

export async function handleLegalRequest(context) {
  const { req, res, url, authenticate, readJson, supabaseRequest, send, fail } = context;

  if (req.method === 'GET' && url.pathname === '/api/legal/documents') {
    try {
      const rows = await supabaseRequest(
        'metki_legal_documents?select=id,document_type,version,title,content,status,requires_acceptance,published_at,effective_at,updated_at&order=document_type.asc,created_at.desc'
      );
      return send(res, 200, {
        documents: rows || [],
        publicationReady: Boolean(rows?.length && rows.some((item) => item.status === 'published')),
        notice: 'Документы со статусом draft являются проектами и не создают действующих условий или согласий.'
      });
    } catch (error) {
      return fail(res, error, 'Не удалось загрузить юридические документы.');
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/legal/consents') {
    try {
      const user = authenticate(req.headers['x-telegram-init-data']);
      if (!user) return send(res, 401, { error: 'Подтвердите аккаунт через Telegram.' });
      const rows = await supabaseRequest(
        'metki_user_consents?select=id,document_type,document_version,action,source,created_at&telegram_id=eq.'
          + encodeURIComponent(user.id) + '&order=created_at.desc&limit=200'
      );
      return send(res, 200, { consents: rows || [] });
    } catch (error) {
      return fail(res, error, 'Не удалось загрузить историю согласий.');
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/legal/consents') {
    try {
      const body = await readJson(req, 8000);
      const user = authenticate(body.initData);
      if (!user) return send(res, 401, { error: 'Подтвердите аккаунт через Telegram.' });
      const documentType = String(body.documentType || '');
      const version = String(body.version || '');
      const action = String(body.action || '');
      if (!DOCUMENT_TYPES.has(documentType) || !/^[0-9A-Za-z._-]{1,32}$/.test(version)
        || !['accepted', 'revoked'].includes(action)) {
        return send(res, 400, { error: 'Некорректные параметры согласия.' });
      }

      const docs = await supabaseRequest(
        'metki_legal_documents?select=document_type,version,status,effective_at,content&document_type=eq.'
          + encodeURIComponent(documentType) + '&version=eq.' + encodeURIComponent(version) + '&limit=1'
      );
      const doc = docs?.[0];
      if (!doc || doc.status !== 'published' || !doc.effective_at || Date.parse(doc.effective_at) > Date.now()) {
        return send(res, 409, { error: 'Эта редакция документа ещё не опубликована и не может быть принята.' });
      }

      const previous = await supabaseRequest(
          'metki_user_consents?select=id,action&telegram_id=eq.' + encodeURIComponent(user.id)
            + '&document_type=eq.' + encodeURIComponent(documentType)
            + '&document_version=eq.' + encodeURIComponent(version)
            + '&order=created_at.desc&limit=1'
      );
      if (action === 'accepted' && previous?.[0]?.action === 'accepted') {
        return send(res, 200, { saved: true, alreadyRecorded: true });
      }
      if (action === 'revoked' && (!previous?.[0] || previous[0].action !== 'accepted')) {
        return send(res, 409, { error: 'Нет действующего согласия этой редакции для отзыва.' });
      }

      const rows = await supabaseRequest('metki_user_consents', {
        method: 'POST',
        headers: { prefer: 'return=representation' },
        body: JSON.stringify({
          telegram_id: user.id,
          document_type: documentType,
          document_version: version,
          action,
          document_checksum: createHash('sha256').update(String(doc.content || ''), 'utf8').digest('hex'),
          source: 'telegram_mini_app'
        })
      });
      await supabaseRequest('metki_legal_audit_log', {
        method: 'POST',
        headers: { prefer: 'return=minimal' },
        body: JSON.stringify({
          telegram_id: user.id,
          event_type: 'consent_' + action,
          document_type: documentType,
          document_version: version
        })
      });
      return send(res, 201, { saved: true, consent: rows?.[0] || null });
    } catch (error) {
      return fail(res, error, 'Не удалось сохранить действие с согласием.');
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/privacy/requests') {
    try {
      const user = authenticate(req.headers['x-telegram-init-data']);
      if (!user) return send(res, 401, { error: 'Подтвердите аккаунт через Telegram.' });
      const rows = await supabaseRequest(
        'metki_privacy_requests?select=id,request_type,status,created_at,processed_at&telegram_id=eq.'
          + encodeURIComponent(user.id) + '&order=created_at.desc&limit=50'
      );
      return send(res, 200, { requests: rows || [] });
    } catch (error) {
      return fail(res, error, 'Не удалось загрузить запросы.');
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/privacy/requests') {
    try {
      const body = await readJson(req, 10000);
      const user = authenticate(body.initData);
      if (!user) return send(res, 401, { error: 'Подтвердите аккаунт через Telegram.' });
      const requestType = String(body.requestType || '');
      const details = typeof body.details === 'string' ? body.details.trim() : '';
      if (!REQUEST_TYPES.has(requestType) || details.length > 1000) {
        return send(res, 400, { error: 'Проверьте тип и описание запроса.' });
      }
      if (!limitedPrivacyRequest(user.id)) {
        return send(res, 429, { error: 'Запрос уже недавно отправлялся. Попробуйте позже.' });
      }
      const rows = await supabaseRequest('metki_privacy_requests', {
        method: 'POST',
        headers: { prefer: 'return=representation' },
        body: JSON.stringify({
          telegram_id: user.id,
          request_type: requestType,
          details: details || null
        })
      });
      const request = rows?.[0];
      if (request?.id) {
        await supabaseRequest('metki_legal_audit_log', {
          method: 'POST',
          headers: { prefer: 'return=minimal' },
          body: JSON.stringify({
            telegram_id: user.id,
            event_type: 'privacy_request_submitted',
            request_id: request.id,
            details: { request_type: requestType }
          })
        });
      }
      return send(res, 201, { submitted: true, request });
    } catch (error) {
      return fail(res, error, 'Не удалось отправить запрос.');
    }
  }

  return false;
}

const privacyRequestTimes = new Map();
function limitedPrivacyRequest(userId) {
  const now = Date.now();
  const previous = privacyRequestTimes.get(String(userId)) || 0;
  if (now - previous < 60000) return false;
  privacyRequestTimes.set(String(userId), now);
  if (privacyRequestTimes.size > 5000) {
    for (const [id, time] of privacyRequestTimes) if (now - time > 3600000) privacyRequestTimes.delete(id);
  }
  return true;
}
