-- Метки: центр настроек профиля, пользовательские предпочтения и обратная связь.
ALTER TABLE public.metki_profiles
  ADD COLUMN IF NOT EXISTS display_name text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'metki_profiles_display_name_length'
      AND conrelid = 'public.metki_profiles'::regclass
  ) THEN
    ALTER TABLE public.metki_profiles
      ADD CONSTRAINT metki_profiles_display_name_length
      CHECK (display_name IS NULL OR char_length(btrim(display_name)) BETWEEN 1 AND 40);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.metki_user_settings (
  telegram_id bigint PRIMARY KEY REFERENCES public.metki_profiles(telegram_id) ON DELETE CASCADE,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(settings) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.metki_user_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.metki_user_settings FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.metki_user_settings TO service_role;

CREATE TABLE IF NOT EXISTS public.metki_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_telegram_id bigint NOT NULL REFERENCES public.metki_profiles(telegram_id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('bug', 'suggestion')),
  message text NOT NULL CHECK (char_length(btrim(message)) BETWEEN 5 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS metki_feedback_author_created_idx
  ON public.metki_feedback(author_telegram_id, created_at DESC);

ALTER TABLE public.metki_feedback ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.metki_feedback FROM anon, authenticated;
GRANT INSERT, SELECT, DELETE ON public.metki_feedback TO service_role;
