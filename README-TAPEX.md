# TAPEX

Telegram tap-to-earn Mini App prototype.

## Stack
- Node.js 22 HTTP server
- Telegram Mini Apps initData validation
- Supabase Postgres (isolated `tapex_*` tables)
- Render web service

## Setup
1. Run `supabase/tapex.sql` in the Supabase SQL Editor for project `Нфт`.
2. Configure Render environment variables:
   - `TELEGRAM_BOT_TOKEN`: token from BotFather
   - `SUPABASE_URL`: project URL
   - `SUPABASE_SERVICE_ROLE_KEY`: service-role secret (server only; never put in frontend)
3. Set the Telegram bot menu button / Web App URL to the Render service URL.
4. Deploy the `main` branch.

The app deliberately does not mint or promise a cryptocurrency. TPX is an in-game prototype balance only. Token launch requires separate tokenomics, security review, legal review and a funded mainnet deployment.

Daily limit: 5,000 taps per Telegram account. Each server-accepted tap credits one in-game TPX.
