# МЕТКИ — Telegram Mini App

Единая карта дорожных событий России. Каждая публикация — одна метка 🚔 с координатой и текстовым описанием. Типов, категорий и дополнительных значений у метки нет.

## Поведение метки
- Пользователь нажимает «Добавить метку» и выбирает место на карте.
- Вводит одно описание и публикует.
- На карте появляется белый квадрат со знаком 🚔 на тонкой вертикальной ножке.
- Нажатие на метку открывает нижнюю карточку с описанием и временем публикации.
- Активные метки хранятся в Supabase и доступны всем пользователям.
- Срок жизни метки — 3 часа; сервер проверяет Telegram initData и ограничивает частоту публикаций.

## Стек
- Node.js 22, Telegram Mini App
- MapLibre GL + OpenStreetMap
- Supabase Postgres через серверный REST API
- Render Web Service

## Переменные окружения
`TELEGRAM_BOT_TOKEN`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `PORT`.

**Секретный ключ Supabase используется только на сервере. Никогда не добавляйте его в `public/` или клиентский JavaScript.**

## Локальный запуск
```bash
cp .env.example .env
npm start
```
Требуется Node.js 22. Для публикации нужно открыть Mini App через Telegram. Для карты требуется интернет.

## Безопасность
Не публикуйте персональные данные, частные сведения или точное местоположение конкретных сотрудников. Добавляйте только общедоступную дорожную информацию. Сервер проверяет Telegram-подпись, длину описания, координаты и частоту публикаций.


## Telegram profile and current location
- On Mini App launch, Telegram user fields are rendered immediately from the WebApp payload and then verified server-side using signed `initData`.
- First name, last name, username and Telegram avatar are shown in the Profile tab.
- The arrow button requests browser geolocation. After permission, a live marker with the user's avatar is shown on the map and the map flies to zoom level 16.
- Location updates stay in the browser and are not sent to Supabase or the application server.
- Page-level pinch/double-tap zoom and scrolling are suppressed where supported; pinch and wheel zoom remain available inside the map itself.


## Map appearance
- The map uses OpenFreeMap vector basemaps with a restrained, minimal visual style.
- Light and dark map styles are selected automatically from the device appearance setting and switch live when that setting changes.
- Map position, zoom, rotation and existing event markers are preserved when the appearance changes.
- OpenFreeMap map data is based on OpenStreetMap; visible attribution is supplied by the style.
