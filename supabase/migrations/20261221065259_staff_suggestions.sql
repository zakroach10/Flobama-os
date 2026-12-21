create table public.staff_suggestions (
  id uuid primary key,
  venue_id uuid not null references public.venues(id) on delete cascade,
  submitted_by uuid references auth.users(id) on delete set null,
  title text not null check (char_length(btrim(title)) between 1 and 100),
  details text not null check (char_length(btrim(details)) between 1 and 2000),
  status text not null default 'pending' check (status in ('pending','approved','declined','roadmap')),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  check ((status = 'pending') = (reviewed_at is null))
);

create index staff_suggestions_inbox_idx on public.staff_suggestions (venue_id, status, created_at desc, id);
create index staff_suggestions_submitter_idx on public.staff_suggestions (submitted_by, venue_id, created_at desc, id);
create index staff_suggestions_reviewed_by_idx on public.staff_suggestions (reviewed_by);

alter table public.staff_suggestions enable row level security;
alter table public.staff_suggestions force row level security;
revoke all on public.staff_suggestions from public, anon, authenticated, service_role;
grant select on public.staff_suggestions to service_role;
grant insert (id, venue_id, submitted_by, title, details) on public.staff_suggestions to service_role;
grant update (status, reviewed_by, reviewed_at) on public.staff_suggestions to service_role;

notify pgrst, 'reload schema';
