const tg = window.Telegram?.WebApp;
tg?.ready(); tg?.expand();
const $ = (id) => document.getElementById(id);
const views = ['mapView','chatView','profileView'];
document.querySelectorAll('.tab').forEach(btn => btn.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach(x=>x.classList.toggle('active',x===btn));
  views.forEach(id=>$(id).classList.toggle('active',id===btn.dataset.tab));
  if (btn.dataset.tab==='mapView') setTimeout(()=>map?.resize(),80);
}));

let map, pendingPoint=null;
const status = $('mapStatus');
try {
  map = new maplibregl.Map({container:'map',style:{version:8,sources:{osm:{type:'raster',tiles:['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],tileSize:256,attribution:'© OpenStreetMap contributors'}},layers:[{id:'osm',type:'raster',source:'osm'}]},center:[37.6173,55.7558],zoom:3.3, minZoom:2, maxZoom:18});
  map.addControl(new maplibregl.NavigationControl({showCompass:false}),'top-right');
  map.on('load',()=>{status.textContent='Россия · OpenStreetMap'; setTimeout(()=>status.style.opacity='0',3500);});
  map.on('error',()=>{status.textContent='Не удалось загрузить часть карты';});
  map.on('click',e=>{pendingPoint=[e.lngLat.lng,e.lngLat.lat];});
} catch(e) { status.textContent='Карта недоступна'; }
$('locateBtn').addEventListener('click',()=>{
  if(!navigator.geolocation){status.textContent='Геолокация не поддерживается';return;}
  navigator.geolocation.getCurrentPosition(pos=>{map?.flyTo({center:[pos.coords.longitude,pos.coords.latitude],zoom:14});},()=>{status.textContent='Разрешите доступ к геолокации';},{enableHighAccuracy:true,timeout:10000});
});
$('addMarkerBtn').addEventListener('click',()=>{
  if(!pendingPoint){status.style.opacity='1';status.textContent='Сначала выберите точку на карте';setTimeout(()=>status.style.opacity='0',2600);return;}
  $('markerSheet').hidden=false;
});
$('cancelMarker').addEventListener('click',()=>{$('markerSheet').hidden=true;});
$('saveMarker').addEventListener('click',()=>{
  const description=$('eventDescription').value.trim();
  if(!description){$('eventDescription').focus();return;}
  // Preview-only marker. Persisting and sharing require Supabase + server-side validation.
  const color=$('eventType').value==='hazard'?'#ee963d':'#3978df';
  new maplibregl.Marker({color}).setLngLat(pendingPoint).setPopup(new maplibregl.Popup({offset:22}).setText(description)).addTo(map);
  $('markerSheet').hidden=true;$('eventDescription').value='';pendingPoint=null;
  status.style.opacity='1';status.textContent='Метка добавлена в демо-режиме';setTimeout(()=>status.style.opacity='0',2800);
});

async function initProfile(){
  if(!tg?.initData){$('authNote').textContent='Демо-режим. Откройте приложение через Telegram-бота для авторизации.';return;}
  try{
    const r=await fetch('/api/session',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({initData:tg.initData})});
    const data=await r.json(); if(!r.ok) throw new Error(data.error||'Ошибка авторизации');
    const u=data.user; $('profileName').textContent=[u.first_name,u.last_name].filter(Boolean).join(' ');$('profileUsername').textContent=u.username?'@'+u.username:'Пользователь Telegram';
    $('avatar').textContent=(u.first_name||'М').slice(0,1).toUpperCase(); if(u.photo_url){const img=document.createElement('img');img.src=u.photo_url;img.alt='Аватар';$('avatar').replaceChildren(img);} $('authNote').textContent='Telegram подтверждён сервером.';
  }catch(e){$('authNote').textContent=e.message;}
}
initProfile();
