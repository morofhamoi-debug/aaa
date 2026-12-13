begin;

-- Replace the former rank category with boost for existing listings.
alter table public.pubg_offers
  drop constraint if exists pubg_offers_category_check;

update public.pubg_offers
set category = 'boost'
where category = 'rank';

alter table public.pubg_offers
  add constraint pubg_offers_category_check
  check (category in ('popularity', 'boost', 'services'));

commit;
