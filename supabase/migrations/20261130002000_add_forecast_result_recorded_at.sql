-- ROUND forecast result timestamp used by the immutability trigger.
alter table public.ufc_forecasts
  add column if not exists result_recorded_at timestamptz;
notify pgrst, 'reload schema';
