import { attachAdaptiveMapPerformance } from './map-performance.js';
import { getCompassHeadingFromOrientation } from './compass.js';
import { createEventMarkerFeatureCollection, normalizeEventMarkers, getInitialMapViewport } from './event-markers.js';

const tg = window.Telegram?.WebApp;
tg?.ready();
tg?.expand();

/*
 * Единый тактильный отклик для всех интерактивных элементов.
 * Делегирование на document охватывает также кнопки, которые создаются
 * динамически (метки на карте, результаты поиска, кнопки чата и MapLibre).
 */
const HAPTIC_CONTROL_SELECTOR = [
  'button',
  '[role="button"]',
  'a[href]',
  'input[type="button"]',
  'input[type="submit"]',
  'input[type="reset"]',
  'input[type="checkbox"]',
  'select',
  'summary'
].join(', ');

function triggerTapFeedback(control) {
  if (!control || control.matches(':disabled')
    || control.getAttribute('aria-disabled') === 'true'
    || control.closest('[inert]')) return;

  try {
    const haptics = tg?.HapticFeedback;
    if (typeof haptics?.impactOccurred === 'function') {
      haptics.impactOccurred('light');
      return;
    }

    // Fallback для браузеров и устройств с поддержкой Vibration API.
    if (typeof navigator.vibrate === 'function') navigator.vibrate(10);
  } catch {
    // Тактильная обратная связь не должна мешать основному действию кнопки.
  }
}

// pointerdown срабатывает непосредственно при касании, до выполнения действия.
document.addEventListener('pointerdown', (event) => {
  const target = event.target instanceof Element
    ? event.target.closest(HAPTIC_CONTROL_SELECTOR)
    : null;
  if (target) triggerTapFeedback(target);
}, { capture: true, passive: true });

// Поддержка клавиатуры и VoiceOver: у таких click обычно detail === 0.
document.addEventListener('click', (event) => {
  if (event.detail !== 0) return;
  const target = event.target instanceof Element
    ? event.target.closest(HAPTIC_CONTROL_SELECTOR)
    : null;
  if (target) triggerTapFeedback(target);
}, true);

const colorScheme = window.matchMedia('(prefers-color-scheme: dark)');
const SETTINGS_STORAGE_KEY = 'metki-settings-v1';
function readAppSettings() {
  try { return JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY) || '{}') || {}; }
  catch { return {}; }
}
function currentThemeIsDark() {
  const theme = readAppSettings().theme || 'system';
  return theme === 'dark' || (theme === 'system' && colorScheme.matches);
}
const mapStyleForScheme = (dark) => {
  const settings = readAppSettings();
  const type = settings.mapType === 'auto' && settings.mapTypeExplicit !== true
    ? 'navigation'
    : (settings.mapType || 'navigation');
  if (type === 'standard') return 'https://tiles.openfreemap.org/styles/positron';
  if (type === 'navigation') return 'https://tiles.openfreemap.org/styles/liberty';
  if (type === 'dark') return 'https://tiles.openfreemap.org/styles/dark';
  return dark ? 'https://tiles.openfreemap.org/styles/dark' : 'https://tiles.openfreemap.org/styles/bright';
};
let activeMapStyleUrl = mapStyleForScheme(currentThemeIsDark());

function applyAppTheme(dark) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#111820' : '#f5f7fa');
  tg?.setHeaderColor?.(dark ? '#111820' : '#f5f7fa');
  tg?.setBackgroundColor?.(dark ? '#111820' : '#f5f7fa');
}
applyAppTheme(currentThemeIsDark());

const $ = (id) => document.getElementById(id);

const panelMotionTimers = new WeakMap();
function setAnimatedVisibility(id, visible) {
  const element = $(id);
  if (!element) return;
  const previousTimer = panelMotionTimers.get(element);
  if (previousTimer) clearTimeout(previousTimer);
  panelMotionTimers.delete(element);

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (visible) {
    if (!element.hidden && !element.classList.contains('is-closing')) return;
    element.hidden = false;
    element.classList.remove('is-closing');
    if (reduced) {
      element.classList.remove('is-opening');
      return;
    }
    element.classList.remove('is-opening');
    void element.offsetWidth;
    element.classList.add('is-opening');
    const timer = setTimeout(() => {
      element.classList.remove('is-opening');
      panelMotionTimers.delete(element);
    }, 340);
    panelMotionTimers.set(element, timer);
    return;
  }

  if (element.hidden) return;
  if (reduced) {
    element.hidden = true;
    element.classList.remove('is-opening', 'is-closing');
    return;
  }
  element.classList.remove('is-opening');
  element.classList.add('is-closing');
  const timer = setTimeout(() => {
    if (element.classList.contains('is-closing')) {
      element.hidden = true;
      element.classList.remove('is-closing');
    }
    panelMotionTimers.delete(element);
  }, 250);
  panelMotionTimers.set(element, timer);
}

const views = ['mapView', 'chatView', 'profileView'];
const LOCATION_PERMISSION_KEY = 'metki-location-enabled';
const COMPASS_PERMISSION_KEY = 'metki-compass-permission-granted';
const hasRememberedLocationPermission = () => {
  try { return localStorage.getItem(LOCATION_PERMISSION_KEY) === '1'; }
  catch { return false; }
};
const rememberLocationPermission = (enabled) => {
  try {
    if (enabled) localStorage.setItem(LOCATION_PERMISSION_KEY, '1');
    else localStorage.removeItem(LOCATION_PERMISSION_KEY);
  } catch { /* Storage may be unavailable in restricted webviews. */ }
};
const hasRememberedCompassPermission = () => {
  try { return localStorage.getItem(COMPASS_PERMISSION_KEY) === '1'; }
  catch { return false; }
};
const rememberCompassPermission = () => {
  try { localStorage.setItem(COMPASS_PERMISSION_KEY, '1'); }
  catch { /* Sensor access can still work for the current app session. */ }
};
const state = {
  map: null, placing: false, point: null, markers: new Map(), user: null, events: [], eventsLoaded: false,
  locationMarker: null, locationWatchId: null, locationStarted: false, hasInitialFix: false,
  gpsHeading: null, compassListening: false, compassHeading: null, compassHasFirstReading: false,
  telegramCompassFailed: false, compassCheckTimer: null,
  chatMessages: [], chatTimer: null, chatLoading: false, chatSending: false, chatHasLoaded: false, telegramVerified: false,
  selectedEvent: null, eventsTimer: null, route: null, routeEventId: null, routeLoading: false,
  contextPopup: null, longPressTimer: null, longPressStart: null,
  routeSearchTimer: null, routeSearchController: null, routeSearchSequence: 0,
  searchLocationCoords: null, searchLocationAt: 0, searchLocationPromise: null,
  eventMarkerHandlersBound: false, eventLoadSequence: 0, hasFramedInitialMarkers: false, mapUserInteracted: false
};

// Keep the Mini App viewport fixed. Map gestures remain enabled inside #map.
document.addEventListener('gesturestart', (event) => {
  if (!event.target.closest?.('#map')) event.preventDefault();
}, { passive: false });
document.addEventListener('gesturechange', (event) => {
  if (!event.target.closest?.('#map')) event.preventDefault();
}, { passive: false });
document.addEventListener('gestureend', (event) => {
  if (!event.target.closest?.('#map')) event.preventDefault();
}, { passive: false });
document.addEventListener('dblclick', (event) => {
  if (!event.target.closest?.('#map')) event.preventDefault();
}, { passive: false });
document.addEventListener('touchmove', (event) => {
  if (event.target.closest?.('#map')) return;
  if (event.touches?.length > 1) event.preventDefault();
}, { passive: false });

const navigationStack = ['mapView'];
let handlingNavigationBack = false;

function syncTelegramBackButton() {
  const backButton = tg?.BackButton;
  if (!backButton) return;
  if (navigationStack.length > 1) backButton.show();
  else backButton.hide();
}

function switchMainView(viewId) {
  if (!views.includes(viewId)) return;
  document.querySelectorAll('.tab').forEach((item) => item.classList.toggle('active', item.dataset.tab === viewId));
  views.forEach((id) => $(id)?.classList.toggle('active', id === viewId));
  if (viewId !== 'mapView' && state.placing) cancelMarkerPlacement();
  if (viewId === 'mapView') {
    setTimeout(() => {
      state.map?.resize();
      focusMapOnUserIfEnabled();
    }, 80);
    loadEvents();
  }
  if (viewId === 'chatView') {
    updateChatAvailability();
    loadChatMessages();
    if (!state.chatTimer) state.chatTimer = setInterval(() => {
      if ($('chatView').classList.contains('active')) loadChatMessages(true);
    }, 5000);
  }
}

function pushNavigation(route) {
  if (!route || navigationStack[navigationStack.length - 1] === route) return;
  navigationStack.push(route);
  syncTelegramBackButton();
}

function goBackInApp() {
  if (handlingNavigationBack || navigationStack.length <= 1) return false;
  handlingNavigationBack = true;
  try {
    const from = navigationStack[navigationStack.length - 1];
    const to = navigationStack[navigationStack.length - 2];
    const backEvent = new CustomEvent('metki:navigate-back', {
      detail: { from, to },
      cancelable: true
    });
    window.dispatchEvent(backEvent);
    if (backEvent.defaultPrevented) return false;
    navigationStack.pop();
    if (views.includes(to)) switchMainView(to);
    syncTelegramBackButton();
    return true;
  } finally {
    handlingNavigationBack = false;
  }
}

window.MetkiNavigation = {
  push: pushNavigation,
  back: goBackInApp,
  getCurrent() { return navigationStack[navigationStack.length - 1]; },
  canGoBack() { return navigationStack.length > 1; }
};

tg?.BackButton?.onClick?.(goBackInApp);
syncTelegramBackButton();

document.querySelectorAll('.tab').forEach((button) => {
  button.addEventListener('click', () => {
    const viewId = button.dataset.tab;
    if (navigationStack[navigationStack.length - 1] !== viewId) pushNavigation(viewId);
    switchMainView(viewId);
  });
});

// iOS-style interactive edge swipe: only a deliberate rightward gesture
// beginning at the extreme left edge navigates back. It never runs on the root.
let edgeSwipeStart = null;
let edgeSwipeHandled = false;
document.addEventListener('touchstart', (event) => {
  if (event.touches.length !== 1 || !window.MetkiNavigation?.canGoBack()) {
    edgeSwipeStart = null;
    return;
  }
  const touch = event.touches[0];
  const target = event.target instanceof Element ? event.target : null;
  if (touch.clientX > 24 || target?.closest('input, textarea, select, [contenteditable="true"], dialog')) {
    edgeSwipeStart = null;
    return;
  }
  edgeSwipeStart = { x: touch.clientX, y: touch.clientY, id: touch.identifier };
  edgeSwipeHandled = false;
}, { passive: true });

document.addEventListener('touchmove', (event) => {
  if (!edgeSwipeStart || edgeSwipeHandled || event.touches.length !== 1) return;
  const touch = event.touches[0];
  if (touch.identifier !== edgeSwipeStart.id) return;
  const dx = touch.clientX - edgeSwipeStart.x;
  const dy = touch.clientY - edgeSwipeStart.y;
  if (dx > 58 && dx > Math.abs(dy) * 1.25) {
    event.preventDefault();
    edgeSwipeHandled = true;
    goBackInApp();
  } else if (Math.abs(dy) > 24 || dx < -12) {
    edgeSwipeStart = null;
  }
}, { passive: false });

const clearEdgeSwipe = () => { edgeSwipeStart = null; edgeSwipeHandled = false; };
document.addEventListener('touchend', clearEdgeSwipe, { passive: true });
document.addEventListener('touchcancel', clearEdgeSwipe, { passive: true });

const status = $('mapStatus');
const showStatus = (message) => {
  status.textContent = message;
  status.classList.add('visible');
  clearTimeout(showStatus.timer);
  showStatus.timer = setTimeout(() => status.classList.remove('visible'), 3000);
};

function setChatNotice(message = '', tone = 'info') {
  const notice = $('chatNotice');
  if (!notice) return;
  notice.textContent = message;
  notice.dataset.tone = tone;
  notice.hidden = !message;
}

function updateChatAvailability() {
  const hasInitData = Boolean(tg?.initData);
  const input = $('chatInput');
  const send = $('chatSend');
  const enabled = hasInitData && state.telegramVerified;

  input.disabled = !enabled;
  input.placeholder = enabled ? 'Написать сообщение…' : 'Откройте чат через Telegram';
  send.disabled = !enabled || !input.value.trim() || state.chatSending;

  if (!hasInitData) {
    setChatNotice('Чат доступен только внутри Telegram. Откройте «Метки» через кнопку Mini App в боте. Обычная ссылка в Safari не передаёт Telegram initData, поэтому отправка сообщений там заблокирована.', 'warning');
  } else if (!state.telegramVerified && !state.chatAuthError) {
    setChatNotice('Подтверждаем аккаунт Telegram…');
  } else if (enabled) {
    setChatNotice('');
  }
}

function currentTelegramId() {
  return state.user?.id ?? tg?.initDataUnsafe?.user?.id ?? null;
}

function initials(user) {
  return [user?.first_name, user?.last_name].filter(Boolean).map((part) => part.trim()[0]).join('').slice(0, 2).toUpperCase() || 'М';
}

function renderProfile(user) {
  if (!user) return;
  state.user = user;
  $('profileName').textContent = user.display_name || [user.first_name, user.last_name].filter(Boolean).join(' ') || 'Пользователь Telegram';
  $('profileUsername').textContent = user.username ? '@' + user.username : 'Пользователь Telegram';
  const avatar = $('avatar');
  avatar.replaceChildren();
  if (user.photo_url) {
    const image = document.createElement('img');
    image.src = user.photo_url;
    image.alt = 'Аватар пользователя';
    image.referrerPolicy = 'no-referrer';
    image.onerror = () => { avatar.textContent = initials(user); };
    avatar.append(image);
  } else {
    avatar.textContent = initials(user);
  }
  // Showing Telegram's instant user fields is only a preview, not server verification.
  updateMyMarkerCount();
}

function updateMyMarkerCount() {
  if (!state.user) return;
  $('myMarkersCount').textContent = String(state.events.filter((event) => event.is_mine === true).length);
}

function openDetails(event) {
  if (state.placing) cancelMarkerPlacement();
  if (state.route) clearRoute();
  state.selectedEvent = event;
  $('detailDescription').textContent = event.description || 'Описание отсутствует.';
  $('detailTime').textContent = formatTime(event.created_at);
  const ownEvent = event.is_mine === true;
  const canAct = Boolean(tg?.initData);
  const reportButton = $('reportEventBtn');
  const deleteButton = $('deleteEventBtn');
  const routeButton = $('buildRouteBtn');
  routeButton.hidden = !canAct;
  routeButton.disabled = false;
  routeButton.querySelector('span').textContent = 'Построить маршрут';
  reportButton.hidden = !canAct || ownEvent;
  deleteButton.hidden = !canAct || !ownEvent;
  reportButton.disabled = false;
  reportButton.querySelector('span').textContent = 'Пожаловаться';
  deleteButton.disabled = false;
  setAnimatedVisibility('detailSheet', true);
  setAnimatedVisibility('markerSheet', false);
}

function formatTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Недавно';
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(date);
}

const EVENT_MARKER_IMAGE_ID = 'metki-event-marker';
const EVENT_MARKER_SOURCE_ID = 'metki-events';
const EVENT_MARKER_LAYER_ID = 'metki-events-symbols';

function createEventMarkerImage() {
  const canvas = document.createElement('canvas');
  canvas.width = 129;
  canvas.height = 219;
  const context = canvas.getContext('2d');
  if (!context) return null;

  context.scale(3, 3);
  context.shadowColor = 'rgba(23, 43, 70, 0.22)';
  context.shadowBlur = 5;
  context.shadowOffsetY = 2;
  context.beginPath();
  context.moveTo(12, 0.5);
  context.lineTo(31, 0.5);
  context.quadraticCurveTo(42.5, 0.5, 42.5, 12);
  context.lineTo(42.5, 31);
  context.quadraticCurveTo(42.5, 42.5, 31, 42.5);
  context.lineTo(12, 42.5);
  context.quadraticCurveTo(0.5, 42.5, 0.5, 31);
  context.lineTo(0.5, 12);
  context.quadraticCurveTo(0.5, 0.5, 12, 0.5);
  context.closePath();
  context.fillStyle = '#ffffff';
  context.fill();
  context.shadowColor = 'transparent';
  context.shadowBlur = 0;
  context.shadowOffsetY = 0;
  context.strokeStyle = '#e5e9ef';
  context.lineWidth = 0.7;
  context.stroke();

  context.font = '25px system-ui, -apple-system, "Apple Color Emoji", sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText('🚔', 21.5, 21.5);

  context.lineCap = 'round';
  context.strokeStyle = '#ffffff';
  context.lineWidth = 4;
  context.beginPath();
  context.moveTo(21.5, 41);
  context.lineTo(21.5, 67);
  context.stroke();
  context.strokeStyle = '#26364a';
  context.lineWidth = 1.5;
  context.beginPath();
  context.moveTo(21.5, 41);
  context.lineTo(21.5, 67);
  context.stroke();
  context.fillStyle = '#ffffff';
  context.beginPath();
  context.arc(21.5, 67, 3.5, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = '#26364a';
  context.beginPath();
  context.arc(21.5, 67, 1.7, 0, Math.PI * 2);
  context.fill();
  return canvas;
}

function syncEventMarkerSource() {
  const source = state.map?.getSource(EVENT_MARKER_SOURCE_ID);
  if (!source) return false;
  try {
    source.setData(createEventMarkerFeatureCollection([...state.markers.values()]));
    return true;
  } catch (error) {
    console.error('[markers] GeoJSON source update failed:', error);
    showStatus('Не удалось обновить метки на карте');
    return false;
  }
}

function ensureEventMarkerLayers() {
  const map = state.map;
  if (!map || !map.isStyleLoaded()) return false;

  try {
    if (!map.hasImage(EVENT_MARKER_IMAGE_ID)) {
      const image = createEventMarkerImage();
      if (!image) throw new Error('Не удалось создать изображение метки.');
      map.addImage(EVENT_MARKER_IMAGE_ID, image, { pixelRatio: 3 });
    }

    if (!map.getSource(EVENT_MARKER_SOURCE_ID)) {
      map.addSource(EVENT_MARKER_SOURCE_ID, {
        type: 'geojson',
        data: createEventMarkerFeatureCollection([...state.markers.values()])
      });
    }

    if (!map.getLayer(EVENT_MARKER_LAYER_ID)) {
      map.addLayer({
        id: EVENT_MARKER_LAYER_ID,
        type: 'symbol',
        source: EVENT_MARKER_SOURCE_ID,
        layout: {
          'icon-image': EVENT_MARKER_IMAGE_ID,
          'icon-anchor': 'bottom',
          'icon-size': 1,
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'icon-rotation-alignment': 'viewport',
          'icon-pitch-alignment': 'viewport'
        }
      });
    }

    map.setLayoutProperty(
      EVENT_MARKER_LAYER_ID,
      'visibility',
      readAppSettings().showMarkers === false ? 'none' : 'visible'
    );

    // Always resync after the layer exists. This also repairs the case where
    // events finished loading before MapLibre finished rebuilding its style.
    syncEventMarkerSource();

    if (!state.eventMarkerHandlersBound) {
      map.on('click', EVENT_MARKER_LAYER_ID, (event) => {
        const eventId = String(event.features?.[0]?.properties?.eventId || '');
        const selected = state.markers.get(eventId);
        if (selected) openDetails(selected);
      });
      map.on('mouseenter', EVENT_MARKER_LAYER_ID, () => {
        map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', EVENT_MARKER_LAYER_ID, () => {
        map.getCanvas().style.cursor = '';
      });
      state.eventMarkerHandlersBound = true;
    }

    return true;
  } catch (error) {
    console.error('[markers] MapLibre marker layer initialization failed:', error);
    showStatus('Не удалось отобразить метки. Повторяем синхронизацию…');
    return false;
  }
}

function applyInitialMapViewport() {
  const map = state.map;
  if (!map || !map.isStyleLoaded() || !state.eventsLoaded
    || state.hasFramedInitialMarkers || state.mapUserInteracted || state.route) return false;

  const locationPoint = state.locationMarker?.getLngLat?.() || null;
  const viewport = getInitialMapViewport([...state.markers.values()], locationPoint, state.mapUserInteracted);
  if (!viewport) return false;

  state.hasFramedInitialMarkers = true;
  if (viewport.bounds) {
    map.fitBounds(viewport.bounds, {
      padding: { top: 100, right: 64, bottom: 140, left: 64 },
      maxZoom: viewport.maxZoom,
      duration: 700,
      essential: true
    });
  } else {
    map.easeTo({
      center: viewport.center,
      zoom: viewport.zoom,
      duration: 700,
      essential: true
    });
  }
  return true;
}

function addMapMarker(event) {
  const [normalized] = normalizeEventMarkers([event]);
  if (!state.map || !normalized) return;
  state.markers.set(String(normalized.id), normalized);
  syncEventMarkerSource();
}

function removeMapMarker(eventId) {
  state.markers.delete(String(eventId));
  syncEventMarkerSource();
}

async function loadEvents() {
  const requestSequence = ++state.eventLoadSequence;
  try {
    const hasTelegramSession = Boolean(tg?.initData);
    const response = await fetch(hasTelegramSession ? '/api/events/list' : '/api/events', {
      method: hasTelegramSession ? 'POST' : 'GET',
      cache: 'no-store',
      headers: hasTelegramSession
        ? { 'content-type': 'application/json', accept: 'application/json' }
        : { accept: 'application/json' },
      ...(hasTelegramSession ? { body: JSON.stringify({ initData: tg.initData }) } : {})
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(data?.error || `Не удалось загрузить метки (HTTP ${response.status}).`);
    }
    if (!Array.isArray(data?.events)) {
      throw new Error('Сервер вернул некорректный список меток.');
    }

    // Ignore stale responses if a slower earlier request finishes after a newer one.
    if (requestSequence !== state.eventLoadSequence) return;

    const activeEvents = normalizeEventMarkers(data.events);
    const previousIds = new Set(state.events.map((event) => String(event.id)));
    const activeIds = new Set(activeEvents.map((event) => String(event.id)));
    const newEvents = state.eventsLoaded
      ? activeEvents.filter((event) => !previousIds.has(String(event.id)))
      : [];

    state.eventsLoaded = true;
    state.events = activeEvents;
    state.markers.clear();
    for (const event of activeEvents) state.markers.set(String(event.id), event);

    // Recreate a missing style/source if necessary, then push the complete
    // collection even when its count did not change.
    ensureEventMarkerLayers();
    syncEventMarkerSource();
    applyInitialMapViewport();

    if (newEvents.length) {
      window.dispatchEvent(new CustomEvent('metki:new-markers', { detail: { events: newEvents } }));
    }
    if (state.selectedEvent && !activeIds.has(String(state.selectedEvent.id))) {
      state.selectedEvent = null;
      setAnimatedVisibility('detailSheet', false);
    }
    updateMyMarkerCount();
  } catch (error) {
    if (requestSequence === state.eventLoadSequence) {
      console.error('[markers] Events loading failed:', error);
      showStatus(error.message || 'Ошибка загрузки меток');
    }
  }
}

function formatRouteDistance(meters) {
  if (!Number.isFinite(meters) || meters <= 0) return '—';
  if (meters < 1000) return Math.round(meters / 10) * 10 + ' м';
  return new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(meters / 1000) + ' км';
}

function formatRouteDuration(seconds) {
  const minutes = Math.max(1, Math.round(seconds / 60));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours && rest) return hours + ' ч ' + rest + ' мин';
  if (hours) return hours + ' ч';
  return minutes + ' мин';
}

function ensureRouteLayers() {
  if (!state.map || !state.map.isStyleLoaded() || !state.route?.geometry) return;
  const feature = {
    type: 'Feature',
    properties: {},
    geometry: state.route.geometry
  };
  const source = state.map.getSource('active-route');
  if (source) source.setData(feature);
  else state.map.addSource('active-route', { type: 'geojson', data: feature });

  if (!state.map.getLayer('active-route-casing')) {
    state.map.addLayer({
      id: 'active-route-casing',
      type: 'line',
      source: 'active-route',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': 10, 'line-opacity': 0.96 }
    });
  }
  if (!state.map.getLayer('active-route-line')) {
    state.map.addLayer({
      id: 'active-route-line',
      type: 'line',
      source: 'active-route',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#2678f0', 'line-width': 6, 'line-opacity': 0.98 }
    });
  }
  // Keep event pins visually above the route, as the former DOM markers were.
  if (state.map.getLayer(EVENT_MARKER_LAYER_ID)) state.map.moveLayer(EVENT_MARKER_LAYER_ID);
}

function fitActiveRoute() {
  if (!state.map || !state.route?.geometry?.coordinates?.length) return;
  const coordinates = state.route.geometry.coordinates;
  const bounds = new maplibregl.LngLatBounds(coordinates[0], coordinates[0]);
  for (const coordinate of coordinates) bounds.extend(coordinate);
  state.map.fitBounds(bounds, {
    padding: { top: 44, right: 42, bottom: Math.min(145, Math.round(state.map.getContainer().clientHeight * 0.24)), left: 42 },
    maxZoom: 16,
    duration: 850
  });
}

function clearRoute() {
  state.route = null;
  state.routeEventId = null;
  setAnimatedVisibility('routePanel', false);
  $('map').parentElement.classList.remove('has-route');
  if (state.map) {
    if (state.map.getLayer('active-route-line')) state.map.removeLayer('active-route-line');
    if (state.map.getLayer('active-route-casing')) state.map.removeLayer('active-route-casing');
    if (state.map.getSource('active-route')) state.map.removeSource('active-route');
  }
}

function getCurrentPositionForRoute() {
  if (!navigator.geolocation) {
    return Promise.reject(new Error('Геолокация не поддерживается устройством.'));
  }
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      resolve,
      (error) => {
        if (error.code === error.PERMISSION_DENIED) reject(new Error('Разрешите доступ к геопозиции в настройках устройства.'));
        else if (error.code === error.TIMEOUT) reject(new Error('Не удалось определить местоположение. Попробуйте ещё раз.'));
        else reject(new Error('Геопозиция временно недоступна.'));
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 }
    );
  });
}

async function buildRouteToPoint(destination, destinationLabel = 'Выбранная точка') {
  if (!destination || !tg?.initData || state.routeLoading) return;
  const latitude = Number(destination.latitude);
  const longitude = Number(destination.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    showStatus('Не удалось определить точку назначения.');
    return;
  }
  const button = $('buildRouteBtn');
  const label = button.querySelector('span');
  state.routeLoading = true;
  button.disabled = true;
  label.textContent = 'Определяем местоположение…';
  try {
    const position = await getCurrentPositionForRoute();
    const originLatitude = position.coords.latitude;
    const originLongitude = position.coords.longitude;
    if (!Number.isFinite(originLatitude) || !Number.isFinite(originLongitude)) {
      throw new Error('Не удалось определить координаты вашего устройства.');
    }
    updateCurrentLocation(position, false);
    label.textContent = 'Строим маршрут…';
    const response = await fetch('/api/route', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        initData: tg.initData,
        originLatitude,
        originLongitude,
        destinationLatitude: latitude,
        destinationLongitude: longitude
      }),
      cache: 'no-store'
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Не удалось построить маршрут.');
    if (!data.route?.geometry?.coordinates?.length) throw new Error('Сервис не вернул линию маршрута.');

    state.route = data.route;
    state.routeEventId = null;
    $('routeDestination').textContent = String(destinationLabel || 'Выбранная точка').replace(/\\s+/g, ' ').slice(0, 90);
    $('routeDuration').textContent = '≈ ' + formatRouteDuration(Number(data.route.duration));
    $('routeDistance').textContent = formatRouteDistance(Number(data.route.distance));
    setAnimatedVisibility('detailSheet', false);
    setAnimatedVisibility('routeSearchResults', false);
    setAnimatedVisibility('routePanel', true);
    $('map').parentElement.classList.add('has-route');
    ensureRouteLayers();
    fitActiveRoute();
    showStatus('Маршрут построен');
  } catch (error) {
    showStatus(error.message || 'Не удалось построить маршрут.');
  } finally {
    state.routeLoading = false;
    button.disabled = false;
    label.textContent = 'Построить маршрут';
  }
}

async function buildRouteToSelectedEvent() {
  const event = state.selectedEvent;
  if (!event) return;
  await buildRouteToPoint(
    { latitude: event.latitude, longitude: event.longitude },
    event.description || 'Метка на карте'
  );
}

$('buildRouteBtn').addEventListener('click', buildRouteToSelectedEvent);
$('closeRouteBtn').addEventListener('click', clearRoute);

async function getLocationForSearch() {
  if (state.locationMarker) {
    const point = state.locationMarker.getLngLat();
    return { latitude: point.lat, longitude: point.lng };
  }
  if (state.searchLocationCoords && Date.now() - state.searchLocationAt < 120000) {
    return state.searchLocationCoords;
  }
  if (!navigator.geolocation) return null;

  if (!state.searchLocationPromise) {
    state.searchLocationPromise = new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const latitude = Number(position.coords.latitude);
          const longitude = Number(position.coords.longitude);
          if (!Number.isFinite(latitude) || !Number.isFinite(longitude)
            || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
            resolve(null);
            return;
          }
          state.searchLocationCoords = { latitude, longitude };
          state.searchLocationAt = Date.now();
          resolve(state.searchLocationCoords);
        },
        () => resolve(null),
        { enableHighAccuracy: false, maximumAge: 60000, timeout: 3500 }
      );
    }).finally(() => {
      state.searchLocationPromise = null;
    });
  }
  return state.searchLocationPromise;
}

function renderRouteSearchMessage(message) {
  const box = $('routeSearchResults');
  box.replaceChildren();
  const item = document.createElement('div');
  item.className = 'map-search-empty';
  item.textContent = message;
  box.append(item);
  setAnimatedVisibility('routeSearchResults', true);
}

async function searchRouteAddress(query) {
  const cleanQuery = String(query || '').trim();
  const resultsBox = $('routeSearchResults');
  const sequence = ++state.routeSearchSequence;
  state.routeSearchController?.abort();
  state.routeSearchController = null;

  if (cleanQuery.length < 2) {
    setAnimatedVisibility('routeSearchResults', false);
    resultsBox.replaceChildren();
    return;
  }
  if (!tg?.initData) {
    renderRouteSearchMessage('Откройте приложение через Telegram, чтобы искать адреса.');
    return;
  }

  const controller = new AbortController();
  state.routeSearchController = controller;
  renderRouteSearchMessage('Ищем ближайшие адреса…');
  try {
    const location = await getLocationForSearch();
    if (sequence !== state.routeSearchSequence) return;
    const response = await fetch('/api/geocode', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        initData: tg.initData,
        query: cleanQuery,
        latitude: location?.latitude,
        longitude: location?.longitude
      }),
      cache: 'no-store',
      signal: controller.signal
    });
    const data = await response.json().catch(() => ({}));
    if (sequence !== state.routeSearchSequence) return;
    if (!response.ok) throw new Error(data.error || 'Не удалось найти адрес.');
    resultsBox.replaceChildren();
    const results = Array.isArray(data.results) ? data.results : [];
    if (!results.length) {
      renderRouteSearchMessage('Ничего не найдено. Попробуйте уточнить адрес.');
      return;
    }
    for (const result of results) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'map-search-result';
      item.textContent = result.label;
      item.addEventListener('click', () => {
        clearTimeout(state.routeSearchTimer);
        state.routeSearchController?.abort();
        $('routeSearchInput').value = result.label;
        setAnimatedVisibility('routeSearchResults', false);
        buildRouteToPoint({ latitude: result.latitude, longitude: result.longitude }, result.label);
      });
      resultsBox.append(item);
    }
    setAnimatedVisibility('routeSearchResults', true);
  } catch (error) {
    if (error.name === 'AbortError' || sequence !== state.routeSearchSequence) return;
    renderRouteSearchMessage(error.message || 'Ошибка поиска адреса.');
  } finally {
    if (sequence === state.routeSearchSequence) state.routeSearchController = null;
  }
}

function scheduleRouteAddressSearch() {
  clearTimeout(state.routeSearchTimer);
  const query = $('routeSearchInput').value.trim();
  if (query.length < 2) {
    state.routeSearchSequence++;
    state.routeSearchController?.abort();
    state.routeSearchController = null;
    setAnimatedVisibility('routeSearchResults', false);
    $('routeSearchResults').replaceChildren();
    return;
  }
  renderRouteSearchMessage('Подбираем варианты…');
  // Nominatim is rate-limited to one request per second; debounce typing accordingly.
  state.routeSearchTimer = setTimeout(() => searchRouteAddress(query), 1150);
}

$('routeSearchInput').addEventListener('input', scheduleRouteAddressSearch);
$('routeSearchInput').addEventListener('focus', () => {
  if ($('routeSearchInput').value.trim().length >= 2 && $('routeSearchResults').childElementCount) {
    setAnimatedVisibility('routeSearchResults', true);
  }
});
$('routeSearchInput').addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    clearTimeout(state.routeSearchTimer);
    state.routeSearchController?.abort();
    setAnimatedVisibility('routeSearchResults', false);
    $('routeSearchInput').blur();
  }
});
document.addEventListener('pointerdown', (event) => {
  if (event.target.closest?.('.map-search') || event.target.closest?.('#routeSearchResults')) return;
  setAnimatedVisibility('routeSearchResults', false);
});
$('routeSearchForm').addEventListener('submit', (event) => {
  event.preventDefault();
  clearTimeout(state.routeSearchTimer);
  searchRouteAddress($('routeSearchInput').value);
});

function showMapPointMenu(lngLat) {
  if (!state.map || state.placing || !lngLat) return;
  state.contextPopup?.remove();
  const content = document.createElement('div');
  content.className = 'map-point-menu';
  const action = document.createElement('button');
  action.type = 'button';
  action.className = 'map-point-route';
  action.textContent = 'Построить маршрут';
  action.addEventListener('click', () => {
    state.contextPopup?.remove();
    state.contextPopup = null;
    buildRouteToPoint(
      { latitude: lngLat.lat, longitude: lngLat.lng },
      'Выбранная точка на карте'
    );
  });
  content.append(action);
  state.contextPopup = new maplibregl.Popup({ closeButton: true, closeOnClick: true, offset: 18 })
    .setLngLat(lngLat)
    .setDOMContent(content)
    .addTo(state.map);
}

function createCurrentLocationMarker() {
  const root = document.createElement('div');
  root.className = 'current-location-marker';
  root.setAttribute('aria-label', 'Ваше местоположение');
  const direction = document.createElement('div');
  direction.className = 'location-direction';
  direction.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.8 4.8 21.5 12 17.3l7.2 4.2L12 1.8Z"/></svg>';
  const avatar = document.createElement('div');
  avatar.className = 'current-user-avatar';
  if (state.user?.photo_url) {
    const image = document.createElement('img');
    image.src = state.user.photo_url;
    image.alt = '';
    image.referrerPolicy = 'no-referrer';
    image.onerror = () => { avatar.textContent = initials(state.user); };
    avatar.append(image);
  } else {
    avatar.textContent = initials(state.user);
  }
  root.append(direction, avatar);
  return root;
}

function normalizeCompassHeading(value) {
  if (!Number.isFinite(value)) return null;
  return ((value % 360) + 360) % 360;
}

function applyLocationArrowHeading(heading) {
  const normalized = normalizeCompassHeading(heading);
  if (!state.locationMarker || normalized === null) return;
  const autoRotate = readAppSettings().autoRotate && state.map;
  // In heading-up mode the map itself turns to the device heading, so the
  // location arrow must stay vertical. In north-up mode it follows the heading.
  state.locationMarker.getElement().style.setProperty('--bearing', autoRotate ? '0deg' : normalized + 'deg');
  if (autoRotate) state.map.rotateTo(normalized, { duration: 260 });
}

function getCompassHeadingFromEvent(event) {
  return getCompassHeadingFromOrientation(event);
}

function handleTelegramDeviceOrientation() {
  const orientation = tg?.DeviceOrientation;
  if (!orientation || orientation.absolute !== true || !Number.isFinite(orientation.alpha)) return;

  // Telegram exposes alpha in radians; convert to degrees before using the shared heading logic.
  handleDeviceOrientation({
    absolute: true,
    alpha: orientation.alpha * (180 / Math.PI),
    beta: Number.isFinite(orientation.beta) ? orientation.beta * (180 / Math.PI) : undefined,
    gamma: Number.isFinite(orientation.gamma) ? orientation.gamma * (180 / Math.PI) : undefined
  });
}

function handleTelegramDeviceOrientationFailed() {
  tg?.offEvent?.('deviceOrientationChanged', handleTelegramDeviceOrientation);
  tg?.offEvent?.('deviceOrientationFailed', handleTelegramDeviceOrientationFailed);
  state.compassListening = false;
  state.telegramCompassFailed = true;
  if (typeof window.DeviceOrientationEvent?.requestPermission !== 'function') {
    startBrowserCompassTracking({ silent: true });
  }
}

function handleDeviceOrientation(event) {
  if (!state.compassListening) return;
  const heading = getCompassHeadingFromEvent(event);
  if (heading === null) return;

  // Smooth the shortest angular distance, including the 359° -> 0° boundary.
  if (state.compassHeading === null) {
    state.compassHeading = heading;
  } else {
    const delta = ((heading - state.compassHeading + 540) % 360) - 180;
    state.compassHeading = normalizeCompassHeading(state.compassHeading + delta * 0.24);
  }

  if (!state.compassHasFirstReading) {
    state.compassHasFirstReading = true;
    clearTimeout(state.compassCheckTimer);
    state.compassCheckTimer = null;
    showStatus('Компас работает');
  }
  applyLocationArrowHeading(state.compassHeading);
}

function startBrowserCompassTracking({ silent = false } = {}) {
  if (state.compassListening) return true;
  if (!window.DeviceOrientationEvent) {
    if (!silent) showStatus('Устройство не поддерживает компас');
    return false;
  }

  state.compassListening = true;
  state.compassHeading = null;
  state.compassHasFirstReading = false;
  window.addEventListener('deviceorientation', handleDeviceOrientation, true);
  window.addEventListener('deviceorientationabsolute', handleDeviceOrientation, true);

  if (!silent) {
    showStatus('Компас подключён — направление обновляется автоматически');
    state.compassCheckTimer = setTimeout(() => {
      if (state.compassListening && !state.compassHasFirstReading) {
        showStatus('Датчик компаса пока не передаёт направление');
      }
    }, 5000);
  }
  return true;
}

function startCompassTracking({ silent = false } = {}) {
  if (state.compassListening) return true;
  if (!window.isSecureContext && location.hostname !== 'localhost') {
    if (!silent) showStatus('Компас доступен только через HTTPS');
    return false;
  }

  // Prefer Telegram's native Mini App sensor API: it is designed for persistent
  // orientation tracking inside Telegram and supplies absolute readings when available.
  const telegramSensor = tg?.DeviceOrientation;
  if (!state.telegramCompassFailed
    && typeof telegramSensor?.start === 'function' && typeof tg?.onEvent === 'function') {
    state.compassListening = true;
    state.compassHeading = null;
    state.compassHasFirstReading = false;
    tg.onEvent('deviceOrientationChanged', handleTelegramDeviceOrientation);
    tg.onEvent('deviceOrientationFailed', handleTelegramDeviceOrientationFailed);

    try {
      telegramSensor.start({ refresh_rate: 50, need_absolute: true }, (started) => {
        if (started === false) handleTelegramDeviceOrientationFailed();
      });
    } catch {
      handleTelegramDeviceOrientationFailed();
    }

    if (!silent) {
      showStatus('Компас подключён — направление обновляется автоматически');
    }
    return true;
  }

  return startBrowserCompassTracking({ silent });
}

async function requestCompassPermissionFromGesture() {
  if (!state.telegramCompassFailed && typeof tg?.DeviceOrientation?.start === 'function') {
    return startCompassTracking();
  }

  const OrientationEvent = window.DeviceOrientationEvent;
  if (!OrientationEvent) {
    showStatus('Устройство не поддерживает компас');
    return false;
  }

  try {
    // Absolute=true includes magnetometer access required for a real compass heading.
    if (typeof OrientationEvent.requestPermission === 'function') {
      const permissionRequest = OrientationEvent.requestPermission(true);
      const permission = await permissionRequest;
      if (permission !== 'granted') {
        showStatus('Доступ к компасу не разрешён. Его можно включить в настройках браузера');
        return false;
      }
    }

    rememberCompassPermission();
    return startCompassTracking();
  } catch {
    showStatus('Не удалось получить доступ к компасу. Проверьте разрешения устройства');
    return false;
  }
}

async function handleLocateButtonPress() {
  startLocation();

  if (state.compassListening) return;
  if (hasRememberedCompassPermission()) {
    // Permission was granted previously: just resume sensor listeners, no new prompt.
    startCompassTracking({ silent: true });
    return;
  }

  // On iOS this request must happen during the existing location-button gesture.
  await requestCompassPermissionFromGesture();
}

function updateCurrentLocation(position, shouldCenter = false) {
  if (!state.map) return;
  const { latitude, longitude, heading } = position.coords;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
  rememberLocationPermission(true);
  if (!state.locationMarker) {
    const element = createCurrentLocationMarker();
    state.locationMarker = new maplibregl.Marker({ element, anchor: 'center' })
      .setLngLat([longitude, latitude])
      .addTo(state.map);
  } else {
    state.locationMarker.setLngLat([longitude, latitude]);
  }
  if (Number.isFinite(heading)) {
    state.gpsHeading = normalizeCompassHeading(heading);
    if (!state.compassListening) applyLocationArrowHeading(state.gpsHeading);
  }
  $('locateBtn').classList.add('location-active');
  if (shouldCenter) {
    // Explicit user location requests may move the camera. Silent startup
    // location updates must not hide active event markers.
    state.map.flyTo({ center: [longitude, latitude], zoom: 17.2, duration: 1100, essential: true });
    state.hasInitialFix = true;
    state.hasFramedInitialMarkers = true;
  } else if (state.eventsLoaded) {
    applyInitialMapViewport();
  }
}

function focusMapOnUserIfEnabled() {
  if (!state.map || state.route || !state.eventsLoaded || !hasRememberedLocationPermission()) return;

  // If live markers exist, keep them in view. The location button remains the
  // explicit control for centering the camera on the device.
  if (state.markers.size) return;

  if (state.locationMarker) {
    const coordinates = state.locationMarker.getLngLat();
    state.map.flyTo({ center: [coordinates.lng, coordinates.lat], zoom: 14.5, duration: 850, essential: true });
    state.hasFramedInitialMarkers = true;
  } else if (!state.locationStarted) {
    startLocation({ silent: true });
  }
}

function startLocation({ silent = false } = {}) {
  if (!navigator.geolocation) {
    if (!silent) showStatus('Геолокация не поддерживается устройством');
    return;
  }
  if (state.locationStarted) {
    if (state.locationMarker) {
      const coordinates = state.locationMarker.getLngLat();
      state.hasFramedInitialMarkers = true;
      state.hasInitialFix = true;
      state.map?.flyTo({ center: [coordinates.lng, coordinates.lat], zoom: 17.2, duration: 850, essential: true });
    }
    return;
  }
  state.locationStarted = true;
  $('locateBtn').classList.add('location-loading');
  if (!silent) showStatus('Ожидаем разрешение на геопозицию…');
  state.locationWatchId = navigator.geolocation.watchPosition(
    (position) => {
      const first = !state.hasInitialFix;
      updateCurrentLocation(position, first && !silent);
      $('locateBtn').classList.remove('location-loading');
      if (!silent) showStatus('Ваше местоположение определено');
    },
    (error) => {
      $('locateBtn').classList.remove('location-loading');
      state.locationStarted = false;
      if (error.code === error.PERMISSION_DENIED) {
        rememberLocationPermission(false);
        if (!silent) showStatus('Доступ к геопозиции запрещён в настройках устройства');
      } else if (!silent && error.code === error.TIMEOUT) {
        showStatus('Не удалось определить геопозицию. Попробуйте ещё раз');
      } else if (!silent) {
        showStatus('Геопозиция временно недоступна');
      }
    },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 }
  );
}

try {
  state.map = new maplibregl.Map({
    container: 'map',
    style: activeMapStyleUrl,
    center: [37.6173, 55.7558],
    zoom: 3.3,
    minZoom: 2,
    maxZoom: 19,
    pitchWithRotate: false,
    dragRotate: false,
    touchPitch: false,
    cooperativeGestures: false,
    attributionControl: false,
    // Avoid rendering a mobile canvas at 3x density before performance is known.
    // The adaptive controller can raise this toward the device's native DPR later.
    pixelRatio: Math.min(Math.max(1, Number(window.devicePixelRatio) || 1), 2),
    canvasContextAttributes: {
      antialias: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
      failIfMajorPerformanceCaveat: false,
      desynchronized: false
    }
  });
  attachAdaptiveMapPerformance(state.map);
  state.map.on('style.load', () => {
    ensureEventMarkerLayers();
    if (state.eventsLoaded) applyInitialMapViewport();
  });
  let initialMapLoaded = false;
  const initialStyleFallbackTimer = setTimeout(() => {
    if (initialMapLoaded || activeMapStyleUrl !== 'https://tiles.openfreemap.org/styles/liberty') return;
    activeMapStyleUrl = currentThemeIsDark()
      ? 'https://tiles.openfreemap.org/styles/dark'
      : 'https://tiles.openfreemap.org/styles/bright';
    showStatus('Навигационная карта не загрузилась. Загружаем резервный стиль…');
    state.map.setStyle(activeMapStyleUrl);
  }, 12000);
  state.map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
  // Keep map data credits visible as text, without the floating information button.
  state.map.addControl(new maplibregl.AttributionControl({ compact: false }), 'bottom-left');
  const mapCanvas = state.map.getCanvasContainer();
  mapCanvas.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'touch' && event.button !== 0) return;
    state.mapUserInteracted = true;
    clearTimeout(state.longPressTimer);
    state.longPressStart = { x: event.clientX, y: event.clientY, triggered: false };
    state.longPressTimer = setTimeout(() => {
      if (!state.longPressStart) return;
      state.longPressStart.triggered = true;
      const rect = mapCanvas.getBoundingClientRect();
      const point = [state.longPressStart.x - rect.left, state.longPressStart.y - rect.top];
      showMapPointMenu(state.map.unproject(point));
    }, 650);
  }, { passive: true });
  mapCanvas.addEventListener('pointermove', (event) => {
    if (!state.longPressStart) return;
    if (Math.hypot(event.clientX - state.longPressStart.x, event.clientY - state.longPressStart.y) > 10) {
      clearTimeout(state.longPressTimer);
      state.longPressStart = null;
    }
  }, { passive: true });
  const clearLongPress = () => {
    clearTimeout(state.longPressTimer);
    state.longPressStart = null;
  };
  mapCanvas.addEventListener('pointerup', clearLongPress, { passive: true });
  mapCanvas.addEventListener('pointercancel', clearLongPress, { passive: true });
  state.map.on('contextmenu', (event) => {
    event.preventDefault?.();
    showMapPointMenu(event.lngLat);
  });
  state.map.on('load', () => {
    initialMapLoaded = true;
    ensureEventMarkerLayers();
    if (state.eventsLoaded) applyInitialMapViewport();
    clearTimeout(initialStyleFallbackTimer);
    if (hasRememberedCompassPermission()
      || typeof tg?.DeviceOrientation?.start === 'function'
      || typeof window.DeviceOrientationEvent?.requestPermission !== 'function') {
      startCompassTracking({ silent: true });
    }
    status.textContent = 'Карта готова';
    setTimeout(() => status.classList.remove('visible'), 1800);
    loadEvents();
    if (hasRememberedLocationPermission()) startLocation({ silent: true });
    if (!state.eventsTimer) {
      state.eventsTimer = setInterval(() => {
        if ($('mapView').classList.contains('active') || readAppSettings().notifyMarkers || readAppSettings().markerSound) loadEvents();
      }, 15000);
    }
  });

  // Keep the basemap and surrounding interface in sync with the device appearance.
  colorScheme.addEventListener('change', () => {
    if ((readAppSettings().theme || 'system') !== 'system') return;
    const center = state.map.getCenter();
    const zoom = state.map.getZoom();
    const bearing = state.map.getBearing();
    const pitch = state.map.getPitch();
    applyAppTheme(currentThemeIsDark());
    const nextStyle = mapStyleForScheme(currentThemeIsDark());
    if (nextStyle !== activeMapStyleUrl) {
      activeMapStyleUrl = nextStyle;
      state.map.setStyle(nextStyle);
      state.map.once('style.load', () => {
        state.map.jumpTo({ center, zoom, bearing, pitch });
        if (state.route) {
          ensureRouteLayers();
          fitActiveRoute();
        }
      });
    }
  });
  state.map.on('error', () => showStatus('Не удалось загрузить часть карты'));
} catch {
  showStatus('Карта недоступна');
}

$('locateBtn').addEventListener('click', handleLocateButtonPress);

function setMapActionMode(mode) {
  const button = $('addMarkerBtn');
  const placing = mode === 'placing';
  button.hidden = placing;
  $('cancelPlacementBtn').hidden = !placing;
  $('confirmPlacementBtn').hidden = !placing;
  button.classList.toggle('is-collapsed', mode === 'collapsed');
  button.classList.toggle('is-expanded', mode === 'expanded');
  button.classList.toggle('is-placing', placing);
  button.disabled = placing;
  button.setAttribute('aria-expanded', String(mode === 'expanded'));
  button.setAttribute('aria-label', mode === 'expanded' ? 'Начать добавление метки' : 'Показать добавление метки');
}

function cancelMarkerPlacement() {
  state.placing = false;
  state.point = null;
  $('placementCursor').hidden = true;
  $('mapHint').hidden = true;
  setMapActionMode('collapsed');
}

function beginMarkerPlacement() {
  if (!tg?.initData) {
    showStatus('Откройте приложение через Telegram, чтобы публиковать метки');
    return;
  }
  if (!state.map) {
    showStatus('Карта ещё загружается. Попробуйте ещё раз');
    return;
  }
  setAnimatedVisibility('detailSheet', false);
  setAnimatedVisibility('markerSheet', false);
  state.point = null;
  state.placing = true;
  $('placementCursor').hidden = false;
  $('mapHint').hidden = false;
  setMapActionMode('placing');
  showStatus('Перемещайте карту, чтобы выбрать точку');
}

function confirmMarkerPlacement() {
  if (!state.map || !state.placing) return;
  const center = state.map.getCenter();
  if (!Number.isFinite(center.lng) || !Number.isFinite(center.lat)) {
    showStatus('Не удалось определить точку. Переместите карту ещё раз');
    return;
  }
  state.point = [center.lng, center.lat];
  state.placing = false;
  $('placementCursor').hidden = true;
  $('mapHint').hidden = true;
  setMapActionMode('collapsed');
  setAnimatedVisibility('markerSheet', true);
  $('eventDescription').focus();
}

$('addMarkerBtn').addEventListener('click', () => {
  const button = $('addMarkerBtn');
  if (button.disabled || state.placing) return;
  // One tap should start choosing a point; the old expand-then-tap flow
  // made the primary action look unresponsive.
  beginMarkerPlacement();
});
$('cancelPlacementBtn').addEventListener('click', cancelMarkerPlacement);
$('confirmPlacementBtn').addEventListener('click', confirmMarkerPlacement);

function closeCreateSheet() {
  setAnimatedVisibility('markerSheet', false);
  $('eventDescription').value = '';
  $('descriptionCount').textContent = '0';
  cancelMarkerPlacement();
}
$('cancelMarker').addEventListener('click', closeCreateSheet);
$('closeDetails').addEventListener('click', () => {
  setAnimatedVisibility('detailSheet', false);
  state.selectedEvent = null;
});

async function deleteSelectedEvent() {
  const event = state.selectedEvent;
  if (!event || !tg?.initData) return;
  if (!window.confirm('Удалить свою метку? Она исчезнет с карты у всех пользователей.')) return;
  const button = $('deleteEventBtn');
  button.disabled = true;
  try {
    const response = await fetch('/api/events/delete', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ initData: tg.initData, eventId: event.id })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Не удалось удалить метку.');
    removeMapMarker(event.id);
    state.events = state.events.filter((item) => item.id !== event.id);
    state.selectedEvent = null;
    setAnimatedVisibility('detailSheet', false);
    updateMyMarkerCount();
    showStatus('Метка удалена');
  } catch (error) {
    showStatus(error.message || 'Ошибка удаления метки');
  } finally {
    button.disabled = false;
  }
}

async function reportSelectedEvent() {
  const event = state.selectedEvent;
  if (!event || !tg?.initData) return;
  const reason = window.prompt('Почему вы хотите пожаловаться на эту метку? (например: недостоверная информация, спам или оскорбление)', '');
  if (reason === null) return;
  const normalizedReason = reason.trim().slice(0, 300);
  if (normalizedReason.length < 3) return showStatus('Укажите причину жалобы не короче 3 символов.');
  const button = $('reportEventBtn');
  if (button.disabled) return;
  button.disabled = true;
  button.querySelector('span').textContent = 'Отправляем…';
  try {
    const response = await fetch('/api/events/report', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ initData: tg.initData, eventId: event.id, reason: normalizedReason })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Не удалось отправить жалобу.');
    if (data.removed) {
      removeMapMarker(event.id);
      state.events = state.events.filter((item) => item.id !== event.id);
      state.selectedEvent = null;
      setAnimatedVisibility('detailSheet', false);
      updateMyMarkerCount();
      showStatus('Метка скрыта после жалоб разных пользователей и ожидает проверки');
    } else if (data.alreadyReported) {
      button.querySelector('span').textContent = 'Вы уже жаловались';
      showStatus('Вы уже отправляли жалобу на эту метку');
    } else {
      button.querySelector('span').textContent = 'Жалоба учтена';
      showStatus('Жалоба принята');
    }
  } catch (error) {
    button.disabled = false;
    button.querySelector('span').textContent = 'Пожаловаться';
    showStatus(error.message || 'Ошибка отправки жалобы');
  }
}

$('deleteEventBtn').addEventListener('click', deleteSelectedEvent);
$('reportEventBtn').addEventListener('click', reportSelectedEvent);
$('eventDescription').addEventListener('input', (event) => {
  $('descriptionCount').textContent = String(event.target.value.length);
});

$('saveMarker').addEventListener('click', async () => {
  const description = $('eventDescription').value.trim();
  if (!state.point) return showStatus('Сначала выберите место на карте');
  if (!description) return $('eventDescription').focus();
  const button = $('saveMarker');
  button.disabled = true;
  button.textContent = 'Публикуем…';
  try {
    const response = await fetch('/api/events', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ initData: tg?.initData || '', description, longitude: state.point[0], latitude: state.point[1] })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Не удалось опубликовать метку');
    const event = data.event;
    if (!event?.id || !Number.isFinite(Number(event.latitude)) || !Number.isFinite(Number(event.longitude))) {
      throw new Error('Сервер не подтвердил сохранение метки. Обновите карту и попробуйте ещё раз.');
    }
    state.events = [event, ...state.events.filter((item) => String(item.id) !== String(event.id))];
    addMapMarker(event);
    updateMyMarkerCount();
    closeCreateSheet();
    showStatus('Метка опубликована');
  } catch (error) {
    showStatus(error.message || 'Ошибка публикации');
  } finally {
    button.disabled = false;
    button.textContent = 'Опубликовать';
  }
});

function createChatMessageElement(item) {
  const row = document.createElement('article');
  const ownMessage = String(item.author_telegram_id) === String(currentTelegramId());
  row.className = 'chat-message' + (ownMessage ? ' own' : '');
  row.dataset.messageId = String(item.id);

  const avatar = document.createElement('div');
  avatar.className = 'chat-avatar';
  if (item.author_photo_url) {
    const image = document.createElement('img');
    image.src = item.author_photo_url;
    image.alt = '';
    image.referrerPolicy = 'no-referrer';
    image.onerror = () => { avatar.textContent = (item.author_name || 'М').trim().slice(0, 1).toUpperCase(); };
    avatar.append(image);
  } else avatar.textContent = (item.author_name || 'М').trim().slice(0, 1).toUpperCase();

  const content = document.createElement('div');
  content.className = 'chat-message-content';
  const meta = document.createElement('div');
  meta.className = 'chat-message-meta';
  const name = document.createElement('span');
  name.className = 'chat-author';
  name.textContent = ownMessage ? 'Вы' : (item.author_name || 'Пользователь');
  const time = document.createElement('time');
  time.textContent = formatChatTime(item.created_at);
  meta.append(name, time);

  if (ownMessage) {
    const removeButton = document.createElement('button');
    removeButton.type = 'button';
    removeButton.className = 'chat-delete-message';
    removeButton.setAttribute('aria-label', 'Удалить сообщение');
    removeButton.title = 'Удалить сообщение';
    removeButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/></svg>';
    removeButton.addEventListener('click', () => deleteChatMessage(item.id, removeButton));
    meta.append(removeButton);
  }

  const bubble = document.createElement('p');
  bubble.className = 'chat-bubble';
  bubble.textContent = item.message || '';
  content.append(meta, bubble);
  row.append(avatar, content);
  return row;
}

function renderChatMessages(messages, preserveScroll = true) {
  const container = $('chatMessages');
  const nearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 90;
  const existingRows = new Map(
    [...container.querySelectorAll('.chat-message[data-message-id]')]
      .map((row) => [row.dataset.messageId, row])
  );
  state.chatMessages = messages;

  if (!messages.length) {
    for (const row of existingRows.values()) row.remove();
    let empty = container.querySelector('.chat-state');
    if (!empty) {
      empty = document.createElement('div');
      empty.className = 'chat-state';
      container.append(empty);
    }
    empty.textContent = 'Пока сообщений нет. Начните общение первым.';
  } else {
    container.querySelector('.chat-state')?.remove();
    const activeIds = new Set();
    for (const item of messages) {
      const id = String(item.id);
      activeIds.add(id);
      const existing = existingRows.get(id);
      if (existing) {
        const bubble = existing.querySelector('.chat-bubble');
        if (bubble && bubble.textContent !== (item.message || '')) bubble.textContent = item.message || '';
        const time = existing.querySelector('.chat-message-meta time');
        const nextTime = formatChatTime(item.created_at);
        if (time && time.textContent !== nextTime) time.textContent = nextTime;
      } else {
        container.append(createChatMessageElement(item));
      }
    }
    for (const [id, row] of existingRows) {
      if (!activeIds.has(id)) row.remove();
    }
  }

  // Preserve the reader's exact position during polling; only follow when already at the bottom.
  if (!preserveScroll || nearBottom) container.scrollTop = container.scrollHeight;
  const count = $('chatMessageCount');
  if (count) count.textContent = String(messages.length);
}

function formatChatTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' }).format(date);
}

async function deleteChatMessage(messageId, button) {
  const item = state.chatMessages.find((message) => message.id === messageId);
  if (!item || String(item.author_telegram_id) !== String(currentTelegramId()) || item.deleted_at) return;
  if (!window.confirm('Удалить это сообщение для всех участников чата?')) return;
  button.disabled = true;
  try {
    const response = await fetch('/api/chat/messages/delete', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ initData: tg?.initData || '', messageId })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Не удалось удалить сообщение.');
    const updated = state.chatMessages.filter((message) => message.id !== messageId);
    renderChatMessages(updated, true);
    const myMessages = updated.filter((message) => String(message.author_telegram_id) === String(currentTelegramId())).length;
    if ($('myMessagesCount')) $('myMessagesCount').textContent = String(myMessages);
    showStatus('Сообщение исчезло у всех участников');
  } catch (error) {
    showStatus(error.message || 'Ошибка удаления сообщения');
    button.disabled = false;
  }
}

async function loadChatMessages() {
  if (state.chatLoading) return;
  if (!tg?.initData || !state.telegramVerified) {
    updateChatAvailability();
    return;
  }
  state.chatLoading = true;
  try {
    // Use the same JSON-body transport as /api/session and message sending.
    // Telegram initData is never sent as a custom HTTP header.
    const response = await fetch('/api/chat/messages/list', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ initData: tg.initData }),
      cache: 'no-store'
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 401) throw new Error('Telegram не подтвердил вход. Закройте приложение и откройте его через кнопку Mini App в боте.');
      throw new Error(data.error || 'Не удалось загрузить чат.');
    }
    const incomingMessages = Array.isArray(data.messages) ? data.messages : [];
    const previousMessageIds = new Set(state.chatMessages.map((item) => item.id));
    const newMessages = state.chatHasLoaded
      ? incomingMessages.filter((item) => !previousMessageIds.has(item.id)
        && String(item.author_telegram_id) !== String(currentTelegramId()))
      : [];
    renderChatMessages(incomingMessages);
    state.chatHasLoaded = true;
    if (newMessages.length) window.dispatchEvent(new CustomEvent('metki:new-messages', { detail: { messages: newMessages } }));
    const myMessages = state.chatMessages.filter((item) => String(item.author_telegram_id) === String(currentTelegramId())).length;
    if ($('myMessagesCount')) $('myMessagesCount').textContent = String(myMessages);
    state.chatAuthError = false;
    setChatNotice('');
  } catch (error) {
    setChatNotice(error.message || 'Ошибка загрузки чата.', 'error');
    if (!state.chatMessages.length) {
      const container = $('chatMessages');
      container.replaceChildren();
      const notice = document.createElement('div');
      notice.className = 'chat-state';
      notice.textContent = 'Не удалось загрузить сообщения.';
      container.append(notice);
    }
  } finally { state.chatLoading = false; }
}
$('chatInput').addEventListener('input', () => {
  $('chatSend').disabled = !state.telegramVerified || !$('chatInput').value.trim() || state.chatSending;
  $('chatInput').style.height = 'auto';
  $('chatInput').style.height = Math.min($('chatInput').scrollHeight, 112) + 'px';
});
$('chatForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = $('chatInput');
  const message = input.value.trim();
  if (!message || state.chatSending) return;
  if (!tg?.initData || !state.telegramVerified) {
    updateChatAvailability();
    setChatNotice('Сначала откройте «Метки» через кнопку Mini App в Telegram и дождитесь подтверждения аккаунта.', 'warning');
    return;
  }
  state.chatSending = true;
  $('chatSend').disabled = true;
  try {
    const response = await fetch('/api/chat/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ initData: tg.initData, message })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 401) throw new Error('Telegram не подтвердил вход. Перезапустите Mini App через кнопку бота.');
      throw new Error(data.error || 'Не удалось отправить сообщение.');
    }
    if (!data.message?.id) throw new Error('Сервер не подтвердил сохранение сообщения. Попробуйте ещё раз.');
    input.value = '';
    input.style.height = 'auto';
    const updated = [...state.chatMessages.filter((item) => item.id !== data.message.id), data.message];
    renderChatMessages(updated, false);
    const myMessages = updated.filter((item) => String(item.author_telegram_id) === String(currentTelegramId())).length;
    if ($('myMessagesCount')) $('myMessagesCount').textContent = String(myMessages);
    setChatNotice('');
  } catch (error) {
    setChatNotice(error.message || 'Ошибка отправки сообщения.', 'error');
  } finally {
    state.chatSending = false;
    $('chatSend').disabled = !state.telegramVerified || !input.value.trim();
    input.focus();
  }
});

async function initProfile() {
  // Show Telegram-provided fields immediately; server independently verifies initData.
  const instantUser = tg?.initDataUnsafe?.user;
  if (instantUser) renderProfile(instantUser);
  if (!tg?.initData) {
    state.telegramVerified = false;
    state.chatAuthError = false;
    updateChatAvailability();
    $('profileName').textContent = 'Гость';
    $('profileUsername').textContent = 'Откройте через Telegram';
    $('authNote').textContent = 'Для загрузки профиля и публикации меток откройте приложение через Telegram.';
    return;
  }
  try {
    const response = await fetch('/api/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ initData: tg.initData })
    });
    const data = await response.json();
    if (!response.ok) {
      const error = new Error(data.error || 'Ошибка авторизации');
      error.code = data.code || '';
      throw error;
    }
    state.telegramVerified = true;
    state.chatAuthError = false;
    renderProfile(data.user);
    if (data.stats) {
      $('myMarkersCount').textContent = String(data.stats.markers || 0);
      $('myMessagesCount').textContent = String(data.stats.messages || 0);
    }
    window.dispatchEvent(new CustomEvent('metki:session-ready', { detail: data }));
    updateChatAvailability();
    $('authNote').textContent = 'Telegram-аккаунт подтверждён.';
    if ($('chatView').classList.contains('active')) loadChatMessages();
    if (state.locationMarker && data.user.photo_url) {
      const element = state.locationMarker.getElement().querySelector('.current-user-avatar');
      if (element) {
        const image = document.createElement('img');
        image.src = data.user.photo_url;
        image.alt = '';
        image.referrerPolicy = 'no-referrer';
        element.replaceChildren(image);
      }
    }
  } catch (error) {
    state.telegramVerified = false;
    state.chatAuthError = true;
    updateChatAvailability();
    if (['access_expired', 'account_blocked', 'account_suspended'].includes(error.code)) {
      let gate = document.getElementById('metkiAccessGate');
      if (!gate) {
        gate = document.createElement('div');
        gate.id = 'metkiAccessGate';
        gate.style.cssText = 'position:fixed;inset:0;z-index:99999;display:grid;place-items:center;padding:24px;background:rgba(15,18,26,.72);backdrop-filter:blur(12px);';
        gate.innerHTML = '<section style="width:min(420px,100%);padding:28px;border-radius:24px;background:var(--surface,#fff);color:var(--text,#171923);text-align:center;box-shadow:0 20px 70px rgba(0,0,0,.25)"><div style="font-size:30px;margin-bottom:12px">🔒</div><h2 style="margin:0 0 10px">Доступ ограничен</h2><p id="metkiAccessGateMessage" style="line-height:1.55"></p><p style="font-size:12px;opacity:.7">Обратитесь к администрации проекта.</p></section>';
        document.body.appendChild(gate);
      }
      gate.querySelector('#metkiAccessGateMessage').textContent = error.message;
      document.querySelectorAll('main, .tabbar, .settings-screen').forEach((node) => { node.inert = true; });
    }
    setChatNotice('Не удалось подтвердить Telegram. Откройте Mini App кнопкой бота. Если ошибка повторится даже внутри Telegram, нужно проверить TELEGRAM_BOT_TOKEN в Render: он должен относиться к тому же боту.', 'error');
    $('authNote').textContent = error.message || 'Не удалось подтвердить Telegram.';
  }
}

updateChatAvailability();
initProfile();
if (!state.chatTimer) {
  state.chatTimer = setInterval(() => {
    if ($('chatView').classList.contains('active') || readAppSettings().notifyMessages) loadChatMessages();
  }, 5000);
}

window.MetkiApp = {
  getCurrentLocation() {
    if (!state.locationMarker) return null;
    const point = state.locationMarker.getLngLat();
    return { latitude: point.lat, longitude: point.lng };
  },
  showStatus,
  getTelegramInitData() { return tg?.initData || ''; },
  getUser() { return state.user; }
};

window.addEventListener('metki:settings-change', (event) => {
  const settings = event.detail || readAppSettings();
  const dark = settings.theme === 'dark' || (settings.theme === 'system' && colorScheme.matches);
  applyAppTheme(dark);
  document.documentElement.dataset.compact = String(Boolean(settings.compact));
  document.documentElement.dataset.showDirection = String(settings.showDirection !== false);
  if (!state.map) return;
  if (state.map.getLayer(EVENT_MARKER_LAYER_ID)) {
    state.map.setLayoutProperty(
      EVENT_MARKER_LAYER_ID,
      'visibility',
      settings.showMarkers === false ? 'none' : 'visible'
    );
  }
  const nextStyle = mapStyleForScheme(dark);
  if (nextStyle !== activeMapStyleUrl) {
    const center = state.map.getCenter();
    const zoom = state.map.getZoom();
    const bearing = state.map.getBearing();
    const pitch = state.map.getPitch();
    activeMapStyleUrl = nextStyle;
    state.map.setStyle(nextStyle);
    state.map.once('style.load', () => {
      state.map.jumpTo({ center, zoom, bearing, pitch });
      if (state.route) {
        ensureRouteLayers();
        fitActiveRoute();
      }
    });
  }
  if (settings.autoRotate) {
    const heading = state.compassHeading ?? state.gpsHeading;
    if (Number.isFinite(heading)) state.map.rotateTo(heading, { duration: 300 });
  }
});
document.documentElement.dataset.compact = String(Boolean(readAppSettings().compact));
document.documentElement.dataset.showDirection = String(readAppSettings().showDirection !== false);
