-- Private per-show band cost record. Nothing joins this table into the public schedule.
-- Use the role- and menu-gated server actions, not browser PostgREST credentials.
create unique index if not exists events_id_venue_id_key
  on public.events (id, venue_id);

create table public.event_band_costs (
  event_id uuid primary key,
  venue_id uuid not null,
  booked_cents integer check (booked_cents between 0 and 99999999),
  paid_cents integer check (paid_cents between 0 and 99999999),
  -- Opaque source identifier; not the private calendar title, email, or payload.
  source_ref text check (source_ref is null or char_length(btrim(source_ref)) between 1 and 240),
  updated_by uuid references auth.users (id) on delete set null,
  paid_confirmed_by uuid references auth.users (id) on delete set null,
  paid_confirmed_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint event_band_costs_same_venue_fkey foreign key (event_id, venue_id)
    references public.events (id, venue_id) on delete cascade,
  constraint event_band_costs_paid_confirmation_check check (
    (paid_cents is null and paid_confirmed_by is null and paid_confirmed_at is null)
    or (paid_cents is not null and paid_confirmed_at is not null)
  )
);

create index event_band_costs_venue_idx on public.event_band_costs (venue_id);
create unique index event_band_costs_source_idx
  on public.event_band_costs (venue_id, source_ref) where source_ref is not null;

alter table public.event_band_costs enable row level security;
alter table public.event_band_costs force row level security;
revoke all on table public.event_band_costs from public, anon, authenticated;
grant select, insert, update on table public.event_band_costs to service_role;

create trigger event_band_costs_touch
before update on public.event_band_costs
for each row execute function public.set_updated_at();

notify pgrst, 'reload schema';
