-- LED wall timer takeover (Server Station).
-- One row per venue. Staff write only on start, pause, resume, reset, and stop.
-- Wall players compute the clock from started_at + accumulated_paused_ms + mode/duration.
-- Do not update this row on a tick.
-- Apply manually in the Supabase SQL editor.

create table if not exists public.led_wall_timers (
  venue_id uuid primary key references public.venues (id) on delete cascade,
  active boolean not null default false,
  mode text not null default 'countdown'
    check (mode in ('countdown', 'stopwatch')),
  label text not null default ''
    check (char_length(label) <= 80),
  duration_ms integer not null default 0
    check (duration_ms >= 0 and duration_ms <= 43200000),
  started_at timestamptz,
  accumulated_paused_ms integer not null default 0
    check (accumulated_paused_ms >= 0),
  paused_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint led_wall_timers_active_has_start check (
    not active or started_at is not null
  )
);

drop trigger if exists led_wall_timers_set_updated_at on public.led_wall_timers;
create trigger led_wall_timers_set_updated_at
  before update on public.led_wall_timers
  for each row execute function public.set_updated_at();

alter table public.led_wall_timers enable row level security;
alter table public.led_wall_timers force row level security;
revoke all on public.led_wall_timers from anon, public, authenticated;
grant select, insert, update, delete on public.led_wall_timers to authenticated;

drop policy if exists led_wall_timers_staff on public.led_wall_timers;
create policy led_wall_timers_staff
  on public.led_wall_timers
  for all
  to authenticated
  using (
    public.has_venue_role(
      venue_id,
      array['admin', 'manager', 'server']::public.staff_role[]
    )
  )
  with check (
    public.has_venue_role(
      venue_id,
      array['admin', 'manager', 'server']::public.staff_role[]
    )
  );

-- Public wall players (hosted OBS browser sources and the local runner) read this
-- view. security_invoker = false matches led_wall_override_listings: anon can read
-- the display row without a staff session. The table itself stays closed to anon.
create or replace view public.led_wall_timer_listings
with (security_invoker = false)
as
select
  venue_id,
  active,
  mode,
  label,
  duration_ms,
  started_at,
  accumulated_paused_ms,
  paused_at,
  updated_at
from public.led_wall_timers;

revoke all on public.led_wall_timer_listings from public, anon, authenticated;
grant select on public.led_wall_timer_listings to anon, authenticated;

notify pgrst, 'reload schema';
