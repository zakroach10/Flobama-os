-- Dormant foundation: no seed, effective permission, API grant, or legacy membership rewrite.
begin;

create table public.job_positions (
  venue_id uuid not null references public.venues(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 80),
  menus text[] not null default '{}',
  permissions text[] not null default '{}',
  revision bigint not null default 1 check (revision > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (venue_id, id),
  check (menus <@ array['dashboard','programming','booking','social','audience','screens','cameras','production','ticketing','spoton','artists','settings','server','customer']::text[]),
  check (permissions <@ array['programming.edit','cameras.move','production.operate','wall.take']::text[])
);
create unique index job_positions_venue_name_key on public.job_positions (venue_id, lower(name));

create table public.job_position_assignments (
  venue_id uuid not null,
  user_id uuid not null,
  position_id uuid not null,
  assigned_at timestamptz not null default now(),
  primary key (venue_id, user_id),
  foreign key (venue_id, user_id) references public.venue_memberships(venue_id, user_id) on delete cascade,
  foreign key (venue_id, position_id) references public.job_positions(venue_id, id) deferrable initially deferred
);
create index job_position_assignments_position_idx on public.job_position_assignments (venue_id, position_id);

create function public.guard_job_position_assignment()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  membership_role public.staff_role;
  wall_user_id uuid;
begin
  select v.wall_ops_user_id into wall_user_id from public.venues v where v.id = new.venue_id for share;
  select m.role into membership_role from public.venue_memberships m
    where m.venue_id = new.venue_id and m.user_id = new.user_id for update;
  if membership_role is null or membership_role not in ('manager','viewer') or wall_user_id = new.user_id then
    raise exception using errcode = '23514', message = 'This account cannot be assigned a job position.';
  end if;
  return new;
end;
$$;

create trigger job_position_assignments_protect_accounts
  before insert or update on public.job_position_assignments
  for each row execute function public.guard_job_position_assignment();

alter table public.job_positions enable row level security;
alter table public.job_positions force row level security;
alter table public.job_position_assignments enable row level security;
alter table public.job_position_assignments force row level security;
revoke all on public.job_positions, public.job_position_assignments from public, anon, authenticated, service_role;
revoke all on function public.guard_job_position_assignment() from public, anon, authenticated, service_role;

commit;
