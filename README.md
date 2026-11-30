# ROUND — UFC Analytics Telegram Mini App

ROUND is a mobile-first Telegram Mini App for UFC tournament cards, fighter profiles, side-by-side statistics, and independent editorial fight analysis.

The project is designed for:
- **Render Web Service** — Node.js application server and API.
- **Supabase** — PostgreSQL database and Storage for fighter portraits and tournament posters.
- **Telegram Mini Apps** — user identity via signed `initData`; no email/password login.

The visual system uses a restrained black-and-red palette, a responsive fighter roster, inline SVG navigation, grouped profile forms, and dedicated fighter detail pages.

## Implemented

- Upcoming UFC tournament list.
- Owner-only admin panel (default Telegram owner ID: `7800810111`).
- Create, edit, publish, finish, and archive tournaments.
- Upload a tournament poster.
- Add fighter profiles and all their characteristics first in the dedicated **Бойцы** section.
- Create a tournament from the **Турниры** section.
- After saving a tournament, add its fight card by selecting two existing fighter profiles from the shared database. The fight wizard does not create or edit fighter profiles.
- Upload transparent PNG/WebP fighter cutouts (JPEG is also supported).
- Public fighter directory with pagination, search by name, nickname, country, city, organization, and weight class.
- Dedicated fighter profiles with record, KO/TKO wins, submission wins, physical metrics, biography, and extra details.
- Owner-only create, edit, and delete. Deletion is blocked when a fighter is already referenced by a tournament fight, protecting historical fight cards.
- Structured fighter form split into personal details, physical data, record, and biography/additional information.
- Fighter photos uploaded to Supabase Storage through the authenticated server; old photos are cleaned up when replaced or when an unused profile is deleted.
- Legacy multiline fighter entry is retained for compatibility with older data and server-side requests. Paste format (legacy), in this fixed order:
  1. Full name
  2. Height (cm)
  3. Weight (kg)
  4. Age
  5. Reach (cm)
  6. Stance
  7. Wins
  8. Losses
  9. Draws

  Example:
  ```text
  Rahman Abdulaizov
  172
  66
  28
  178
  Orthodox
  14
  3
  0
  ```

  Reach and stance may be left blank. The app checks numeric ranges before saving.
- Fight detail page with two fighters displayed side-by-side and symmetric statistic comparison.
- Forecasts select the predicted winner from the two actual fighters in the fight card; arbitrary text entry is not used for the winner.
- Forecasts support integer Telegram Stars prices, blurred public previews, server-side purchase checks, and permanent access for confirmed buyers.
- User purchase history, purchase journal in the admin panel, and refund route through Telegram Stars.
- Tournament, fight, and forecast deletion. Objects with paid forecasts are archived instead of physically erased so buyers retain access.
- Published forecast content cannot be silently edited. The result can be recorded only once as WIN, LOSS, or VOID and is written to the admin audit log.
- Public pages only show safe forecast metadata. Winner and analysis fields are sent only after free access or confirmed purchase.

## Database

The connected Supabase project already has the additive UFC schema applied:

- Project name: `Нфт`
- Project reference: `jdcypiuvykyfqfyllsji`
- Region: `eu-west-1`
- API URL: `https://jdcypiuvykyfqfyllsji.supabase.co`

ROUND tables:
- `ufc_users`
- `ufc_tournaments`
- `ufc_fighters`
- `ufc_fights`
- `ufc_forecasts`
- `ufc_forecast_purchases`
- `ufc_admin_audit`

Existing `market_*` NFT tables and rows were not modified.

The UFC tables have RLS enabled, no direct privileges for `anon` or `authenticated`, and server-side access for the Supabase service role. The Supabase `sb_secret_...` key is preferred; the legacy `service_role` JWT is also supported. Put either one only in Render environment variables. Never put it in `public/`, commit it to GitHub, or send it in chat. The server sends new `sb_secret_...` keys in the `apikey` header only, while retaining the legacy JWT header for older keys.

The full database setup SQL is in `supabase/setup.sql`. Incremental migrations for Telegram Stars purchases and the forecast result timestamp are in `supabase/migrations/`. The app creates the public-read Storage bucket `ufc-media` on the first successful admin image upload. Uploads themselves are accepted only from the verified owner session.

## Render deployment

Connect `morofhamoi-debug/aaa` to a new **Web Service** in Render.

| Setting | Value |
|---|---|
| Runtime | Node |
| Build command | `npm install` |
| Start command | `npm start` |
| Health check path | `/api/health` |
| Node version | 22 |

The repository includes `render.yaml` with these settings. Add the following environment variables in Render:

| Variable | Value |
|---|---|
| `SUPABASE_URL` | `https://jdcypiuvykyfqfyllsji.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | The new server-side Secret key (`sb_secret_...`) or legacy `service_role` JWT from Supabase Settings → API Keys. Do not use the publishable or anon key. |
| `TELEGRAM_BOT_TOKEN` | The bot token from BotFather. Add it directly to Render, not to this repository or chat. |
| `TELEGRAM_BOT_USERNAME` | Bot username without `@` |
| `ADMIN_TELEGRAM_IDS` | `7800810111` |
| `PAYMENTS_ENABLED` | Keep `false` until an eligible adult/legal entity has reviewed and taken responsibility for paid sales. |
| `TELEGRAM_WEBHOOK_SECRET` | Random secret of at least 32 characters. Keep private in Render. |

After deployment, open `https://YOUR-RENDER-SERVICE.onrender.com/api/health`. It should return `ok: true`, `databaseConfigured: true`, and `telegramConfigured: true`.

## Connect Telegram

1. Deploy the Render Web Service and copy its HTTPS address.
2. Open BotFather and select the bot whose token is stored in `TELEGRAM_BOT_TOKEN`.
3. Configure the bot's Main Mini App / Menu Button URL to the Render HTTPS address.
4. Launch the Mini App from that Telegram bot.

The frontend sends the raw `Telegram.WebApp.initData` to the server. The server verifies Telegram's HMAC-SHA256 signature and timestamp before accepting the user identity or owner actions. It does not trust `initDataUnsafe` or a client-supplied Telegram ID.

## Mandatory Telegram channel subscription

The Mini App requires an active subscription to **@khamoi** before it opens the ROUND interface. The first screen shows a subscribe button and a manual **«Я подписался — проверить»** action. Telegram membership is checked with Bot API `getChatMember`; the server also blocks all data and admin API routes for users who are not subscribed.

Add the same bot whose token is stored in `TELEGRAM_BOT_TOKEN` to **@khamoi** and promote it to a channel administrator. This is required because Telegram only guarantees `getChatMember` checks for other users when the bot is an administrator. No posting or delete permissions are needed for this check.

The channel defaults to `@khamoi`. It can be changed through the Render variable `REQUIRED_TELEGRAM_CHANNEL`. No Supabase schema changes are required.

## Local development

Requires Node.js 22+.

1. Copy `.env.example` to `.env`.
2. Fill `SUPABASE_SERVICE_ROLE_KEY` and `TELEGRAM_BOT_TOKEN` locally.
3. Run `npm install`.
4. Run `npm start`.
5. Open `http://localhost:10000`.

Real Telegram authentication and owner actions require launching the app from Telegram with a valid `initData`.

Run syntax checks with `npm run check` and unit tests with `npm test`.

## Important product boundary

ROUND is a sports-information and editorial-analysis platform, **not a bookmaker**. It does not accept bets, calculate betting odds, receive deposits, or promise winning outcomes.

The code includes Telegram Stars invoices, server-side `pre_checkout_query` / `successful_payment` verification, atomic order locking against duplicate payments, purchase entitlements, recorded terms acceptance, payment-support commands, and a refund route. The feature flag is deliberately `PAYMENTS_ENABLED=false` by default, and the Render blueprint keeps it disabled. Do not activate payment collection until an eligible adult/legal entity has reviewed and taken responsibility for the business, customer support, refunds, and applicable laws and platform requirements. The interface remains in preview/locked mode while this flag is off.


## Forecast payment API

- `GET /api/forecasts/:id` — public-safe locked preview, or full content for free forecasts and verified paid buyers.
- `POST /api/forecasts/:id/invoice` — create a Telegram Stars invoice; requires verified Telegram identity and `PAYMENTS_ENABLED=true`.
- `GET /api/my-forecasts` — verified user's paid forecasts.
- `POST /api/telegram/webhook` — Telegram webhook with `pre_checkout_query` and `successful_payment` validation.
- `GET /api/admin/purchases` — owner-only payment journal.
- `POST /api/admin/purchases/:id/refund` — owner-only Telegram Stars refund.

## Fighter profile API

- `GET /api/fighters?limit=250&offset=0&q=...` — public paginated directory/search.
- `GET /api/fighters/:id` — public fighter profile.
- `POST /api/admin/fighters` — create (owner only).
- `PATCH /api/admin/fighters/:id` — update (owner only).
- `DELETE /api/admin/fighters/:id` — delete an unused fighter (owner only); returns HTTP 409 when the fighter is linked to a fight.

The owner identity is always derived from Telegram's signed `initData`; the API does not accept a client-supplied Telegram ID as proof of ownership. Image uploads are handled by the server, not directly by the browser with a secret key.
