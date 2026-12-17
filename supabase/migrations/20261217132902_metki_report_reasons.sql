-- Record the user's stated reason for a marker report.
ALTER TABLE public.metki_event_reports
  ADD COLUMN IF NOT EXISTS reason text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'metki_event_reports_reason_length'
      AND conrelid = 'public.metki_event_reports'::regclass
  ) THEN
    ALTER TABLE public.metki_event_reports
      ADD CONSTRAINT metki_event_reports_reason_length
      CHECK (reason IS NULL OR char_length(btrim(reason)) BETWEEN 3 AND 300);
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.record_metki_event_report(uuid, bigint);
CREATE FUNCTION public.record_metki_event_report(
  p_event_id uuid,
  p_reporter_telegram_id bigint,
  p_reason text
)
RETURNS TABLE(report_count integer, inserted boolean, removed boolean, is_author boolean)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp
AS $function$
DECLARE
  v_author bigint;
  v_inserted integer := 0;
  v_count integer := 0;
  v_hidden boolean := false;
BEGIN
  SELECT e.author_telegram_id INTO v_author
    FROM public.metki_events e
   WHERE e.id = p_event_id AND e.status = 'active' AND e.expires_at > now()
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 0, false, false, false; RETURN;
  END IF;
  IF v_author = p_reporter_telegram_id THEN
    RETURN QUERY SELECT 0, false, false, true; RETURN;
  END IF;

  INSERT INTO public.metki_event_reports(event_id, reporter_telegram_id, reason)
  VALUES (p_event_id, p_reporter_telegram_id, nullif(left(btrim(p_reason), 300), ''))
  ON CONFLICT (event_id, reporter_telegram_id) DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  SELECT count(*)::integer INTO v_count
    FROM public.metki_event_reports
   WHERE event_id = p_event_id AND status IN ('new', 'reviewing');

  IF v_count >= 10 THEN
    UPDATE public.metki_events SET status = 'hidden' WHERE id = p_event_id AND status = 'active';
    v_hidden := FOUND;
  END IF;
  RETURN QUERY SELECT v_count, (v_inserted > 0), v_hidden, false;
END;
$function$;
REVOKE ALL ON FUNCTION public.record_metki_event_report(uuid, bigint, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_metki_event_report(uuid, bigint, text) TO service_role;
