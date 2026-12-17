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
- The map uses the colorful OpenFreeMap Bright vector basemap in light mode, with stronger road hierarchy, more visible major roads, green areas and blue water.
- Dark mode uses the OpenFreeMap Dark vector basemap. The map and app theme switch automatically with the device appearance setting.
- Map position, zoom, rotation and existing event markers are preserved when the appearance changes.
- Floating zoom controls and the primary map action use a navigation-inspired visual treatment.
- OpenFreeMap map data is based on OpenStreetMap; visible attribution is supplied by the style.


## Общий чат
- Общий чат доступен только после проверки подписи Telegram Mini App на сервере.
- История последних 80 сообщений загружается из `metki_chat_messages`; новые сообщения обновляются с интервалом 5 секунд.
- Сообщения ограничены 1000 символами, отправка ограничена по частоте.
- Пользовательский текст выводится через textContent, не исполняется как HTML.
- Таблица закрыта RLS от прямого доступа клиентов; чтение и запись выполняет сервер с service role key.
- Для работы требуются `TELEGRAM_BOT_TOKEN`, `SUPABASE_URL` и `SUPABASE_SERVICE_ROLE_KEY` в Render.


## Настройки профиля
- В профиле доступен центр настроек с темой (система/светлая/тёмная), компактностью и выбором стиля карты.
- Настройки карты управляют компасом, автоповоротом, видимостью меток и звуковым сигналом для новых меток рядом.
- Настройки интерфейса сохраняются локально и синхронизируются между устройствами через Telegram-профиль в Supabase.
- Уведомления о новых метках и сообщениях работают, пока Mini App открыто; фоновые push-уведомления пока не подключены.
- Геопозиция не сохраняется в профиле и не публикуется. При расчёте маршрута координаты временно передаются серверу.
- Личные сообщения, статусы онлайн и управление Telegram-сессиями не реализованы в текущей архитектуре; экран настроек честно сообщает об этих ограничениях.
- Пользователь может изменить отображаемое имя, отправить обратную связь и удалить собственный профиль вместе со своими метками и сообщениями.


## METKI ADMIN

The administrative interface is served at `/admin.html` and is reachable from the Profile tab only for an allowlisted Telegram account. Every `/api/admin/*` request independently validates the signed Telegram Mini App `initData` and compares its verified Telegram ID to the server-only `ADMIN_TELEGRAM_IDS` variable. The allowlist is never sent to the browser. An empty or invalid allowlist denies access.

Add `ADMIN_TELEGRAM_IDS` in the Render service Environment tab as comma-separated numeric Telegram IDs, for example `123456789,987654321`. Use the real IDs of the people who should administer the project; do not put placeholders in production. Preserve the existing environment variables and redeploy after saving the value.

The panel includes live overview counts, feedback triage, report moderation, marker hide/restore, user profiles and guarded warning/suspension/ban/restore actions, soft deletion of chat messages, global application controls, and a read-only administrator audit log. Schema changes are applied by the `metki_admin_panel` and `metki_report_reasons` Supabase migrations. New admin-only tables have RLS enabled and no direct grants to `anon` or `authenticated`; the server accesses them with its server-only Supabase key.

The app's admin system controls are server-enforced: maintenance mode, new marker publishing, chat, and feedback cannot be bypassed by hiding or changing frontend controls. Administrator moderation actions are written to `metki_admin_audit`; user sanctions are additionally recorded in `metki_user_moderation`.
