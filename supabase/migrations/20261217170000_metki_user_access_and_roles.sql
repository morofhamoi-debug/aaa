-- User access expiry and database-backed administrator roles.
-- NULL access_expires_at means permanent access for existing and newly registered users.
ALTER TABLE public.metki_profiles
  ADD COLUMN IF NOT EXISTS is_admin boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS access_expires_at timestamptz;

CREATE INDEX IF NOT EXISTS metki_profiles_access_expires_idx
  ON public.metki_profiles(access_expires_at)
  WHERE access_expires_at IS NOT NULL;

COMMENT ON COLUMN public.metki_profiles.is_admin IS
  'Database-backed administrator role. The Render ADMIN_TELEGRAM_IDS owner remains the immutable project owner.';
COMMENT ON COLUMN public.metki_profiles.access_expires_at IS
  'Application access expiry; NULL means permanent access.';
