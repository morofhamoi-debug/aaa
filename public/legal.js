const $legal = (id) => document.getElementById(id);
const tgLegal = window.Telegram?.WebApp;
const legalInitData = () => window.MetkiApp?.getTelegramInitData?.() || tgLegal?.initData || '';
let legalDocuments = [];
let legalConsents = [];
let legalRequests = [];
let legalGateActive = false;

const LEGAL_TITLES = {
  privacy_policy: 'Политика конфиденциальности',
  terms_of_use: 'Пользовательское соглашение',
  personal_data_consent: 'Согласие на обработку персональных данных',
  distribution_consent: 'Согласие на распространение персональных данных',
  geolocation_rules: 'Геолокация и приватность',
  community_rules: 'Правила сообщества',
  technical_data_policy: 'Технические данные и локальное хранилище',
  operator_details: 'Оператор приложения'
};
const REQUEST_TITLES = {
  access: 'Получение информации',
  rectify: 'Исправление данных',
  erase: 'Удаление данных',
  restrict: 'Ограничение обработки',
  withdraw_consent: 'Отзыв согласия'
};

async function legalFetch(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (legalInitData()) headers['x-telegram-init-data'] = legalInitData();
  if (options.body) headers['content-type'] = 'application/json';
  const response = await fetch(path, { ...options, headers, cache: 'no-store' });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Не удалось выполнить запрос.');
  return data;
}
function latestConsent(type, version) {
  return legalConsents.find((item) => item.document_type === type && item.document_version === version) || null;
}
function isAccepted(type, version) {
  return latestConsent(type, version)?.action === 'accepted';
}
function requiredDocumentsMissing() {
  return legalDocuments.filter((doc) =>
    doc.status === 'published' && doc.requires_acceptance && doc.effective_at
      && Date.parse(doc.effective_at) <= Date.now() && !isAccepted(doc.document_type, doc.version)
  );
}
function showLegalDocument(doc) {
  $legal('legalList').hidden = true;
  $legal('legalConsents').hidden = true;
  $legal('legalPrivacyTools').hidden = true;
  $legal('legalDocument').hidden = false;
  $legal('legalDocumentMeta').textContent =
    'Редакция ' + doc.version + ' · ' + (doc.status === 'published' ? 'Опубликован' : 'Проект документа')
    + (doc.effective_at ? ' · действует с ' + new Date(doc.effective_at).toLocaleDateString('ru-RU') : '');
  $legal('legalDocumentTitle').textContent = doc.title || LEGAL_TITLES[doc.document_type] || 'Документ';
  $legal('legalDocumentContent').textContent = doc.content || 'Текст документа пока не добавлен.';
  $legal('legalNotice').hidden = doc.status === 'published';
  if (doc.status !== 'published') {
    $legal('legalNotice').hidden = false;
    $legal('legalNotice').textContent = 'Это проект документа. Он не опубликован, не вступил в силу и не может быть принят как действующее соглашение или согласие.';
    $legal('legalNotice').classList.add('is-warning');
  }
  $legal('legalScreen').scrollTo({ top: 0, behavior: 'auto' });
}
function showLegalList() {
  $legal('legalDocument').hidden = true;
  $legal('legalList').hidden = false;
  $legal('legalConsents').hidden = false;
  $legal('legalPrivacyTools').hidden = false;
  $legal('legalNotice').hidden = false;
  $legal('legalScreen').scrollTo({ top: 0, behavior: 'auto' });
}
function renderLegalDocuments() {
  const list = $legal('legalList');
  list.replaceChildren();
  for (const doc of legalDocuments) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'legal-item';
    const copy = document.createElement('span');
    copy.className = 'legal-item-copy';
    const title = document.createElement('b');
    title.textContent = doc.title || LEGAL_TITLES[doc.document_type] || doc.document_type;
    const subtitle = document.createElement('small');
    subtitle.textContent = 'Редакция ' + doc.version
      + (doc.effective_at ? ' · ' + new Date(doc.effective_at).toLocaleDateString('ru-RU') : '');
    copy.append(title, subtitle);
    const status = document.createElement('span');
    status.className = 'legal-item-status' + (doc.status === 'published' ? '' : ' is-draft');
    status.textContent = doc.status === 'published' ? 'Опубликован' : 'Проект';
    button.append(copy, status);
    button.addEventListener('click', () => showLegalDocument(doc));
    list.append(button);
  }
  if (!legalDocuments.length) {
    const empty = document.createElement('p');
    empty.className = 'legal-notice';
    empty.textContent = 'Документы ещё не добавлены. Владелец должен заполнить реквизиты оператора и опубликовать проверенные редакции.';
    list.append(empty);
  }
  const drafts = legalDocuments.filter((doc) => doc.status !== 'published').length;
  const published = legalDocuments.filter((doc) => doc.status === 'published').length;
  $legal('legalNotice').classList.toggle('is-warning', drafts > 0 || !published);
  $legal('legalNotice').textContent = published
    ? published + ' опубликованных документов. ' + (drafts ? drafts + ' документов находятся в статусе проекта и не действуют.' : '')
    : 'Юридические документы пока находятся в статусе проекта. Они не опубликованы и не могут считаться действующими.';
}
async function submitConsent(doc, action) {
  if (!legalInitData()) throw new Error('Откройте приложение через Telegram.');
  await legalFetch('/api/legal/consents', {
    method: 'POST',
    body: JSON.stringify({
      initData: legalInitData(),
      documentType: doc.document_type,
      version: doc.version,
      action
    })
  });
  await loadLegalData();
}
function renderConsentActions() {
  const published = legalDocuments.filter((doc) =>
    doc.status === 'published' && ['terms_of_use', 'personal_data_consent', 'distribution_consent'].includes(doc.document_type)
      && doc.effective_at && Date.parse(doc.effective_at) <= Date.now()
  );
  const section = $legal('legalConsents');
  const host = $legal('legalConsentItems');
  host.replaceChildren();
  section.hidden = published.length === 0;
  for (const doc of published) {
    const row = document.createElement('div');
    row.className = 'legal-consent-row';
    const copy = document.createElement('div');
    const title = document.createElement('b');
    title.textContent = doc.title || LEGAL_TITLES[doc.document_type];
    const state = document.createElement('small');
    const accepted = isAccepted(doc.document_type, doc.version);
    state.textContent = accepted ? 'Предоставлено · ' + doc.version : 'Не предоставлено · ' + doc.version;
    copy.append(title, state);
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = accepted ? 'Отозвать' : 'Принять отдельно';
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await submitConsent(doc, accepted ? 'revoked' : 'accepted');
        renderLegalDocuments();
      } catch (error) {
        $legal('privacyRequestStatus').textContent = error.message;
      } finally {
        button.disabled = false;
      }
    });
    row.append(copy, button);
    host.append(row);
  }
}
function renderPrivacyRequests() {
  const host = $legal('privacyRequestHistory');
  host.replaceChildren();
  for (const item of legalRequests) {
    const row = document.createElement('div');
    row.className = 'legal-request-item';
    const date = new Date(item.created_at).toLocaleString('ru-RU');
    row.textContent = (REQUEST_TITLES[item.request_type] || item.request_type) + ' · ' + item.status + ' · ' + date;
    host.append(row);
  }
}
async function loadLegalData() {
  const [documents, consentResult, requestResult] = await Promise.all([
    legalFetch('/api/legal/documents'),
    legalInitData() ? legalFetch('/api/legal/consents') : Promise.resolve({ consents: [] }),
    legalInitData() ? legalFetch('/api/privacy/requests') : Promise.resolve({ requests: [] })
  ]);
  legalDocuments = documents.documents || [];
  legalConsents = consentResult.consents || [];
  legalRequests = requestResult.requests || [];
  renderLegalDocuments();
  renderConsentActions();
  renderPrivacyRequests();
  const missing = requiredDocumentsMissing();
  legalGateActive = missing.length > 0;
  $legal('legalBackBtn').hidden = legalGateActive;
  if (legalGateActive) {
    $legal('legalNotice').classList.add('is-warning');
    $legal('legalNotice').textContent = 'Для продолжения необходимо отдельно принять опубликованные документы: '
      + missing.map((doc) => doc.title).join(', ') + '. Откройте каждый документ и подтвердите отдельное действие в разделе «Согласия».';
  }
}
function openLegalCenter(documentType = null) {
  $legal('legalScreen').hidden = false;
  showLegalList();
  loadLegalData().then(() => {
    if (documentType) {
      const doc = legalDocuments.find((item) => item.document_type === documentType);
      if (doc) showLegalDocument(doc);
    }
  }).catch((error) => {
    $legal('legalNotice').textContent = error.message || 'Не удалось загрузить документы.';
    $legal('legalNotice').classList.add('is-warning');
  });
}
function closeLegalCenter() {
  if (legalGateActive) return;
  $legal('legalScreen').hidden = true;
}
$legal('openLegalCenterBtn')?.addEventListener('click', () => openLegalCenter());
$legal('legalBackBtn')?.addEventListener('click', closeLegalCenter);
$legal('legalDocumentBackBtn')?.addEventListener('click', showLegalList);
$legal('submitPrivacyRequestBtn')?.addEventListener('click', async () => {
  const button = $legal('submitPrivacyRequestBtn');
  button.disabled = true;
  $legal('privacyRequestStatus').textContent = 'Отправляем запрос…';
  try {
    await legalFetch('/api/privacy/requests', {
      method: 'POST',
      body: JSON.stringify({
        initData: legalInitData(),
        requestType: $legal('privacyRequestType').value,
        details: $legal('privacyRequestDetails').value.trim()
      })
    });
    $legal('privacyRequestDetails').value = '';
    $legal('privacyRequestStatus').textContent = 'Запрос зарегистрирован. Он не удаляет и не изменяет данные автоматически; исполнение требует отдельной проверки оператором.';
    await loadLegalData();
  } catch (error) {
    $legal('privacyRequestStatus').textContent = error.message || 'Не удалось отправить запрос.';
  } finally {
    button.disabled = false;
  }
});
window.MetkiLegal = { open: openLegalCenter };
window.addEventListener('metki:session-ready', () => {
  loadLegalData().then(() => {
    if (legalGateActive) openLegalCenter();
  }).catch(() => {});
});
