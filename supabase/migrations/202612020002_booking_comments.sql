-- PRIME BARBERSHOP: service-duration slots and optional booking comments.
-- Run after supabase/schema.sql. Safe to run once; column creation is idempotent.
alter table public.appointments add column if not exists client_comment text;

drop function if exists public.create_appointment(text, text, uuid, uuid, timestamptz, bigint, text);

create or replace function public.create_appointment(
  p_client_name text,
  p_client_phone text,
  p_service_id uuid,
  p_barber_id uuid,
  p_start_at timestamptz,
  p_telegram_user_id bigint default null,
  p_telegram_username text default null,
  p_client_comment text default null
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
  if length(trim(coalesce(p_client_name, ''))) < 2 then
    raise exception 'INVALID_CLIENT_NAME';
  end if;
  if length(regexp_replace(coalesce(p_client_phone, ''), '[^0-9+]', '', 'g')) < 7 then
    raise exception 'INVALID_CLIENT_PHONE';
  end if;

  select * into v_service
  from public.services
  where id = p_service_id and is_active = true;
  if not found then raise exception 'SERVICE_NOT_FOUND'; end if;

  if not exists (
    select 1 from public.barbers where id = p_barber_id and is_active = true
  ) then raise exception 'BARBER_NOT_FOUND'; end if;

  v_end_at := p_start_at + make_interval(mins => v_service.duration_minutes);
  perform pg_advisory_xact_lock(hashtext(p_barber_id::text || '|' || p_start_at::text));

  if exists (
    select 1 from public.appointments
    where barber_id = p_barber_id
      and status = 'confirmed'
      and start_at < v_end_at
      and end_at > p_start_at
  ) then raise exception 'SLOT_TAKEN'; end if;

  if exists (
    select 1 from public.availability_blocks
    where (barber_id is null or barber_id = p_barber_id)
      and start_at < v_end_at
      and end_at > p_start_at
  ) then raise exception 'SLOT_BLOCKED'; end if;

  insert into public.appointments (
    client_name, client_phone, client_comment,
    telegram_user_id, telegram_username,
    service_id, barber_id, start_at, end_at, status
  ) values (
    trim(p_client_name),
    regexp_replace(p_client_phone, '[^0-9+]', '', 'g'),
    nullif(trim(coalesce(p_client_comment, '')), ''),
    p_telegram_user_id,
    nullif(trim(coalesce(p_telegram_username, '')), ''),
    p_service_id, p_barber_id, p_start_at, v_end_at, 'confirmed'
  ) returning * into v_appointment;

  return v_appointment;
end;
$$;

revoke all on function public.create_appointment(text, text, uuid, uuid, timestamptz, bigint, text, text)
  from public, anon, authenticated;
grant execute on function public.create_appointment(text, text, uuid, uuid, timestamptz, bigint, text, text)
  to service_role;
