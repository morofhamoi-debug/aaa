-- Метки: срок жизни 24 часа, уникальные жалобы и безопасное удаление владельцем.
ALTER TABLE public.metki_events
  ALTER COLUMN expires_at SET DEFAULT (now() + interval '24 hours');

UPDATE public.metki_events
SET expires_at = created_at + interval '24 hours'
WHERE expires_at IS DISTINCT FROM created_at + interval '24 hours';

ALTER TABLE public.metki_chat_messages
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

CREATE TABLE IF NOT EXISTS public.metki_event_reports (
  event_id uuid NOT NULL REFERENCES public.metki_events(id) ON DELETE CASCADE,
  reporter_telegram_id bigint NOT NULL REFERENCES public.metki_profiles(telegram_id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, reporter_telegram_id)
);

CREATE INDEX IF NOT EXISTS metki_event_reports_event_idx
  ON public.metki_event_reports(event_id);

ALTER TABLE public.metki_event_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.metki_event_reports FROM anon, authenticated;
GRANT ALL ON public.metki_event_reports TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.metki_events TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.metki_chat_messages TO service_role;

CREATE OR REPLACE FUNCTION public.record_metki_event_report(
  p_event_id uuid,
  p_reporter_telegram_id bigint
)
RETURNS TABLE(report_count integer, inserted boolean, removed boolean, is_author boolean)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_author bigint;
  v_inserted integer := 0;
  v_count integer := 0;
  v_removed boolean := false;
BEGIN
  SELECT e.author_telegram_id
    INTO v_author
    FROM public.metki_events AS e
   WHERE e.id = p_event_id
     AND e.status = 'active'
     AND e.expires_at > now()
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 0, false, false, false;
    RETURN;
  END IF;

  IF v_author = p_reporter_telegram_id THEN
    RETURN QUERY SELECT 0, false, false, true;
    RETURN;
  END IF;

  INSERT INTO public.metki_event_reports(event_id, reporter_telegram_id)
  VALUES (p_event_id, p_reporter_telegram_id)
  ON CONFLICT (event_id, reporter_telegram_id) DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  SELECT count(*)::integer
    INTO v_count
    FROM public.metki_event_reports
   WHERE event_id = p_event_id;

  IF v_count >= 10 THEN
    DELETE FROM public.metki_events
     WHERE id = p_event_id
       AND status = 'active';
    v_removed := FOUND;
  END IF;

  RETURN QUERY SELECT v_count, (v_inserted > 0), v_removed, false;
END;
$function$;

REVOKE ALL ON FUNCTION public.record_metki_event_report(uuid, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_metki_event_report(uuid, bigint) TO service_role;

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
GRANT USAGE ON SCHEMA cron TO postgres;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA cron TO postgres;

DO $schedule$
DECLARE
  v_job_id bigint;
BEGIN
  SELECT jobid INTO v_job_id
    FROM cron.job
   WHERE jobname = 'metki-expire-events-24h'
   LIMIT 1;

  IF v_job_id IS NOT NULL THEN
    PERFORM cron.unschedule(v_job_id);
  END IF;

  PERFORM cron.schedule(
    'metki-expire-events-24h',
    '* * * * *',
    'DELETE FROM public.metki_events WHERE expires_at <= now();'
  );
END;
$schedule$;
