-- FloBama Food Challenge.
-- GoHighLevel stays the source of truth for the contact, the waiver, and result tags.
-- This table only records the attempt so Start, Won, and Lost cannot double-submit.
-- The wall clock is still public.led_wall_timers (one timer). This table does not tick.
-- Apply manually in the Supabase SQL editor. This migration is not applied by the app change.

create table if not exists public.food_challenge_attempts (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues (id) on delete cascade,
  ghl_contact_id text not null
    check (char_length(btrim(ghl_contact_id)) between 1 and 80),
  participant_name text not null
    check (char_length(btrim(participant_name)) between 1 and 120),
  email text
    check (email is null or char_length(email) <= 320),
  phone text
    check (phone is null or char_length(phone) <= 40),
  status text not null
    check (status in ('in_progress', 'won', 'lost')),
  countdown_ms integer not null
    check (countdown_ms >= 1000 and countdown_ms <= 43200000),
  wall_label text not null
    check (char_length(wall_label) between 1 and 80),
  timer_started_at timestamptz,
  result_tag text
    check (result_tag is null or result_tag in ('Challenge Won', 'Challenge Lost')),
  tag_sync_status text not null default 'pending'
    check (tag_sync_status in ('pending', 'synced', 'failed')),
  tag_sync_error text
    check (tag_sync_error is null or char_length(tag_sync_error) <= 500),
  tag_synced_at timestamptz,
  ghl_opportunity_id text
    check (ghl_opportunity_id is null or char_length(ghl_opportunity_id) <= 80),
  ghl_opportunity_count integer not null default 0
    check (ghl_opportunity_count >= 0 and ghl_opportunity_count <= 100),
  started_by text
    check (started_by is null or char_length(started_by) <= 120),
  result_by text
    check (result_by is null or char_length(result_by) <= 120),
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint food_challenge_attempts_result_shape check (
    (
      status = 'in_progress'
      and result_tag is null
      and finished_at is null
      and tag_synced_at is null
    )
    or (
      status = 'won'
      and result_tag = 'Challenge Won'
      and finished_at is not null
    )
    or (
      status = 'lost'
      and result_tag = 'Challenge Lost'
      and finished_at is not null
    )
  )
);

create unique index if not exists food_challenge_attempts_one_per_contact
  on public.food_challenge_attempts (venue_id, ghl_contact_id);

create unique index if not exists food_challenge_attempts_one_open_per_venue
  on public.food_challenge_attempts (venue_id)
  where status = 'in_progress';

drop trigger if exists food_challenge_attempts_set_updated_at on public.food_challenge_attempts;
create trigger food_challenge_attempts_set_updated_at
  before update on public.food_challenge_attempts
  for each row execute function public.set_updated_at();

alter table public.food_challenge_attempts enable row level security;
alter table public.food_challenge_attempts force row level security;
revoke all on public.food_challenge_attempts from anon, public, authenticated;
grant select, insert, update, delete on public.food_challenge_attempts to authenticated;

drop policy if exists food_challenge_attempts_staff on public.food_challenge_attempts;
create policy food_challenge_attempts_staff
  on public.food_challenge_attempts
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

-- Latest waiver-signed webhook per contact. Search can lag the tag by a few seconds.
-- A signal does not grant Start; Start re-reads the contact.
create table if not exists public.food_challenge_waiver_signals (
  venue_id uuid not null references public.venues (id) on delete cascade,
  ghl_contact_id text not null
    check (char_length(btrim(ghl_contact_id)) between 1 and 80),
  participant_name text not null default ''
    check (char_length(participant_name) <= 120),
  email text
    check (email is null or char_length(email) <= 320),
  phone text
    check (phone is null or char_length(phone) <= 40),
  received_at timestamptz not null default now(),
  primary key (venue_id, ghl_contact_id)
);

alter table public.food_challenge_waiver_signals enable row level security;
alter table public.food_challenge_waiver_signals force row level security;
revoke all on public.food_challenge_waiver_signals from anon, public, authenticated;
grant select, insert, update, delete on public.food_challenge_waiver_signals to authenticated;

drop policy if exists food_challenge_waiver_signals_staff on public.food_challenge_waiver_signals;
create policy food_challenge_waiver_signals_staff
  on public.food_challenge_waiver_signals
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

notify pgrst, 'reload schema';
