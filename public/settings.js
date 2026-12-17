const tg = window.Telegram?.WebApp;
const SETTINGS_KEY = 'metki-settings-v1';
const DEFAULTS = Object.freeze({
  theme: 'system',
  compact: false,
  mapType: 'auto',
  showDirection: true,
  autoRotate: false,
  showMarkers: true,
  markerSound: false,
  notifyMarkers: false,
  notifyMessages: false,
  notificationDistance: 3
});

const cloneDefaults = () => ({ ...DEFAULTS });
function readLocalSettings() {
  try {
    const value = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    return value && typeof value === 'object' && !Array.isArray(value)
      ? { ...cloneDefaults(), ...value }
      : cloneDefaults();
  } catch { return cloneDefaults(); }
}
let settings = readLocalSettings();
let currentUser = null;
let audioContext = null;
let serverSaveTimer = null;

const $ = (id) => document.getElementById(id);
const initData = () => window.MetkiApp?.getTelegramInitData?.() || tg?.initData || '';

function persistLocal() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); }
  catch { window.MetkiApp?.showStatus?.('Не удалось сохранить настройки на этом устройстве'); }
}

function applySettings() {
  persistLocal();
  document.documentElement.dataset.compact = String(Boolean(settings.compact));
  document.documentElement.dataset.showDirection = String(settings.showDirection !== false);
  window.dispatchEvent(new CustomEvent('metki:settings-change', { detail: { ...settings } }));
  updatePermissionLabel();
}

function saveSettingsToServer() {
  clearTimeout(serverSaveTimer);
  serverSaveTimer = setTimeout(async () => {
    if (!initData()) return;
    try {
      const response = await fetch('/api/profile/settings', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ initData: initData(), action: 'save', settings }),
        cache: 'no-store'
      });
      if (!response.ok) throw new Error('sync');
    } catch {
      window.MetkiApp?.showStatus?.('Настройки сохранены на устройстве; синхронизация временно недоступна');
    }
  }, 450);
}

function updateSetting(key, value) {
  settings = { ...settings, [key]: value };
  applySettings();
  saveSettingsToServer();
}

function hydrateControls() {
  $('settingTheme').value = settings.theme;
  $('settingCompact').checked = Boolean(settings.compact);
  $('settingMapType').value = settings.mapType;
  $('settingShowDirection').checked = settings.showDirection !== false;
  $('settingAutoRotate').checked = Boolean(settings.autoRotate);
  $('settingShowMarkers').checked = settings.showMarkers !== false;
  $('settingMarkerSound').checked = Boolean(settings.markerSound);
  $('settingNotifyMarkers').checked = Boolean(settings.notifyMarkers);
  $('settingNotifyMessages').checked = Boolean(settings.notifyMessages);
  $('settingDistance').value = String(settings.notificationDistance || 3);
  $('settingDisplayName').value = currentUser?.display_name || '';
  $('settingsTelegramId').textContent = currentUser?.id ? String(currentUser.id) : 'Недоступен';
  $('settingsTelegramUsername').textContent = currentUser?.username ? '@' + currentUser.username : 'Без username';
}

function showInfo(title, message) {
  $('settingsDialogTitle').textContent = title;
  $('settingsDialogText').textContent = message;
  $('settingsInfoDialog').showModal();
}

let settingsCloseTimer = null;
let settingsRevealTimer = null;
let settingsCloseHandler = null;
let settingsGroupsRemaining = 0;

function clearSettingsClose() {
  const screen = $('settingsScreen');
  if (settingsCloseTimer) {
    clearTimeout(settingsCloseTimer);
    settingsCloseTimer = null;
  }
  if (settingsCloseHandler) {
    screen.removeEventListener('animationend', settingsCloseHandler);
    settingsCloseHandler = null;
  }
}

function clearSettingsReveal() {
  if (settingsRevealTimer) {
    clearTimeout(settingsRevealTimer);
    settingsRevealTimer = null;
  }
  $('settingsScreen').classList.remove('is-revealing');
  $('openSettingsBtn')?.classList.remove('is-opening');
  settingsGroupsRemaining = 0;
}

function finishSettingsClose(screen) {
  if (!screen.classList.contains('is-closing')) return;
  screen.hidden = true;
  screen.classList.remove('is-opening', 'is-closing', 'is-revealing');
  clearSettingsClose();
  clearSettingsReveal();
}

function handleSettingsAnimationEnd(event) {
  const screen = $('settingsScreen');
  if (event.target === screen) {
    if (event.animationName === 'settingsScreenEnter') {
      screen.classList.remove('is-opening');
    } else if (event.animationName === 'settingsScreenExit') {
      finishSettingsClose(screen);
    }
    return;
  }
  if (event.target.classList?.contains('settings-group')
    && event.animationName === 'settingsGroupReveal'
    && settingsGroupsRemaining > 0) {
    settingsGroupsRemaining -= 1;
    if (settingsGroupsRemaining === 0) {
      screen.classList.remove('is-revealing');
      if (settingsRevealTimer) clearTimeout(settingsRevealTimer);
      settingsRevealTimer = null;
    }
  }
}

function openSettings() {
  const screen = $('settingsScreen');
  const trigger = $('openSettingsBtn');
  clearSettingsClose();
  clearSettingsReveal();

  screen.hidden = false;
  screen.classList.remove('is-opening', 'is-closing', 'is-revealing');
  hydrateControls();
  updatePermissionLabel();
  screen.scrollTo({ top: 0, behavior: 'auto' });

  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  // Commit the visible base state before applying the CSS keyframe animation.
  void screen.offsetWidth;
  screen.addEventListener('animationend', handleSettingsAnimationEnd);
  screen.classList.add('is-opening', 'is-revealing');
  trigger?.classList.add('is-opening');

  settingsGroupsRemaining = screen.querySelectorAll('.settings-group').length;
  if (!settingsGroupsRemaining) screen.classList.remove('is-revealing');
  settingsRevealTimer = window.setTimeout(() => {
    screen.classList.remove('is-revealing');
    trigger?.classList.remove('is-opening');
    settingsRevealTimer = null;
    settingsGroupsRemaining = 0;
  }, 900);
}

function closeSettings() {
  const screen = $('settingsScreen');
  if (screen.hidden || screen.classList.contains('is-closing')) return;

  clearSettingsReveal();
  clearSettingsClose();

  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    screen.hidden = true;
    screen.classList.remove('is-opening', 'is-closing', 'is-revealing');
    return;
  }

  screen.classList.remove('is-opening', 'is-revealing', 'is-closing');
  void screen.offsetWidth;
  screen.addEventListener('animationend', handleSettingsAnimationEnd);
  screen.classList.add('is-closing');

  settingsCloseHandler = handleSettingsAnimationEnd;
  settingsCloseTimer = window.setTimeout(() => finishSettingsClose(screen), 520);
}

window.MetkiMotionDiagnostics = () => {
  const screen = $('settingsScreen');
  const style = screen ? getComputedStyle(screen) : null;
  return {
    reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    settingsScreenFound: Boolean(screen),
    settingsScreenHidden: screen?.hidden ?? null,
    settingsScreenClasses: screen ? [...screen.classList] : [],
    computedDisplay: style?.display ?? null,
    computedAnimationName: style?.animationName ?? null,
    computedOpacity: style?.opacity ?? null,
    computedTransform: style?.transform ?? null,
    settingsGroupCount: screen?.querySelectorAll('.settings-group').length ?? 0
  };
};

$('openSettingsBtn')?.addEventListener('click', openSettings);
$('settingsBackBtn')?.addEventListener('click', closeSettings);
$('closeSettingsDialog')?.addEventListener('click', () => $('settingsInfoDialog').close());

$('settingTheme').addEventListener('change', (event) => updateSetting('theme', event.target.value));
$('settingCompact').addEventListener('change', (event) => updateSetting('compact', event.target.checked));
$('settingMapType').addEventListener('change', (event) => updateSetting('mapType', event.target.value));
$('settingShowDirection').addEventListener('change', (event) => updateSetting('showDirection', event.target.checked));
$('settingAutoRotate').addEventListener('change', (event) => updateSetting('autoRotate', event.target.checked));
$('settingShowMarkers').addEventListener('change', (event) => updateSetting('showMarkers', event.target.checked));
$('settingMarkerSound').addEventListener('change', (event) => {
  updateSetting('markerSound', event.target.checked);
  if (event.target.checked) unlockAudio();
});
$('settingNotifyMarkers').addEventListener('change', (event) => updateSetting('notifyMarkers', event.target.checked));
$('settingNotifyMessages').addEventListener('change', (event) => updateSetting('notifyMessages', event.target.checked));
$('settingDistance').addEventListener('change', (event) => updateSetting('notificationDistance', Number(event.target.value)));

function unlockAudio() {
  try {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return;
    audioContext ||= new AudioCtor();
    if (audioContext.state === 'suspended') audioContext.resume();
  } catch { /* Audio is an optional enhancement. */ }
}
function playNotificationSound() {
  if (!settings.markerSound) return;
  try {
    unlockAudio();
    if (!audioContext || audioContext.state !== 'running') return;
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(740, audioContext.currentTime);
    oscillator.frequency.exponentialRampToValueAtTime(520, audioContext.currentTime + 0.16);
    gain.gain.setValueAtTime(0.0001, audioContext.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.12, audioContext.currentTime + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioContext.currentTime + 0.2);
    oscillator.connect(gain);
    gain.connect(audioContext.destination);
    oscillator.start();
    oscillator.stop(audioContext.currentTime + 0.21);
  } catch { /* Sound must never interrupt map or chat updates. */ }
}

function distanceKm(a, b) {
  const rad = (v) => v * Math.PI / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}
let foregroundToastTimer = null;
function showForegroundNotice(title, body) {
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      const notification = new Notification(title, { body, tag: 'metki-' + title });
      notification.onclick = () => { window.focus(); notification.close(); };
      return;
    } catch { /* Some Telegram WebViews block the Notification constructor. */ }
  }
  let toast = document.getElementById('metkiForegroundToast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'metkiForegroundToast';
    toast.className = 'metki-foreground-toast';
    toast.setAttribute('role', 'status');
    document.querySelector('.app-shell')?.append(toast);
  }
  toast.replaceChildren();
  const heading = document.createElement('b');
  heading.textContent = title;
  const message = document.createElement('span');
  message.textContent = body;
  toast.append(heading, message);
  toast.classList.add('visible');
  clearTimeout(foregroundToastTimer);
  foregroundToastTimer = setTimeout(() => toast.classList.remove('visible'), 4200);
}
function notifyNearbyMarkers(events) {
  if (!Array.isArray(events) || !events.length) return;
  const location = window.MetkiApp?.getCurrentLocation?.();
  if (!location) return;
  const radius = Number(settings.notificationDistance) || 3;
  const nearby = events
    .map((event) => ({ event, distance: distanceKm(location, { latitude: Number(event.latitude), longitude: Number(event.longitude) }) }))
    .filter((item) => Number.isFinite(item.distance) && item.distance <= radius);
  if (!nearby.length) return;
  const closest = nearby.sort((a, b) => a.distance - b.distance)[0];
  const distanceText = closest.distance < 1
    ? Math.round(closest.distance * 1000) + ' м'
    : closest.distance.toFixed(1).replace('.', ',') + ' км';
  if (settings.notifyMarkers) {
    showForegroundNotice('Новая метка поблизости', (closest.event.description || 'Новое дорожное событие') + ' · ' + distanceText);
  }
  playNotificationSound();
}
window.addEventListener('metki:new-markers', (event) => notifyNearbyMarkers(event.detail?.events || []));
window.addEventListener('metki:new-messages', (event) => {
  if (!settings.notifyMessages) return;
  const messages = event.detail?.messages || [];
  if (!messages.length) return;
  const last = messages[messages.length - 1];
  showForegroundNotice('Новое сообщение', (last.author_name || 'Участник') + ': ' + (last.message || '').slice(0, 100));
});

function updatePermissionLabel() {
  const label = $('notificationPermissionText');
  if (!label) return;
  if (typeof Notification === 'undefined') {
    label.textContent = 'Системные уведомления недоступны в этом WebView';
  } else {
    label.textContent = Notification.permission === 'granted'
      ? 'Разрешение предоставлено'
      : Notification.permission === 'denied'
        ? 'Запрещено в настройках устройства'
        : 'Нажмите, чтобы запросить разрешение';
  }
}
$('enableNotificationsBtn').addEventListener('click', async () => {
  if (typeof Notification === 'undefined') {
    showInfo('Уведомления устройства', 'Текущая версия Telegram WebView не предоставляет системные уведомления. Уведомления внутри открытого приложения и звуковой сигнал при новых метках работают отдельно. Фоновые push-уведомления пока не подключены.');
    return;
  }
  try {
    const permission = await Notification.requestPermission();
    updatePermissionLabel();
    showInfo('Уведомления', permission === 'granted'
      ? 'Разрешение получено. Уведомления будут показываться, пока приложение получает новые события.'
      : 'Разрешение не предоставлено. Его можно изменить в настройках устройства.');
  } catch {
    showInfo('Уведомления', 'Не удалось запросить разрешение. Проверьте настройки браузера или Telegram.');
  }
});

$('devicePermissionsBtn').addEventListener('click', () => showInfo(
  'Разрешения устройства',
  'Геопозиция: приложение запрашивает её у устройства и после первого разрешения использует автоматически. Чтобы изменить доступ, откройте системные настройки → Telegram → Геопозиция.\n\nКомпас: доступ к датчикам запрашивается при первом нажатии на кнопку местоположения, если этого требует iOS.\n\nУведомления: разрешение запрашивается кнопкой выше. Фактический набор разрешений зависит от версии iOS и Telegram.'
));
$('sessionsInfoBtn').addEventListener('click', () => showInfo(
  'Сессии Telegram',
  'Метки использует подтверждённый Telegram initData и не создаёт отдельные пароли или собственные долговременные сессии. Список активных устройств и завершение других сессий находятся в Telegram: Настройки → Устройства. Приложение не может читать или отзывать Telegram-сессии.'
));

$('saveDisplayNameBtn').addEventListener('click', async () => {
  const name = $('settingDisplayName').value.trim();
  if (!name || name.length > 40) {
    showInfo('Проверьте имя', 'Имя должно содержать от 1 до 40 символов.');
    return;
  }
  if (!initData()) {
    showInfo('Нужен Telegram', 'Изменение имени доступно после открытия приложения через Telegram.');
    return;
  }
  const button = $('saveDisplayNameBtn');
  button.disabled = true;
  button.textContent = 'Сохраняем…';
  try {
    const response = await fetch('/api/profile/display-name', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ initData: initData(), displayName: name }),
      cache: 'no-store'
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Не удалось сохранить имя.');
    if (currentUser) currentUser.display_name = data.displayName;
    const profileName = document.getElementById('profileName');
    if (profileName) profileName.textContent = data.displayName;
    showInfo('Имя сохранено', 'Новое имя будет использоваться в профиле и при отправке следующих сообщений.');
  } catch (error) {
    showInfo('Не удалось сохранить', error.message || 'Попробуйте ещё раз.');
  } finally {
    button.disabled = false;
    button.textContent = 'Сохранить имя';
  }
});

$('openDeleteAccountBtn').addEventListener('click', () => {
  $('deleteAccountConfirmation').value = '';
  $('deleteAccountDialog').showModal();
});
$('confirmDeleteAccountBtn').addEventListener('click', async () => {
  if ($('deleteAccountConfirmation').value.trim() !== 'DELETE') {
    showInfo('Подтвердите удаление', 'Введите DELETE в поле подтверждения.');
    return;
  }
  if (!initData()) {
    showInfo('Нужен Telegram', 'Откройте приложение через Telegram, чтобы подтвердить аккаунт.');
    return;
  }
  const button = $('confirmDeleteAccountBtn');
  button.disabled = true;
  button.textContent = 'Удаляем…';
  try {
    const response = await fetch('/api/profile/delete', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ initData: initData(), confirmation: 'DELETE' }),
      cache: 'no-store'
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Не удалось удалить аккаунт.');
    $('deleteAccountDialog').close();
    try { localStorage.removeItem(SETTINGS_KEY); } catch {}
    showInfo('Аккаунт удалён', 'Ваш профиль, опубликованные метки и сообщения удалены. Перезапустите приложение, чтобы продолжить как новый пользователь.');
    $('settingsScreen').hidden = true;
  } catch (error) {
    showInfo('Ошибка удаления', error.message || 'Попробуйте ещё раз.');
  } finally {
    button.disabled = false;
    button.textContent = 'Удалить навсегда';
  }
});

$('checkUpdatesBtn').addEventListener('click', async () => {
  const status = $('updateStatus');
  status.textContent = 'Проверяем сервер…';
  try {
    const response = await fetch('/api/health', { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error('Сервер не ответил.');
    $('settingsAppVersion').textContent = data.version || '0.1.0';
    status.textContent = 'Сервер доступен. Автоматический поиск новой версии ещё не подключён.';
  } catch {
    status.textContent = 'Не удалось связаться с сервером.';
  }
});

$('rulesBtn').addEventListener('click', () => showInfo(
  'Правила использования',
  '• Публикуйте только достоверную и актуальную дорожную информацию.\n• Не указывайте персональные данные и точное местоположение конкретных сотрудников.\n• Не размещайте оскорбления, угрозы, рекламу и заведомо ложные сведения.\n• Не используйте приложение во время управления автомобилем.\n• Метки могут быть удалены после жалоб или по истечении срока действия.'
));
$('privacyBtn').addEventListener('click', () => showInfo(
  'Политика конфиденциальности',
  'Для входа используется Telegram initData, подпись которого проверяется сервером. Профиль хранит Telegram ID, имя, username и аватар. Метки и сообщения сохраняются в базе данных.\n\nГеопозиция не сохраняется в профиле и не публикуется. При построении маршрута координаты временно передаются серверу для расчёта маршрута. Настройки синхронизируются между устройствами после входа в Telegram.\n\nДанные профиля, ваши метки и сообщения можно удалить через пункт «Удалить аккаунт Метки».'
));

$('settingsFeedbackForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const message = $('feedbackMessage').value.trim();
  const status = $('feedbackStatus');
  if (message.length < 5) {
    status.textContent = 'Добавьте немного больше деталей (минимум 5 символов).';
    return;
  }
  if (!initData()) {
    status.textContent = 'Отправка доступна после открытия приложения через Telegram.';
    return;
  }
  const button = $('sendFeedbackBtn');
  button.disabled = true;
  button.textContent = 'Отправляем…';
  status.textContent = '';
  try {
    const response = await fetch('/api/feedback', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        initData: initData(),
        kind: $('feedbackKind').value,
        message
      }),
      cache: 'no-store'
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Не удалось отправить сообщение.');
    $('feedbackMessage').value = '';
    status.textContent = 'Сообщение отправлено. Спасибо за обратную связь!';
  } catch (error) {
    status.textContent = error.message || 'Не удалось отправить сообщение.';
  } finally {
    button.disabled = false;
    button.textContent = 'Отправить';
  }
});

window.addEventListener('metki:session-ready', (event) => {
  const data = event.detail || {};
  currentUser = data.user || null;
  if (data.settings && Object.keys(data.settings).length) {
    settings = { ...settings, ...data.settings };
    applySettings();
  } else {
    applySettings();
    saveSettingsToServer();
  }
  if (currentUser) {
    $('settingDisplayName').value = currentUser.display_name || '';
    $('settingsTelegramId').textContent = String(currentUser.id);
    $('settingsTelegramUsername').textContent = currentUser.username ? '@' + currentUser.username : 'Без username';
  }
  if (data.stats) {
    $('settingsMarkerCount').textContent = String(data.stats.markers || 0);
    $('settingsMessageCount').textContent = String(data.stats.messages || 0);
  }
  hydrateControls();
});
window.addEventListener('metki:display-name-updated', (event) => {
  if (currentUser) currentUser.display_name = event.detail?.displayName || '';
});

applySettings();
hydrateControls();
fetch('/api/health', { cache: 'no-store' })
  .then((response) => response.ok ? response.json() : Promise.reject(new Error('offline')))
  .then((data) => {
    $('settingsAppVersion').textContent = data.version || '0.1.0';
    $('updateStatus').textContent = 'Информация о версии загружена';
  })
  .catch(() => {
    $('settingsAppVersion').textContent = '—';
    $('updateStatus').textContent = 'Сервер пока недоступен';
  });
