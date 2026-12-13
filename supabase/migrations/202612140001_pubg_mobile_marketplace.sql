-- PUBG Mobile marketplace. Run once in the Supabase SQL Editor.
-- The service_role key stays on the server and is never sent to the browser.

create table if not exists public.pubg_profiles (
  telegram_id bigint primary key,
  username text,
  first_name text not null default 'Игрок',
  rating numeric(3,2) not null default 0 check (rating >= 0 and rating <= 5),
  rating_count integer not null default 0 check (rating_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.pubg_offers (
  id uuid primary key default gen_random_uuid(),
  seller_id bigint not null references public.pubg_profiles(telegram_id) on delete cascade,
  category text not null check (category in ('popularity', 'rank', 'services')),
  title text not null check (char_length(title) between 5 and 70),
  quantity integer not null check (quantity between 1 and 1000000),
  price_rub integer not null check (price_rub between 1 and 1000000),
  description text not null check (char_length(description) between 15 and 700),
  delivery_minutes integer not null default 60 check (delivery_minutes between 1 and 10080),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists pubg_offers_active_created_idx
  on public.pubg_offers (is_active, created_at desc);
create index if not exists pubg_offers_seller_idx
  on public.pubg_offers (seller_id, created_at desc);

create table if not exists public.pubg_orders (
  id uuid primary key default gen_random_uuid(),
  offer_id uuid not null references public.pubg_offers(id) on delete restrict,
  buyer_id bigint not null references public.pubg_profiles(telegram_id) on delete restrict,
  seller_id bigint not null references public.pubg_profiles(telegram_id) on delete restrict,
  title text not null,
  quantity integer not null,
  price_rub integer not null,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'delivered', 'completed', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (buyer_id <> seller_id)
);

create index if not exists pubg_orders_buyer_created_idx
  on public.pubg_orders (buyer_id, created_at desc);
create index if not exists pubg_orders_seller_created_idx
  on public.pubg_orders (seller_id, created_at desc);

create table if not exists public.pubg_reviews (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.pubg_orders(id) on delete restrict,
  offer_id uuid not null references public.pubg_offers(id) on delete restrict,
  buyer_id bigint not null references public.pubg_profiles(telegram_id) on delete restrict,
  seller_id bigint not null references public.pubg_profiles(telegram_id) on delete restrict,
  rating smallint not null check (rating between 1 and 5),
  comment text not null default '' check (char_length(comment) <= 500),
  created_at timestamptz not null default now()
);

create index if not exists pubg_reviews_offer_created_idx
  on public.pubg_reviews (offer_id, created_at desc);
create index if not exists pubg_reviews_seller_created_idx
  on public.pubg_reviews (seller_id, created_at desc);

alter table public.pubg_profiles enable row level security;
alter table public.pubg_offers enable row level security;
alter table public.pubg_orders enable row level security;
alter table public.pubg_reviews enable row level security;

revoke all on public.pubg_profiles, public.pubg_offers, public.pubg_orders, public.pubg_reviews
  from anon, authenticated;
grant usage on schema public to service_role;
grant all on public.pubg_profiles, public.pubg_offers, public.pubg_orders, public.pubg_reviews
  to service_role;

create or replace function public.pubg_register_profile(
  p_telegram_id bigint,
  p_username text,
  p_first_name text
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_profile public.pubg_profiles;
begin
  if p_telegram_id is null or p_telegram_id <= 0 then
    raise exception 'INVALID_TELEGRAM_ID';
  end if;

  insert into public.pubg_profiles (telegram_id, username, first_name)
  values (
    p_telegram_id,
    nullif(left(coalesce(p_username, ''), 64), ''),
    coalesce(nullif(left(trim(coalesce(p_first_name, '')), 80), ''), 'Игрок')
  )
  on conflict (telegram_id) do update
    set username = excluded.username,
        first_name = excluded.first_name,
        updated_at = now()
  returning * into v_profile;

  return to_jsonb(v_profile);
end;
$$;

create or replace function public.pubg_create_order(
  p_buyer_id bigint,
  p_offer_id uuid
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_offer public.pubg_offers;
  v_order public.pubg_orders;
begin
  select * into v_offer
  from public.pubg_offers
  where id = p_offer_id and is_active = true
  for update;

  if not found then
    raise exception 'OFFER_NOT_FOUND';
  end if;
  if v_offer.seller_id = p_buyer_id then
    raise exception 'SELF_ORDER_NOT_ALLOWED';
  end if;

  insert into public.pubg_orders (
    offer_id, buyer_id, seller_id, title, quantity, price_rub, status
  ) values (
    v_offer.id, p_buyer_id, v_offer.seller_id, v_offer.title,
    v_offer.quantity, v_offer.price_rub, 'pending'
  )
  returning * into v_order;

  return to_jsonb(v_order);
end;
$$;

create or replace function public.pubg_transition_order(
  p_user_id bigint,
  p_order_id uuid,
  p_action text
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_order public.pubg_orders;
  v_next_status text;
begin
  select * into v_order
  from public.pubg_orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'ORDER_NOT_FOUND';
  end if;

  if p_action = 'accept' and v_order.seller_id = p_user_id and v_order.status = 'pending' then
    v_next_status := 'accepted';
  elsif p_action = 'delivered' and v_order.seller_id = p_user_id and v_order.status = 'accepted' then
    v_next_status := 'delivered';
  elsif p_action = 'complete' and v_order.buyer_id = p_user_id and v_order.status = 'delivered' then
    v_next_status := 'completed';
  elsif p_action = 'cancel'
    and (v_order.buyer_id = p_user_id or v_order.seller_id = p_user_id)
    and v_order.status in ('pending', 'accepted') then
    v_next_status := 'cancelled';
  else
    raise exception 'INVALID_ORDER_TRANSITION';
  end if;

  update public.pubg_orders
    set status = v_next_status, updated_at = now()
    where id = p_order_id
    returning * into v_order;

  return to_jsonb(v_order);
end;
$$;

create or replace function public.pubg_submit_review(
  p_buyer_id bigint,
  p_order_id uuid,
  p_rating integer,
  p_comment text
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_order public.pubg_orders;
  v_review public.pubg_reviews;
begin
  if p_rating is null or p_rating < 1 or p_rating > 5 then
    raise exception 'INVALID_RATING';
  end if;
  if char_length(coalesce(p_comment, '')) > 500 then
    raise exception 'REVIEW_TOO_LONG';
  end if;

  select * into v_order
  from public.pubg_orders
  where id = p_order_id
  for update;

  if not found or v_order.buyer_id <> p_buyer_id then
    raise exception 'ORDER_NOT_FOUND';
  end if;
  if v_order.status <> 'completed' then
    raise exception 'ORDER_NOT_COMPLETED';
  end if;

  insert into public.pubg_reviews (
    order_id, offer_id, buyer_id, seller_id, rating, comment
  ) values (
    v_order.id, v_order.offer_id, v_order.buyer_id, v_order.seller_id,
    p_rating, left(trim(coalesce(p_comment, '')), 500)
  )
  returning * into v_review;

  update public.pubg_profiles
    set rating = round(((rating * rating_count) + p_rating)::numeric / (rating_count + 1), 2),
        rating_count = rating_count + 1,
        updated_at = now()
    where telegram_id = v_order.seller_id;

  return to_jsonb(v_review);
end;
$$;

revoke all on function public.pubg_register_profile(bigint, text, text) from public, anon, authenticated;
revoke all on function public.pubg_create_order(bigint, uuid) from public, anon, authenticated;
revoke all on function public.pubg_transition_order(bigint, uuid, text) from public, anon, authenticated;
revoke all on function public.pubg_submit_review(bigint, uuid, integer, text) from public, anon, authenticated;

grant execute on function public.pubg_register_profile(bigint, text, text) to service_role;
grant execute on function public.pubg_create_order(bigint, uuid) to service_role;
grant execute on function public.pubg_transition_order(bigint, uuid, text) to service_role;
grant execute on function public.pubg_submit_review(bigint, uuid, integer, text) to service_role;
