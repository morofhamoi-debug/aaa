-- ROUND: Telegram Stars forecast sales (additive migration).
-- Apply after the base UFC schema. Safe to run once; IF NOT EXISTS guards keep it repeatable.
begin;

alter table public.ufc_forecasts
  add column if not exists price_stars integer not null default 0,
  add column if not exists winner_fighter_id uuid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname='ufc_forecasts_price_stars_check' and conrelid='public.ufc_forecasts'::regclass) then
    alter table public.ufc_forecasts
      add constraint ufc_forecasts_price_stars_check check (price_stars between 0 and 100000);
  end if;
  if not exists (select 1 from pg_constraint where conname='ufc_forecasts_winner_fighter_id_fkey' and conrelid='public.ufc_forecasts'::regclass) then
    alter table public.ufc_forecasts
      add constraint ufc_forecasts_winner_fighter_id_fkey
      foreign key (winner_fighter_id) references public.ufc_fighters(id) on delete restrict;
  end if;
end $$;

create index if not exists ufc_forecasts_winner_fighter_idx
  on public.ufc_forecasts(winner_fighter_id);

create table if not exists public.ufc_forecast_purchases (
  id uuid primary key default gen_random_uuid(),
  invoice_payload text not null unique,
  forecast_id uuid references public.ufc_forecasts(id) on delete set null,
  forecast_title_snapshot text not null,
  buyer_telegram_id bigint not null references public.ufc_users(telegram_id) on delete restrict,
  stars_amount integer not null check (stars_amount > 0),
  currency text not null default 'XTR' check (currency = 'XTR'),
  status text not null default 'pending' check (status in ('pending','paid','refunded','expired')),
  telegram_payment_charge_id text unique,
  provider_payment_charge_id text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 minutes'),
  paid_at timestamptz,
  refunded_at timestamptz,
  updated_at timestamptz not null default now()
);

create unique index if not exists ufc_forecast_purchases_active_unique
  on public.ufc_forecast_purchases(forecast_id,buyer_telegram_id)
  where forecast_id is not null and status in ('pending','paid');
create index if not exists ufc_forecast_purchases_buyer_idx
  on public.ufc_forecast_purchases(buyer_telegram_id,paid_at desc);
create index if not exists ufc_forecast_purchases_forecast_idx
  on public.ufc_forecast_purchases(forecast_id,status);

alter table public.ufc_forecast_purchases enable row level security;
drop policy if exists ufc_forecast_purchases_service_role_all on public.ufc_forecast_purchases;
create policy ufc_forecast_purchases_service_role_all
  on public.ufc_forecast_purchases for all to service_role
  using (true) with check (true);
revoke all on public.ufc_forecast_purchases from anon, authenticated;
grant select,insert,update,delete on public.ufc_forecast_purchases to service_role;

create or replace function public.ufc_validate_forecast_winner()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.winner_fighter_id is not null and not exists (
    select 1 from public.ufc_fights f
    where f.id = new.fight_id
      and new.winner_fighter_id in (f.red_fighter_id, f.blue_fighter_id)
  ) then
    raise exception 'Forecast winner must be one of the fighters in the selected fight';
  end if;
  return new;
end;
$$;
drop trigger if exists ufc_forecast_winner_match on public.ufc_forecasts;
create trigger ufc_forecast_winner_match
before insert or update of fight_id,winner_fighter_id on public.ufc_forecasts
for each row execute function public.ufc_validate_forecast_winner();

create or replace function public.ufc_guard_published_forecast()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.status = 'published' then
      raise exception 'Published forecasts cannot be deleted; archive them first';
    end if;
    return old;
  end if;
  if old.status = 'published' then
    if new.fight_id is distinct from old.fight_id
      or new.title is distinct from old.title
      or new.prediction is distinct from old.prediction
      or new.method is distinct from old.method
      or new.confidence is distinct from old.confidence
      or new.price_rub is distinct from old.price_rub
      or new.price_stars is distinct from old.price_stars
      or new.winner_fighter_id is distinct from old.winner_fighter_id
      or new.teaser is distinct from old.teaser
      or new.analysis is distinct from old.analysis then
      raise exception 'Published forecast content is immutable';
    end if;
    if old.result_status <> 'pending' and new.result_status is distinct from old.result_status then
      raise exception 'A recorded forecast result cannot be changed';
    end if;
    if old.result_status = 'pending' and new.result_status <> 'pending' then
      new.result_recorded_at := now();
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists ufc_forecast_immutability on public.ufc_forecasts;
create trigger ufc_forecast_immutability
before update or delete on public.ufc_forecasts
for each row execute function public.ufc_guard_published_forecast();

revoke all on function public.ufc_guard_published_forecast() from public, anon, authenticated;
revoke all on function public.ufc_validate_forecast_winner() from public, anon, authenticated;

notify pgrst, 'reload schema';
commit;
