-- Store the terms version and acceptance time on each pending Stars order.
alter table public.ufc_forecast_purchases
  add column if not exists terms_accepted_at timestamptz;
alter table public.ufc_forecast_purchases
  add column if not exists terms_version text;
notify pgrst, 'reload schema';
