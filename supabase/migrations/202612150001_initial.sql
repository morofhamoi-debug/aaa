-- МЕТКИ: базовая схема. Публичные пользовательские сообщения и события.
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
  category text not null check (category in ('incident','hazard','closure','traffic')),
  description text not null check (char_length(description) between 1 and 240),
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '3 hours',
  status text not null default 'active' check (status in ('active','hidden','expired'))
);
create index if not exists metki_events_active_created_idx on public.metki_events(status, created_at desc);
create index if not exists metki_events_expiry_idx on public.metki_events(expires_at);

create table if not exists public.metki_chat_messages (
  id uuid primary key default gen_random_uuid(),
  author_telegram_id bigint not null references public.metki_profiles(telegram_id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists metki_chat_created_idx on public.metki_chat_messages(created_at desc);

create table if not exists public.metki_event_feedback (
  event_id uuid not null references public.metki_events(id) on delete cascade,
  telegram_id bigint not null references public.metki_profiles(telegram_id) on delete cascade,
  vote text not null check (vote in ('confirm','outdated','incorrect')),
  created_at timestamptz not null default now(),
  primary key(event_id, telegram_id)
);

alter table public.metki_profiles enable row level security;
alter table public.metki_events enable row level security;
alter table public.metki_chat_messages enable row level security;
alter table public.metki_event_feedback enable row level security;
-- No direct anon/authenticated policies: access goes through a server that verifies Telegram initData.
revoke all on public.metki_profiles, public.metki_events, public.metki_chat_messages, public.metki_event_feedback from anon, authenticated;
