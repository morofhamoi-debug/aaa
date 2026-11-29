-- Reserve a pending Stars order when Telegram asks for pre-checkout confirmation.
-- This prevents one reusable invoice payload from charging the same buyer more than once.
alter table public.ufc_forecast_purchases
  drop constraint if exists ufc_forecast_purchases_status_check;

alter table public.ufc_forecast_purchases
  add constraint ufc_forecast_purchases_status_check
  check (status in ('pending','checkout','paid','refunded','expired'));

drop index if exists public.ufc_forecast_purchases_active_unique;
create unique index ufc_forecast_purchases_active_unique
  on public.ufc_forecast_purchases(forecast_id,buyer_telegram_id)
  where forecast_id is not null and status in ('pending','checkout','paid');

notify pgrst, 'reload schema';
