-- Align chat storage with the server API while preserving any legacy messages.
create extension if not exists pgcrypto;

create table if not exists public.metki_chat_messages (
  id uuid primary key default gen_random_uuid(),
  author_telegram_id bigint not null references public.metki_profiles(telegram_id) on delete cascade,
  author_name text not null,
  author_username text,
  author_photo_url text,
  message text not null,
  created_at timestamptz not null default now()
);

alter table public.metki_chat_messages
  add column if not exists author_name text,
  add column if not exists author_username text,
  add column if not exists author_photo_url text,
  add column if not exists message text;

-- Older deployments stored message text in the "body" column.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'metki_chat_messages'
      and column_name = 'body'
  ) then
    execute 'update public.metki_chat_messages
      set message = coalesce(nullif(message, ''''), body)
      where message is null or message = ''''';
    execute 'alter table public.metki_chat_messages alter column body drop not null';
  end if;
end $$;

update public.metki_chat_messages m
set author_name = coalesce(nullif(m.author_name, ''), nullif(p.first_name, ''), 'Пользователь'),
    author_username = coalesce(m.author_username, p.username),
    author_photo_url = coalesce(m.author_photo_url, p.photo_url)
from public.metki_profiles p
where p.telegram_id = m.author_telegram_id
  and (m.author_name is null or m.author_name = '');

update public.metki_chat_messages
set author_name = 'Пользователь'
where author_name is null or author_name = '';

update public.metki_chat_messages
set message = '[Сообщение недоступно]'
where message is null or message = '';

alter table public.metki_chat_messages
  alter column author_name set not null,
  alter column message set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'metki_chat_message_length'
      and conrelid = 'public.metki_chat_messages'::regclass
  ) then
    alter table public.metki_chat_messages
      add constraint metki_chat_message_length
      check (char_length(btrim(message)) between 1 and 1000);
  end if;
end $$;

create index if not exists metki_chat_messages_created_at_idx
  on public.metki_chat_messages (created_at desc);

alter table public.metki_chat_messages enable row level security;
revoke all on public.metki_chat_messages from anon, authenticated;
grant select, insert on public.metki_chat_messages to service_role;
