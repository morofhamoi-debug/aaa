-- ROUND / UFC fighter profile extension (additive, existing fighter rows are preserved).
alter table public.ufc_fighters
  add column if not exists city text,
  add column if not exists weight_class text,
  add column if not exists organization text,
  add column if not exists ko_wins integer not null default 0,
  add column if not exists submission_wins integer not null default 0,
  add column if not exists extra_info text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'ufc_fighters_ko_wins_nonnegative'
      and conrelid = 'public.ufc_fighters'::regclass
  ) then
    alter table public.ufc_fighters
      add constraint ufc_fighters_ko_wins_nonnegative check (ko_wins >= 0);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'ufc_fighters_submission_wins_nonnegative'
      and conrelid = 'public.ufc_fighters'::regclass
  ) then
    alter table public.ufc_fighters
      add constraint ufc_fighters_submission_wins_nonnegative check (submission_wins >= 0);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'ufc_fighters_finish_methods_lte_wins'
      and conrelid = 'public.ufc_fighters'::regclass
  ) then
    alter table public.ufc_fighters
      add constraint ufc_fighters_finish_methods_lte_wins
      check (ko_wins + submission_wins <= wins);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'ufc_fighters_extra_info_length'
      and conrelid = 'public.ufc_fighters'::regclass
  ) then
    alter table public.ufc_fighters
      add constraint ufc_fighters_extra_info_length
      check (extra_info is null or char_length(extra_info) <= 4000);
  end if;
end $$;

create index if not exists ufc_fighters_weight_class_idx
  on public.ufc_fighters (weight_class);
create index if not exists ufc_fighters_organization_idx
  on public.ufc_fighters (lower(organization));
