const tg = window.Telegram?.WebApp;
tg?.ready();
tg?.expand();
const $ = (id) => document.getElementById(id);
const views = ['mapView', 'chatView', 'profileView'];
const state = { map: null, placing: false, point: null, markers: new Map(), user: null, events: [] };

document.querySelectorAll('.tab').forEach((button) => {
  button.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((item) => item.classList.toggle('active', item === button));
    views.forEach((id) => $(id).classList.toggle('active', id === button.dataset.tab));
    if (button.dataset.tab === 'mapView') setTimeout(() => state.map?.resize(), 80);
  });
});

const status = $('mapStatus');
const showStatus = (message) => {
  status.textContent = message;
  status.classList.add('visible');
  clearTimeout(showStatus.timer);
  showStatus.timer = setTimeout(() => status.classList.remove('visible'), 2800);
};

function markerElement() {
  const root = document.createElement('button');
  root.type = 'button';
  root.className = 'map-marker';
  root.setAttribute('aria-label', 'Открыть описание метки');
  root.innerHTML = '<span class="marker-tile">🚔</span><svg class="marker-stem" viewBox="0 0 12 30" aria-hidden="true"><path d="M6 1v23" stroke="#fff" stroke-width="4" stroke-linecap="round"/><path d="M6 1v23" stroke="#26364a" stroke-width="1.5" stroke-linecap="round"/><circle cx="6" cy="26" r="3.5" fill="#fff"/><circle cx="6" cy="26" r="1.7" fill="#26364a"/></svg>';
  return root;
}

function openDetails(event) {
  $('detailDescription').textContent = event.description || 'Описание отсутствует.';
  $('detailTime').textContent = formatTime(event.created_at);
  $('detailSheet').hidden = false;
  $('markerSheet').hidden = true;
}

function formatTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Недавно';
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(date);
}

function addMapMarker(event) {
  if (!state.map || state.markers.has(event.id)) return;
  const element = markerElement();
  element.addEventListener('click', (click) => {
    click.stopPropagation();
    openDetails(event);
  });
  const marker = new maplibregl.Marker({ element, anchor: 'bottom' })
    .setLngLat([Number(event.longitude), Number(event.latitude)])
    .addTo(state.map);
  state.markers.set(event.id, marker);
}

async function loadEvents() {
  try {
    const response = await fetch('/api/events');
    if (!response.ok) throw new Error('Не удалось загрузить метки');
    const data = await response.json();
    state.events = Array.isArray(data.events) ? data.events : [];
    state.events.forEach(addMapMarker);
    $('myMarkersCount').textContent = String(state.events.filter((event) => String(event.author_telegram_id) === String(state.user?.id)).length);
  } catch (error) {
    showStatus(error.message || 'Ошибка загрузки меток');
  }
}

try {
  state.map = new maplibregl.Map({
    container: 'map',
    style: {
      version: 8,
      sources: { osm: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, attribution: '© OpenStreetMap contributors' } },
      layers: [{ id: 'osm', type: 'raster', source: 'osm' }]
    },
    center: [37.6173, 55.7558],
    zoom: 3.3,
    minZoom: 2,
    maxZoom: 18
  });
  state.map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
  state.map.on('load', () => {
    status.textContent = 'Россия · OpenStreetMap';
    setTimeout(() => status.classList.remove('visible'), 2400);
    loadEvents();
  });
  state.map.on('click', (event) => {
    if (!state.placing) return;
    state.point = [event.lngLat.lng, event.lngLat.lat];
    state.placing = false;
    $('mapHint').hidden = true;
    $('markerSheet').hidden = false;
    $('eventDescription').focus();
  });
  state.map.on('error', () => showStatus('Не удалось загрузить часть карты'));
} catch {
  showStatus('Карта недоступна');
}

$('locateBtn').addEventListener('click', () => {
  if (!navigator.geolocation) return showStatus('Геолокация не поддерживается');
  navigator.geolocation.getCurrentPosition(
    (position) => state.map?.flyTo({ center: [position.coords.longitude, position.coords.latitude], zoom: 14 }),
    () => showStatus('Разрешите доступ к геолокации'),
    { enableHighAccuracy: true, timeout: 10000 }
  );
});

$('addMarkerBtn').addEventListener('click', () => {
  if (!tg?.initData) return showStatus('Откройте приложение через Telegram, чтобы публиковать метки');
  $('detailSheet').hidden = true;
  $('markerSheet').hidden = true;
  state.placing = true;
  $('mapHint').hidden = false;
  showStatus('Выберите место на карте');
});

function closeCreateSheet() {
  $('markerSheet').hidden = true;
  $('eventDescription').value = '';
  $('descriptionCount').textContent = '0';
  state.point = null;
}
$('cancelMarker').addEventListener('click', closeCreateSheet);
$('closeDetails').addEventListener('click', () => { $('detailSheet').hidden = true; });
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
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Не удалось опубликовать метку');
    const event = data.event;
    state.events.unshift(event);
    addMapMarker(event);
    $('myMarkersCount').textContent = String(Number($('myMarkersCount').textContent || 0) + 1);
    closeCreateSheet();
    showStatus('Метка опубликована');
  } catch (error) {
    showStatus(error.message || 'Ошибка публикации');
  } finally {
    button.disabled = false;
    button.textContent = 'Опубликовать';
  }
});

async function initProfile() {
  if (!tg?.initData) {
    $('authNote').textContent = 'Демо-режим. Откройте приложение через Telegram для авторизации и публикации меток.';
    return;
  }
  try {
    const response = await fetch('/api/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ initData: tg.initData })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Ошибка авторизации');
    const user = data.user;
    state.user = user;
    $('profileName').textContent = [user.first_name, user.last_name].filter(Boolean).join(' ');
    $('profileUsername').textContent = user.username ? '@' + user.username : 'Пользователь Telegram';
    $('avatar').textContent = (user.first_name || 'М').slice(0, 1).toUpperCase();
    if (user.photo_url) {
      const image = document.createElement('img');
      image.src = user.photo_url;
      image.alt = 'Аватар';
      $('avatar').replaceChildren(image);
    }
    $('authNote').textContent = 'Telegram подтверждён сервером.';
    $('myMarkersCount').textContent = String(state.events.filter((event) => String(event.author_telegram_id) === String(user.id)).length);
  } catch (error) {
    $('authNote').textContent = error.message || 'Не удалось подтвердить Telegram.';
  }
}
initProfile();
