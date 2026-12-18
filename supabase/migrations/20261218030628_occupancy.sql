-- Independent occupancy client; no images or personal identities are stored.
create table public.occupancy_settings (
  venue_id uuid primary key references public.venues(id) on delete cascade,
  enabled boolean not null default false,
  automatic boolean not null default false,
  interval_minutes integer not null default 5 check (interval_minutes between 1 and 60),
  camera_source_key text,
  ecamm_device_id uuid,
  presets jsonb not null default '[]'::jsonb check (jsonb_typeof(presets) = 'array'),
  return_preset integer check (return_preset between 0 and 99),
  calibrated boolean not null default false,
  request_at timestamptz,
  active_run uuid,
  run_started_at timestamptz,
  last_started_at timestamptz,
  last_seen_at timestamptz,
  client_status text not null default 'Not connected',
  updated_at timestamptz not null default now()
);
create table public.occupancy_client_credentials (
  venue_id uuid primary key references public.venues(id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now()
);
create table public.occupancy_scans (
  id uuid primary key,
  venue_id uuid not null references public.venues(id) on delete cascade,
  captured_at timestamptz not null default now(),
  total integer not null check (total >= 0 and total <= 2000),
  zones jsonb not null check (jsonb_typeof(zones) = 'array')
);
create index occupancy_scans_venue_time on public.occupancy_scans(venue_id, captured_at desc);
alter table public.occupancy_settings enable row level security;
alter table public.occupancy_client_credentials enable row level security;
alter table public.occupancy_scans enable row level security;
revoke all on public.occupancy_settings, public.occupancy_scans, public.occupancy_client_credentials from anon, authenticated, public;
grant select on public.occupancy_settings, public.occupancy_scans to authenticated;
grant all on public.occupancy_settings, public.occupancy_scans, public.occupancy_client_credentials to service_role;
create policy occupancy_settings_staff_read on public.occupancy_settings for select to authenticated using (public.has_venue_role(venue_id, array['admin','manager']::public.staff_role[]));
create policy occupancy_scans_staff_read on public.occupancy_scans for select to authenticated using (public.has_venue_role(venue_id, array['admin','manager']::public.staff_role[]));
-- Credential hashes and all mutations are service-role only. Server actions gate by role and venue.
