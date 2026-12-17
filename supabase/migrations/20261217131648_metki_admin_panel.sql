-- METKI ADMIN: moderation workflow, system controls, audit trail and exact overview counters.
ALTER TABLE public.metki_profiles
  ADD COLUMN IF NOT EXISTS is_blocked boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS suspended_until timestamptz,
  ADD COLUMN IF NOT EXISTS moderation_note text;

ALTER TABLE public.metki_feedback
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'new',
  ADD COLUMN IF NOT EXISTS admin_note text,
  ADD COLUMN IF NOT EXISTS reviewed_by bigint,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;

ALTER TABLE public.metki_event_reports
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'new',
  ADD COLUMN IF NOT EXISTS admin_note text,
  ADD COLUMN IF NOT EXISTS reviewed_by bigint,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'metki_feedback_admin_status_check' AND conrelid = 'public.metki_feedback'::regclass) THEN
    ALTER TABLE public.metki_feedback ADD CONSTRAINT metki_feedback_admin_status_check CHECK (status IN ('new', 'reviewing', 'resolved', 'rejected'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'metki_event_reports_admin_status_check' AND conrelid = 'public.metki_event_reports'::regclass) THEN
    ALTER TABLE public.metki_event_reports ADD CONSTRAINT metki_event_reports_admin_status_check CHECK (status IN ('new', 'reviewing', 'resolved', 'dismissed'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.metki_admin_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_telegram_id bigint NOT NULL,
  action text NOT NULL CHECK (char_length(btrim(action)) BETWEEN 1 AND 120),
  entity_type text NOT NULL CHECK (char_length(btrim(entity_type)) BETWEEN 1 AND 80),
  entity_id text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS metki_admin_audit_created_idx ON public.metki_admin_audit(created_at DESC);

CREATE TABLE IF NOT EXISTS public.metki_user_moderation (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  telegram_id bigint NOT NULL REFERENCES public.metki_profiles(telegram_id) ON DELETE CASCADE,
  actor_telegram_id bigint NOT NULL,
  action text NOT NULL CHECK (action IN ('warn', 'suspend', 'ban', 'restore')),
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 500),
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS metki_user_moderation_user_created_idx ON public.metki_user_moderation(telegram_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.metki_app_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  settings jsonb NOT NULL DEFAULT '{"maintenanceMode":false,"publishingEnabled":true,"chatEnabled":true,"feedbackEnabled":true,"announcement":""}'::jsonb
    CHECK (jsonb_typeof(settings) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by bigint
);
INSERT INTO public.metki_app_settings(id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE INDEX IF NOT EXISTS metki_feedback_status_created_idx ON public.metki_feedback(status, created_at DESC);
CREATE INDEX IF NOT EXISTS metki_event_reports_status_created_idx ON public.metki_event_reports(status, created_at DESC);
CREATE INDEX IF NOT EXISTS metki_events_author_created_idx ON public.metki_events(author_telegram_id, created_at DESC);
CREATE INDEX IF NOT EXISTS metki_chat_author_created_idx ON public.metki_chat_messages(author_telegram_id, created_at DESC);

ALTER TABLE public.metki_admin_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.metki_user_moderation ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.metki_app_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.metki_admin_audit, public.metki_user_moderation, public.metki_app_settings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.metki_feedback, public.metki_event_reports FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.metki_admin_audit, public.metki_user_moderation, public.metki_app_settings TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.metki_feedback, public.metki_event_reports, public.metki_profiles, public.metki_events, public.metki_chat_messages TO service_role;

CREATE OR REPLACE FUNCTION public.record_metki_event_report(p_event_id uuid, p_reporter_telegram_id bigint)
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
  INSERT INTO public.metki_event_reports(event_id, reporter_telegram_id)
  VALUES (p_event_id, p_reporter_telegram_id)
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
REVOKE ALL ON FUNCTION public.record_metki_event_report(uuid, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_metki_event_report(uuid, bigint) TO service_role;

CREATE OR REPLACE FUNCTION public.metki_admin_overview()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp
AS $function$
  SELECT jsonb_build_object(
    'total_users', (SELECT count(*) FROM public.metki_profiles),
    'users_today', (SELECT count(*) FROM public.metki_profiles WHERE created_at >= date_trunc('day', now())),
    'users_week', (SELECT count(*) FROM public.metki_profiles WHERE created_at >= now() - interval '7 days'),
    'active_markers', (SELECT count(*) FROM public.metki_events WHERE status = 'active' AND expires_at > now()),
    'new_feedback', (SELECT count(*) FROM public.metki_feedback WHERE status = 'new'),
    'open_reports', (SELECT count(*) FROM public.metki_event_reports WHERE status IN ('new', 'reviewing')),
    'recent_activity', COALESCE((
      SELECT jsonb_agg(to_jsonb(activity) ORDER BY activity.created_at DESC)
      FROM (
        SELECT * FROM (
          SELECT p.created_at, 'user.created'::text AS type,
                 COALESCE(NULLIF(p.display_name, ''), NULLIF(p.first_name, ''), 'Пользователь') AS title,
                 p.telegram_id::text AS object_id
            FROM public.metki_profiles p
          UNION ALL
          SELECT e.created_at, 'event.created'::text, left(e.description, 100), e.id::text FROM public.metki_events e
          UNION ALL
          SELECT f.created_at, 'feedback.created'::text,
                 CASE WHEN f.kind = 'bug' THEN 'Сообщение об ошибке' ELSE 'Предложение' END, f.id::text
            FROM public.metki_feedback f
          UNION ALL
          SELECT m.created_at, 'chat.message'::text, left(m.message, 100), m.id::text
            FROM public.metki_chat_messages m WHERE m.deleted_at IS NULL
        ) all_activity
        ORDER BY created_at DESC
        LIMIT 10
      ) activity
    ), '[]'::jsonb),
    'recent_admin_actions', COALESCE((
      SELECT jsonb_agg(to_jsonb(audit_row) ORDER BY audit_row.created_at DESC)
      FROM (
        SELECT a.id, a.actor_telegram_id, a.action, a.entity_type, a.entity_id, a.details, a.created_at
          FROM public.metki_admin_audit a ORDER BY a.created_at DESC LIMIT 10
      ) audit_row
    ), '[]'::jsonb)
  );
$function$;
REVOKE ALL ON FUNCTION public.metki_admin_overview() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.metki_admin_overview() TO service_role;
