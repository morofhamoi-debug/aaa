begin;

-- Cover foreign-key lookups used by joins, cascades and moderation.
create index if not exists pubg_favorites_offer_idx
  on public.pubg_favorites(offer_id);

create index if not exists pubg_order_events_actor_idx
  on public.pubg_order_events(actor_id)
  where actor_id is not null;

create index if not exists pubg_orders_offer_idx
  on public.pubg_orders(offer_id);

create index if not exists pubg_reports_offer_idx
  on public.pubg_reports(offer_id)
  where offer_id is not null;

create index if not exists pubg_reports_reported_seller_idx
  on public.pubg_reports(reported_seller_id)
  where reported_seller_id is not null;

create index if not exists pubg_reports_reporter_created_idx
  on public.pubg_reports(reporter_id, created_at desc);

create index if not exists pubg_reports_reviewed_by_idx
  on public.pubg_reports(reviewed_by)
  where reviewed_by is not null;

create index if not exists pubg_reviews_buyer_created_idx
  on public.pubg_reviews(buyer_id, created_at desc);

commit;
