-- TAPEX isolated schema. Additive only: does not alter NFT/UFC tables.
create table if not exists public.tapex_players (
  telegram_id bigint primary key,
  username text,
  first_name text not null default 'Player',
  photo_url text,
  balance bigint not null default 0 check (balance >= 0),
  total_taps bigint not null default 0 check (total_taps >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.tapex_daily_stats (
  telegram_id bigint not null references public.tapex_players(telegram_id) on delete cascade,
  stat_date date not null default current_date,
  taps integer not null default 0 check (taps >= 0),
  primary key (telegram_id, stat_date)
);
create table if not exists public.tapex_ledger (
  id bigint generated always as identity primary key,
  telegram_id bigint not null references public.tapex_players(telegram_id) on delete cascade,
  event_type text not null check (event_type in ('tap','daily_bonus','task','admin_adjustment')),
  amount bigint not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.tapex_players enable row level security;
alter table public.tapex_daily_stats enable row level security;
alter table public.tapex_ledger enable row level security;
revoke all on public.tapex_players, public.tapex_daily_stats, public.tapex_ledger from anon, authenticated;
grant all on public.tapex_players, public.tapex_daily_stats, public.tapex_ledger to service_role;

create or replace function public.tapex_register_player(
  p_telegram_id bigint, p_username text, p_first_name text, p_photo_url text
) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v_player public.tapex_players;
begin
  if p_telegram_id is null or p_telegram_id <= 0 then raise exception 'INVALID_TELEGRAM_ID'; end if;
  insert into public.tapex_players(telegram_id, username, first_name, photo_url)
  values (p_telegram_id, nullif(left(p_username, 64), ''), coalesce(nullif(left(p_first_name, 80), ''), 'Player'), nullif(left(p_photo_url, 500), ''))
  on conflict (telegram_id) do update set
    username = excluded.username,
    first_name = excluded.first_name,
    photo_url = coalesce(excluded.photo_url, tapex_players.photo_url),
    updated_at = now()
  returning * into v_player;
  return to_jsonb(v_player);
end;
$$;

create or replace function public.tapex_add_taps(p_telegram_id bigint, p_taps integer)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v_player public.tapex_players; v_used integer; v_add integer;
begin
  if p_taps is null or p_taps < 1 or p_taps > 25 then raise exception 'INVALID_TAP_BATCH'; end if;
  insert into public.tapex_daily_stats(telegram_id, stat_date) values (p_telegram_id, current_date)
  on conflict do nothing;
  select taps into v_used from public.tapex_daily_stats where telegram_id = p_telegram_id and stat_date = current_date for update;
  v_add := least(p_taps, greatest(0, 5000 - v_used));
  if v_add > 0 then
    update public.tapex_players set balance = balance + v_add, total_taps = total_taps + v_add, updated_at = now()
      where telegram_id = p_telegram_id returning * into v_player;
    update public.tapex_daily_stats set taps = taps + v_add where telegram_id = p_telegram_id and stat_date = current_date;
    insert into public.tapex_ledger(telegram_id, event_type, amount, details)
      values (p_telegram_id, 'tap', v_add, jsonb_build_object('daily_limit', 5000));
  else
    select * into v_player from public.tapex_players where telegram_id = p_telegram_id;
  end if;
  return jsonb_build_object('player', to_jsonb(v_player), 'accepted_taps', v_add, 'daily_used', v_used + v_add, 'daily_limit', 5000);
end;
$$;
revoke all on function public.tapex_register_player(bigint,text,text,text) from public, anon, authenticated;
revoke all on function public.tapex_add_taps(bigint,integer) from public, anon, authenticated;
grant execute on function public.tapex_register_player(bigint,text,text,text) to service_role;
grant execute on function public.tapex_add_taps(bigint,integer) to service_role;
