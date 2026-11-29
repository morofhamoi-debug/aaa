-- ROUND / UFC Analytics schema.
-- This is additive: it does not drop, rename, or modify any existing market_* NFT objects.
create extension if not exists pgcrypto;

create table if not exists public.ufc_users (
  telegram_id bigint primary key,
  username text,
  first_name text not null,
  last_name text,
  photo_url text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create table if not exists public.ufc_tournaments (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 2 and 140),
  slug text not null unique,
  event_date timestamptz not null,
  venue text,
  location text,
  poster_url text,
  poster_path text,
  description text,
  status text not null default 'draft' check (status in ('draft','published','finished','archived')),
  created_by bigint references public.ufc_users(telegram_id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.ufc_fighters (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (char_length(btrim(full_name)) between 2 and 100),
  nickname text,
  photo_url text,
  photo_path text,
  height_cm integer check (height_cm is null or height_cm between 120 and 230),
  weight_kg numeric(5,2) check (weight_kg is null or weight_kg between 30 and 200),
  age_years integer check (age_years is null or age_years between 18 and 60),
  reach_cm integer check (reach_cm is null or reach_cm between 120 and 250),
  stance text,
  wins integer not null default 0 check (wins >= 0),
  losses integer not null default 0 check (losses >= 0),
  draws integer not null default 0 check (draws >= 0),
  ko_wins integer not null default 0 check (ko_wins >= 0),
  submission_wins integer not null default 0 check (submission_wins >= 0),
  nationality text,
  city text,
  weight_class text,
  organization text,
  bio text,
  extra_info text check (extra_info is null or char_length(extra_info) <= 4000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Safe additive upgrade for databases created from earlier setup.sql versions.
alter table public.ufc_fighters
  add column if not exists ko_wins integer not null default 0,
  add column if not exists submission_wins integer not null default 0,
  add column if not exists city text,
  add column if not exists weight_class text,
  add column if not exists organization text,
  add column if not exists extra_info text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname='ufc_fighters_ko_wins_nonnegative' and conrelid='public.ufc_fighters'::regclass) then
    alter table public.ufc_fighters add constraint ufc_fighters_ko_wins_nonnegative check (ko_wins >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname='ufc_fighters_submission_wins_nonnegative' and conrelid='public.ufc_fighters'::regclass) then
    alter table public.ufc_fighters add constraint ufc_fighters_submission_wins_nonnegative check (submission_wins >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname='ufc_fighters_finish_methods_lte_wins' and conrelid='public.ufc_fighters'::regclass) then
    alter table public.ufc_fighters add constraint ufc_fighters_finish_methods_lte_wins check (ko_wins + submission_wins <= wins);
  end if;
  if not exists (select 1 from pg_constraint where conname='ufc_fighters_extra_info_length' and conrelid='public.ufc_fighters'::regclass) then
    alter table public.ufc_fighters add constraint ufc_fighters_extra_info_length check (extra_info is null or char_length(extra_info) <= 4000);
  end if;
end $$;

create index if not exists ufc_fighters_name_idx on public.ufc_fighters (lower(full_name));
create index if not exists ufc_fighters_weight_class_idx on public.ufc_fighters (weight_class);
create index if not exists ufc_fighters_organization_idx on public.ufc_fighters (lower(organization));

create table if not exists public.ufc_fights (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.ufc_tournaments(id) on delete cascade,
  red_fighter_id uuid not null references public.ufc_fighters(id) on delete restrict,
  blue_fighter_id uuid not null references public.ufc_fighters(id) on delete restrict,
  card_order integer not null default 1 check (card_order > 0),
  is_main_event boolean not null default false,
  weight_class text,
  rounds integer not null default 3 check (rounds in (3,5)),
  status text not null default 'scheduled' check (status in ('scheduled','live','completed','cancelled')),
  result_text text,
  result_recorded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ufc_fight_distinct_fighters check (red_fighter_id <> blue_fighter_id),
  constraint ufc_fight_card_order_unique unique (tournament_id, card_order)
);
create index if not exists ufc_fights_tournament_idx on public.ufc_fights (tournament_id, card_order);
create index if not exists ufc_fights_red_fighter_idx on public.ufc_fights (red_fighter_id);
create index if not exists ufc_fights_blue_fighter_idx on public.ufc_fights (blue_fighter_id);

create table if not exists public.ufc_forecasts (
  id uuid primary key default gen_random_uuid(),
  fight_id uuid not null references public.ufc_fights(id) on delete restrict,
  title text not null check (char_length(btrim(title)) between 2 and 140),
  prediction text not null check (char_length(btrim(prediction)) between 2 and 300),
  method text,
  confidence integer check (confidence is null or confidence between 1 and 10),
  price_rub numeric(10,2) not null default 0 check (price_rub >= 0),
  teaser text,
  analysis text not null default '',
  status text not null default 'draft' check (status in ('draft','published','archived')),
  result_status text not null default 'pending' check (result_status in ('pending','win','loss','void')),
  published_at timestamptz,
  result_recorded_at timestamptz,
  created_by bigint references public.ufc_users(telegram_id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ufc_forecasts_fight_idx on public.ufc_forecasts (fight_id, status, created_at desc);
create index if not exists ufc_forecasts_created_by_idx on public.ufc_forecasts (created_by);

create table if not exists public.ufc_admin_audit (
  id bigint generated always as identity primary key,
  actor_telegram_id bigint,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists ufc_admin_audit_created_idx on public.ufc_admin_audit (created_at desc);
create index if not exists ufc_tournaments_created_by_idx on public.ufc_tournaments (created_by);

-- Published forecast text and metadata are immutable. The result may be set once.
create or replace function public.ufc_guard_published_forecast()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.status = 'published' then
      raise exception 'Published forecasts cannot be deleted; archive them instead';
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

-- Private server access only. The Render service uses the server-side service-role key.
-- Explicit service_role policies keep the API boundary clear; no client-role policies exist.
drop policy if exists ufc_users_service_role_all on public.ufc_users;
create policy ufc_users_service_role_all on public.ufc_users
  for all to service_role using (true) with check (true);

drop policy if exists ufc_tournaments_service_role_all on public.ufc_tournaments;
create policy ufc_tournaments_service_role_all on public.ufc_tournaments
  for all to service_role using (true) with check (true);

drop policy if exists ufc_fighters_service_role_all on public.ufc_fighters;
create policy ufc_fighters_service_role_all on public.ufc_fighters
  for all to service_role using (true) with check (true);

drop policy if exists ufc_fights_service_role_all on public.ufc_fights;
create policy ufc_fights_service_role_all on public.ufc_fights
  for all to service_role using (true) with check (true);

drop policy if exists ufc_forecasts_service_role_all on public.ufc_forecasts;
create policy ufc_forecasts_service_role_all on public.ufc_forecasts
  for all to service_role using (true) with check (true);

drop policy if exists ufc_admin_audit_service_role_all on public.ufc_admin_audit;
create policy ufc_admin_audit_service_role_all on public.ufc_admin_audit
  for all to service_role using (true) with check (true);

alter table public.ufc_users enable row level security;
alter table public.ufc_tournaments enable row level security;
alter table public.ufc_fighters enable row level security;
alter table public.ufc_fights enable row level security;
alter table public.ufc_forecasts enable row level security;
alter table public.ufc_admin_audit enable row level security;

revoke all on public.ufc_users, public.ufc_tournaments, public.ufc_fighters,
  public.ufc_fights, public.ufc_forecasts, public.ufc_admin_audit
  from anon, authenticated;
grant select, insert, update, delete on public.ufc_users, public.ufc_tournaments,
  public.ufc_fighters, public.ufc_fights, public.ufc_forecasts, public.ufc_admin_audit
  to service_role;
grant usage, select on sequence public.ufc_admin_audit_id_seq to service_role;
revoke all on function public.ufc_guard_published_forecast() from public, anon, authenticated;
