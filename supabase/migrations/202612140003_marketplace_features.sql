begin;

alter table public.pubg_profiles
  add column if not exists is_verified boolean not null default false;

alter table public.pubg_orders
  add column if not exists accepted_at timestamptz,
  add column if not exists delivered_at timestamptz,
  add column if not exists completed_at timestamptz,
  add column if not exists cancelled_at timestamptz;

create table if not exists public.pubg_favorites (
  user_id bigint not null references public.pubg_profiles(telegram_id) on delete cascade,
  offer_id uuid not null references public.pubg_offers(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, offer_id)
);
create index if not exists pubg_favorites_user_created_idx
  on public.pubg_favorites(user_id, created_at desc);

create table if not exists public.pubg_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id bigint not null references public.pubg_profiles(telegram_id) on delete cascade,
  offer_id uuid references public.pubg_offers(id) on delete set null,
  reported_seller_id bigint references public.pubg_profiles(telegram_id) on delete set null,
  reason text not null check (reason in ('fraud','fake','prohibited','account_access','other')),
  details text not null default '' check (char_length(details) <= 500),
  status text not null default 'pending' check (status in ('pending','reviewed','actioned','dismissed')),
  reviewed_by bigint references public.pubg_profiles(telegram_id) on delete set null,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  check (offer_id is not null or reported_seller_id is not null)
);
create index if not exists pubg_reports_status_created_idx
  on public.pubg_reports(status, created_at desc);

create table if not exists public.pubg_order_events (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.pubg_orders(id) on delete cascade,
  actor_id bigint references public.pubg_profiles(telegram_id) on delete set null,
  status text not null check (status in ('pending','accepted','delivered','completed','cancelled')),
  note text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists pubg_order_events_order_created_idx
  on public.pubg_order_events(order_id, created_at asc);

alter table public.pubg_favorites enable row level security;
alter table public.pubg_reports enable row level security;
alter table public.pubg_order_events enable row level security;

revoke all on public.pubg_favorites, public.pubg_reports, public.pubg_order_events from anon, authenticated;
grant all on public.pubg_favorites, public.pubg_reports, public.pubg_order_events to service_role;
grant usage, select on sequence public.pubg_order_events_id_seq to service_role;

-- Backfill one initial event for existing orders so their timeline is never empty.
insert into public.pubg_order_events(order_id, actor_id, status, note, created_at)
select o.id, o.buyer_id, o.status, 'Текущий статус при обновлении площадки', o.updated_at
from public.pubg_orders o
where not exists (
  select 1 from public.pubg_order_events e where e.order_id = o.id
);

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
  if p_buyer_id is null or p_buyer_id <= 0 then
    raise exception 'INVALID_BUYER';
  end if;
  select * into v_offer
  from public.pubg_offers
  where id = p_offer_id and is_active = true
  for update;
  if not found then raise exception 'OFFER_NOT_FOUND'; end if;
  if v_offer.seller_id = p_buyer_id then raise exception 'SELF_ORDER_NOT_ALLOWED'; end if;

  insert into public.pubg_orders(offer_id,buyer_id,seller_id,title,quantity,price_rub,status)
  values(v_offer.id,p_buyer_id,v_offer.seller_id,v_offer.title,v_offer.quantity,v_offer.price_rub,'pending')
  returning * into v_order;

  insert into public.pubg_order_events(order_id,actor_id,status,note)
  values(v_order.id,p_buyer_id,'pending','Заявка отправлена');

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
  v_now timestamptz := now();
begin
  select * into v_order from public.pubg_orders where id=p_order_id for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;

  if p_action='accept' and v_order.seller_id=p_user_id and v_order.status='pending' then
    v_next_status:='accepted';
  elsif p_action='delivered' and v_order.seller_id=p_user_id and v_order.status='accepted' then
    v_next_status:='delivered';
  elsif p_action='complete' and v_order.buyer_id=p_user_id and v_order.status='delivered' then
    v_next_status:='completed';
  elsif p_action='cancel' and (v_order.buyer_id=p_user_id or v_order.seller_id=p_user_id)
    and v_order.status in ('pending','accepted') then
    v_next_status:='cancelled';
  else
    raise exception 'INVALID_ORDER_TRANSITION';
  end if;

  update public.pubg_orders
  set status=v_next_status,
      accepted_at=case when v_next_status='accepted' then v_now else accepted_at end,
      delivered_at=case when v_next_status='delivered' then v_now else delivered_at end,
      completed_at=case when v_next_status='completed' then v_now else completed_at end,
      cancelled_at=case when v_next_status='cancelled' then v_now else cancelled_at end,
      updated_at=v_now
  where id=p_order_id returning * into v_order;

  insert into public.pubg_order_events(order_id,actor_id,status,note)
  values(v_order.id,p_user_id,v_next_status,
    case v_next_status
      when 'accepted' then 'Продавец принял заявку'
      when 'delivered' then 'Продавец отметил заказ выполненным'
      when 'completed' then 'Покупатель подтвердил получение'
      else 'Заказ отменён'
    end);

  return to_jsonb(v_order);
end;
$$;

revoke all on function public.pubg_create_order(bigint,uuid) from public, anon, authenticated;
revoke all on function public.pubg_transition_order(bigint,uuid,text) from public, anon, authenticated;
grant execute on function public.pubg_create_order(bigint,uuid) to service_role;
grant execute on function public.pubg_transition_order(bigint,uuid,text) to service_role;

commit;
