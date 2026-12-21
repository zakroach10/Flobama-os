-- Private event line items. Only the role-gated staff server reads or writes them.
create table public.event_expenses (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null,
  venue_id uuid not null,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  amount_cents integer not null check (amount_cents between 0 and 99999999),
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  removed_at timestamptz,
  constraint event_expenses_event_venue_fk foreign key (event_id, venue_id)
    references public.events (id, venue_id) on delete cascade
);

create index event_expenses_event_venue_idx on public.event_expenses (event_id, venue_id, id);
create index event_expenses_updated_by_idx on public.event_expenses (updated_by);

alter table public.event_expenses enable row level security;
alter table public.event_expenses force row level security;
revoke all on table public.event_expenses from public, anon, authenticated;
grant select, insert, update on table public.event_expenses to service_role;

create trigger event_expenses_touch
before update on public.event_expenses
for each row execute function public.set_updated_at();

notify pgrst, 'reload schema';
