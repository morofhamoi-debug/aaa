# МЕТКИ — Telegram Mini App

Единая карта дорожных событий России. Каждая публикация — одна метка 🚔 с координатой и текстовым описанием. Типов, категорий и дополнительных значений у метки нет.

## Поведение метки
- Пользователь нажимает «Добавить метку» и выбирает место на карте.
- Вводит одно описание и публикует.
- На карте появляется белый квадрат со знаком 🚔 на тонкой вертикальной ножке.
- Нажатие на метку открывает нижнюю карточку с описанием и временем публикации.
- Активные метки хранятся в Supabase и доступны всем пользователям.
- Срок жизни метки — 24 часа; сервер проверяет Telegram initData и ограничивает частоту публикаций.
- Публичный список меток не содержит Telegram ID автора. Внутри Mini App сервер передаёт только признак `is_mine`, необходимый для управления собственной меткой.

## Стек
- Node.js 22, Telegram Mini App
- MapLibre GL + OpenStreetMap
- Supabase Postgres через серверный REST API
- Render Web Service

## Переменные окружения
Обязательные: `TELEGRAM_BOT_TOKEN`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.
Необязательные: `PORT` (по умолчанию `3000`) и `ADMIN_TELEGRAM_IDS` (числовые Telegram ID через запятую; первый ID определяет владельца проекта, остальные — фиксированных администраторов окружения).

`PUBLIC_BASE_URL` и `TELEGRAM_WEBHOOK_SECRET` присутствуют в шаблоне Render, но текущая версия приложения их не использует.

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
- The arrow button requests browser geolocation. After permission, a live marker with the user's avatar is shown on the map; an explicit location request moves the camera to a close zoom level.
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

Административная панель доступна по адресу `/admin.html` и открывается из раздела «Профиль» только после серверной проверки роли. Каждый запрос к `/api/admin/*` отдельно проверяет подпись Telegram Mini App `initData`. Роль администратора может быть выдана через `ADMIN_TELEGRAM_IDS` или назначена владельцем проекта через панель; список ID из переменной окружения никогда не передаётся в браузер. Первый корректный ID в `ADMIN_TELEGRAM_IDS` определяет владельца проекта, последующие ID — фиксированных администраторов окружения.

Добавьте `ADMIN_TELEGRAM_IDS` в Environment нужного Render-сервиса как список реальных числовых Telegram ID через запятую. Первый ID определяет владельца с правом назначать и отзывать роли администраторов; последующие ID имеют фиксированную административную роль. Не переставляйте ID без необходимости: порядок влияет на определение владельца. Администраторы, назначенные владельцем через панель, хранятся отдельно в `metki_profiles.is_admin`; очистка переменной не отзывает эти роли автоматически.

Панель включает точные счётчики, обработку обращений, модерацию жалоб с причиной, скрытие и восстановление меток, профили пользователей, предупреждения и ограничения с подтверждением, мягкое удаление сообщений чата, глобальные настройки приложения и журнал административных действий. Схема базы обновляется миграциями Supabase \`metki_admin_panel\` и \`metki_report_reasons\`. Новые административные таблицы защищены RLS; прямого доступа ролям \`anon\` и \`authenticated\` нет, сервер работает с закрытым ключом Supabase.

Системные ограничения применяются на сервере: режим обслуживания, публикация меток, чат и обратная связь не обходятся изменением интерфейса. Административные действия записываются в \`metki_admin_audit\`; санкции пользователям дополнительно фиксируются в \`metki_user_moderation\`.
