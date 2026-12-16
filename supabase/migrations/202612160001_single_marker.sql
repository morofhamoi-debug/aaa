-- Единственный формат метки: координаты + описание. Категорий и дополнительных типов нет.
create extension if not exists pgcrypto;

create table if not exists public.metki_profiles (
  telegram_id bigint primary key,
  username text,
  first_name text not null,
  last_name text,
  photo_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.metki_events (
  id uuid primary key default gen_random_uuid(),
  author_telegram_id bigint not null references public.metki_profiles(telegram_id) on delete cascade,
  description text not null,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '3 hours',
  status text not null default 'active' check (status in ('active','hidden','expired')),
  constraint metki_events_description_length check (char_length(btrim(description)) between 1 and 500)
);

alter table public.metki_events drop column if exists category;
alter table public.metki_events drop constraint if exists metki_events_description_check;
alter table public.metki_events drop constraint if exists metki_events_description_length;
alter table public.metki_events add constraint metki_events_description_length check (char_length(btrim(description)) between 1 and 500);
alter table public.metki_profiles enable row level security;
alter table public.metki_events enable row level security;
revoke all on public.metki_profiles, public.metki_events from anon, authenticated;
grant all on public.metki_profiles, public.metki_events to service_role;
create index if not exists metki_events_active_created_idx on public.metki_events(status, created_at desc);
create index if not exists metki_events_expiry_idx on public.metki_events(expires_at);
