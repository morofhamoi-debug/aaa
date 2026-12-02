-- PRIME BARBERSHOP. Run once in Supabase SQL Editor.
create table if not exists public.services (
  id uuid primary key default gen_random_uuid(),
  category text not null,
  name text not null,
  price_rub integer not null check (price_rub >= 0),
  duration_minutes integer not null default 60 check (duration_minutes > 0),
  is_active boolean not null default true,
  sort_order integer not null default 100,
  created_at timestamptz not null default now()
);

create table if not exists public.barbers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  title text not null default 'Барбер',
  bio text,
  photo_url text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.appointments (
  id uuid primary key default gen_random_uuid(),
  client_name text not null,
  client_phone text not null,
  telegram_user_id bigint,
  telegram_username text,
  service_id uuid not null references public.services(id),
  barber_id uuid not null references public.barbers(id),
  start_at timestamptz not null,
  end_at timestamptz not null,
  status text not null default 'confirmed' check (status in ('confirmed', 'cancelled', 'completed')),
  created_at timestamptz not null default now(),
  check (end_at > start_at)
);

create index if not exists appointments_barber_start_idx on public.appointments (barber_id, start_at) where status = 'confirmed';
create index if not exists appointments_client_phone_idx on public.appointments (client_phone);

create table if not exists public.availability_blocks (
  id uuid primary key default gen_random_uuid(),
  barber_id uuid references public.barbers(id) on delete cascade,
  start_at timestamptz not null,
  end_at timestamptz not null,
  note text not null default 'Занято',
  created_by text,
  created_at timestamptz not null default now(),
  check (end_at > start_at)
);

create index if not exists availability_blocks_start_idx on public.availability_blocks (start_at);

create unique index if not exists services_category_name_uidx on public.services (category, name);

insert into public.services (category, name, price_rub, duration_minutes, sort_order)
values
  ('haircuts', 'Мужская стрижка', 1500, 60, 10),
  ('haircuts', 'Удлинённая мужская стрижка', 2000, 60, 20),
  ('haircuts', 'Детская стрижка (до 12 лет)', 1300, 60, 30),
  ('haircuts', 'Стрижка под 0', 600, 60, 40),
  ('haircuts', 'Окантовка', 500, 60, 50),
  ('beard', 'Моделирование бороды и усов', 1200, 60, 60),
  ('beard', 'Камуфляж бороды', 1000, 60, 70),
  ('beard', 'Сухое бритьё', 600, 60, 80),
  ('complexes', 'Комплекс: стрижка + моделирование бороды', 2500, 60, 90),
  ('complexes', 'Комплекс: отец и сын (до 12 лет)', 2500, 60, 100),
  ('additional', 'Восковая депиляция', 300, 60, 110),
  ('additional', 'Оформление бровей', 300, 60, 120),
  ('additional', 'Чёрная маска', 500, 60, 130)
on conflict do nothing;

alter table public.services enable row level security;
alter table public.barbers enable row level security;
alter table public.appointments enable row level security;
alter table public.availability_blocks enable row level security;
revoke all on public.services, public.barbers, public.appointments, public.availability_blocks from anon, authenticated;
grant usage on schema public to service_role;
grant all on public.services, public.barbers, public.appointments, public.availability_blocks to service_role;

create or replace function public.create_appointment(
  p_client_name text, p_client_phone text, p_service_id uuid, p_barber_id uuid,
  p_start_at timestamptz, p_telegram_user_id bigint default null, p_telegram_username text default null
)
returns public.appointments
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_service public.services%rowtype;
  v_appointment public.appointments%rowtype;
  v_end_at timestamptz;
begin
  if length(trim(coalesce(p_client_name, ''))) < 2 then raise exception 'INVALID_CLIENT_NAME'; end if;
  if length(regexp_replace(coalesce(p_client_phone, ''), '[^0-9+]', '', 'g')) < 7 then raise exception 'INVALID_CLIENT_PHONE'; end if;

  select * into v_service from public.services where id = p_service_id and is_active = true;
  if not found then raise exception 'SERVICE_NOT_FOUND'; end if;
  if not exists (select 1 from public.barbers where id = p_barber_id and is_active = true) then raise exception 'BARBER_NOT_FOUND'; end if;

  v_end_at := p_start_at + make_interval(mins => v_service.duration_minutes);
  perform pg_advisory_xact_lock(hashtext(p_barber_id::text || '|' || p_start_at::text));

  if exists (
    select 1 from public.appointments
    where barber_id = p_barber_id and status = 'confirmed'
      and start_at < v_end_at and end_at > p_start_at
  ) then raise exception 'SLOT_TAKEN'; end if;

  if exists (
    select 1 from public.availability_blocks
    where (barber_id is null or barber_id = p_barber_id)
      and start_at < v_end_at and end_at > p_start_at
  ) then raise exception 'SLOT_BLOCKED'; end if;

  insert into public.appointments (
    client_name, client_phone, telegram_user_id, telegram_username,
    service_id, barber_id, start_at, end_at, status
  ) values (
    trim(p_client_name), regexp_replace(p_client_phone, '[^0-9+]', '', 'g'),
    p_telegram_user_id, nullif(trim(coalesce(p_telegram_username, '')), ''),
    p_service_id, p_barber_id, p_start_at, v_end_at, 'confirmed'
  ) returning * into v_appointment;

  return v_appointment;
end;
$$;

revoke all on function public.create_appointment(text, text, uuid, uuid, timestamptz, bigint, text) from public, anon, authenticated;
grant execute on function public.create_appointment(text, text, uuid, uuid, timestamptz, bigint, text) to service_role;