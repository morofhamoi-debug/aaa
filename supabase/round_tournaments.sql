-- ROUND tournament schema
-- Applied to Supabase project jdcypiuvykyfqfyllsji.
-- Server accesses these tables with SUPABASE_SERVICE_ROLE_KEY only.

begin;

create table if not exists public.ufc_tournaments (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 2 and 140),
  slug text not null unique,
  event_date timestamptz not null,
  venue text,
  location text,
  poster_url text,
  poster_path text,
  description text check (description is null or char_length(description) <= 3000),
  status text not null default 'draft' check (status in ('draft','published','finished','archived')),
  created_by bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.ufc_fights (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.ufc_tournaments(id) on delete cascade,
  card_order integer not null default 1 check (card_order between 1 and 99),
  is_main_event boolean not null default false,
  weight_class text,
  rounds integer not null default 3 check (rounds in (3,5)),
  status text not null default 'scheduled' check (status in ('scheduled','live','completed','cancelled')),
  result_text text check (result_text is null or char_length(result_text) <= 240),
  red_fighter_id uuid not null references public.ufc_fighters(id) on delete restrict,
  blue_fighter_id uuid not null references public.ufc_fighters(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ufc_fights_distinct_fighters check (red_fighter_id <> blue_fighter_id)
);

create table if not exists public.ufc_forecasts (
  id uuid primary key default gen_random_uuid(),
  fight_id uuid not null references public.ufc_fights(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 2 and 140),
  prediction text not null check (char_length(btrim(prediction)) between 2 and 300),
  method text,
  confidence integer check (confidence is null or confidence between 1 and 10),
  price_rub numeric(12,2) not null default 0 check (price_rub between 0 and 100000),
  teaser text check (teaser is null or char_length(teaser) <= 1000),
  analysis text not null check (char_length(btrim(analysis)) >= 10),
  status text not null default 'draft' check (status in ('draft','published')),
  result_status text not null default 'pending' check (result_status in ('pending','win','loss','void')),
  published_at timestamptz,
  created_by bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.ufc_admin_audit (
  id uuid primary key default gen_random_uuid(),
  actor_telegram_id bigint not null,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists ufc_tournaments_event_date_idx on public.ufc_tournaments(event_date);
create index if not exists ufc_tournaments_status_date_idx on public.ufc_tournaments(status,event_date);
create index if not exists ufc_fights_tournament_order_idx on public.ufc_fights(tournament_id,card_order);
create index if not exists ufc_fights_red_fighter_idx on public.ufc_fights(red_fighter_id);
create index if not exists ufc_fights_blue_fighter_idx on public.ufc_fights(blue_fighter_id);
create index if not exists ufc_forecasts_fight_status_idx on public.ufc_forecasts(fight_id,status,published_at desc);
create index if not exists ufc_forecasts_created_idx on public.ufc_forecasts(created_at desc);
create index if not exists ufc_admin_audit_created_idx on public.ufc_admin_audit(created_at desc);

alter table public.ufc_tournaments enable row level security;
alter table public.ufc_fights enable row level security;
alter table public.ufc_forecasts enable row level security;
alter table public.ufc_admin_audit enable row level security;

drop policy if exists ufc_tournaments_service_role_all on public.ufc_tournaments;
create policy ufc_tournaments_service_role_all on public.ufc_tournaments for all to service_role using (true) with check (true);
drop policy if exists ufc_fights_service_role_all on public.ufc_fights;
create policy ufc_fights_service_role_all on public.ufc_fights for all to service_role using (true) with check (true);
drop policy if exists ufc_forecasts_service_role_all on public.ufc_forecasts;
create policy ufc_forecasts_service_role_all on public.ufc_forecasts for all to service_role using (true) with check (true);
drop policy if exists ufc_admin_audit_service_role_all on public.ufc_admin_audit;
create policy ufc_admin_audit_service_role_all on public.ufc_admin_audit for all to service_role using (true) with check (true);

grant select, insert, update, delete on public.ufc_tournaments, public.ufc_fights, public.ufc_forecasts, public.ufc_admin_audit to service_role;
notify pgrst, 'reload schema';

commit;
