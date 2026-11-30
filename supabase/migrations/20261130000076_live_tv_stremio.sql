-- Optional Stremio sign-in for Live TV.
-- The sealed auth key is the only credential stored. The password is never written.
-- Apply with 20261130000075_live_tv.sql before merge.

alter table public.live_tv_settings
  add column if not exists external_title text,
  add column if not exists external_stream_url text;

alter table public.live_tv_settings
  drop constraint if exists live_tv_settings_external_title_len;
alter table public.live_tv_settings
  add constraint live_tv_settings_external_title_len
  check (external_title is null or char_length(external_title) <= 200);

alter table public.live_tv_settings
  drop constraint if exists live_tv_settings_external_url_len;
alter table public.live_tv_settings
  add constraint live_tv_settings_external_url_len
  check (external_stream_url is null or char_length(external_stream_url) <= 4000);

create table if not exists public.live_tv_stremio (
  venue_id uuid primary key references public.venues (id) on delete cascade,
  auth_key_sealed text not null,
  email_hint text not null,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint live_tv_stremio_sealed_len check (char_length(auth_key_sealed) between 16 and 4000),
  constraint live_tv_stremio_email_len check (char_length(btrim(email_hint)) between 3 and 200)
);

drop trigger if exists live_tv_stremio_set_updated_at on public.live_tv_stremio;
create trigger live_tv_stremio_set_updated_at
  before update on public.live_tv_stremio
  for each row execute function public.set_updated_at();

alter table public.live_tv_stremio enable row level security;
alter table public.live_tv_stremio force row level security;

revoke all on public.live_tv_stremio from anon, public, authenticated;
grant select, insert, update, delete on public.live_tv_stremio to authenticated;

drop policy if exists live_tv_stremio_staff on public.live_tv_stremio;
create policy live_tv_stremio_staff
  on public.live_tv_stremio for all to authenticated
  using (public.has_venue_role(venue_id, array['admin', 'manager', 'interactor']::public.staff_role[]))
  with check (public.has_venue_role(venue_id, array['admin', 'manager', 'interactor']::public.staff_role[]));
