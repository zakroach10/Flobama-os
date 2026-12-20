-- Internal, read through a venue-admin server gate. No direct end-user grants.
create table public.calendar_show_history (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues(id) on delete cascade,
  source_ref text not null check (char_length(source_ref) between 1 and 240),
  occurrence_key text not null check (char_length(occurrence_key) between 1 and 400),
  title text not null check (char_length(title) between 1 and 400),
  artist_name text check (artist_name is null or char_length(artist_name) between 1 and 300),
  local_day date not null,
  starts_at timestamptz,
  calendar_fee_cents integer check (calendar_fee_cents between 0 and 100000000),
  paid_cents integer check (paid_cents between 0 and 100000000),
  paid_confirmed_at timestamptz,
  paid_confirmed_by uuid,
  linked_event_id uuid references public.events(id) on delete set null,
  imported_at timestamptz not null default now(),
  unique (venue_id, source_ref),
  unique (venue_id, occurrence_key),
  unique (venue_id, linked_event_id),
  check ((paid_cents is null) = (paid_confirmed_at is null)),
  check ((paid_cents is null) = (paid_confirmed_by is null)),
  check (linked_event_id is null or paid_cents is null)
);
create index calendar_show_history_venue_date_idx on public.calendar_show_history (venue_id,local_day desc);
alter table public.calendar_show_history enable row level security;
alter table public.calendar_show_history force row level security;
revoke all on public.calendar_show_history from public, anon, authenticated;
grant select,insert,update on public.calendar_show_history to service_role;

create function public.check_calendar_history_venue() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.linked_event_id is not null and not exists (
    select 1 from public.events e where e.id=new.linked_event_id and e.venue_id=new.venue_id
  ) then raise exception 'Calendar event belongs to another venue'; end if;
  return new;
end
$$;
revoke all on function public.check_calendar_history_venue() from public, anon, authenticated;
create trigger check_calendar_history_venue before insert or update of venue_id,linked_event_id
on public.calendar_show_history for each row execute function public.check_calendar_history_venue();

notify pgrst, 'reload schema';
