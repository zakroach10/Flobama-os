-- Flix account lockout. Apply after 20261130000081_live_tv_proxied_code.sql.
-- This file does not run by itself.
--
-- There is no pg_cron job for Live TV. The schedule lives in vercel.json:
-- /api/cron/live-tv changed from */15 * * * * to 20 9 * * * (09:20 UTC, once a day).
-- The app also refuses a Flix download when the catalog is under 24 hours old or this lock is in the future.

alter table public.live_tv_settings
  add column if not exists flix_locked_until timestamptz,
  add column if not exists flix_lock_strikes integer not null default 0;

alter table public.live_tv_settings
  drop constraint if exists live_tv_settings_flix_lock_strikes_range;

alter table public.live_tv_settings
  add constraint live_tv_settings_flix_lock_strikes_range
  check (flix_lock_strikes between 0 and 20);

comment on column public.live_tv_settings.flix_locked_until is
  'While this is in the future, the server must not request Flix hosts.';
