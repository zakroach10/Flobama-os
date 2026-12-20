-- Dormant foundation: no seed, effective permission, API grant, or legacy membership rewrite.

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

-- Apply only after flobama-job-positions-foundation.sql, in a migration rehearsal first.
-- This slice manages position templates. It deliberately cannot assign them.

alter table public.job_positions
  add column role_bundle public.staff_role,
  add constraint job_position_bundle_check check (role_bundle is null or (role_bundle in ('manager','viewer') and cardinality(permissions) = 0)),
  add constraint job_position_non_null_grants check (
    array_position(menus, null) is null and array_position(permissions, null) is null
  );

create table public.job_position_template_audit (
  id bigint generated always as identity primary key,
  venue_id uuid not null references public.venues(id) on delete cascade,
  actor_id uuid not null,
  position_id uuid not null,
  previous jsonb,
  current_value jsonb not null,
  saved_at timestamptz not null default now()
);
alter table public.job_position_template_audit enable row level security;
alter table public.job_position_template_audit force row level security;
revoke all on public.job_position_template_audit from public, anon, authenticated, service_role;

-- Only the application service role can expose these RPCs. The actor value must
-- come from the application's verified staff session, never from a form body.
create function public.job_position_admin_list(p_venue_id uuid, p_actor_id uuid)
returns table (id uuid, name text, menus text[], permissions text[], revision bigint, role_bundle public.staff_role)
language plpgsql security definer stable set search_path = '' as $$
begin
  if not exists (select 1 from public.venue_memberships m
    where m.venue_id = p_venue_id and m.user_id = p_actor_id and m.role = 'admin'
      and not exists (select 1 from public.venues v where v.id = p_venue_id and v.wall_ops_user_id = p_actor_id)) then
    raise exception using errcode = '42501', message = 'Only venue admins can view job positions.';
  end if;
  return query select p.id, p.name, p.menus, p.permissions, p.revision, p.role_bundle
    from public.job_positions p where p.venue_id = p_venue_id order by lower(p.name);
end;
$$;

create function public.job_position_admin_save(
  p_venue_id uuid, p_actor_id uuid, p_position_id uuid, p_revision bigint,
  p_name text, p_menus text[], p_permissions text[], p_role_bundle public.staff_role
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  previous public.job_positions%rowtype;
  saved public.job_positions%rowtype;
  grant_item text;
begin
  perform 1 from public.venue_memberships m
    where m.venue_id = p_venue_id and m.user_id = p_actor_id and m.role = 'admin'
      and not exists (select 1 from public.venues v where v.id = p_venue_id and v.wall_ops_user_id = p_actor_id) for share;
  if not found then
    raise exception using errcode = '42501', message = 'Only venue admins can manage job positions.';
  end if;
  if p_name is null or p_name <> btrim(p_name) or char_length(p_name) not between 1 and 80 or
     p_menus is null or p_permissions is null or cardinality(p_menus) > 14 or cardinality(p_permissions) > 4 or
     array_position(p_menus, null) is not null or array_position(p_permissions, null) is not null then
    raise exception using errcode = '22023', message = 'Invalid job position.';
  end if;
  if cardinality(p_menus) <> (select count(distinct val) from unnest(p_menus) as g(val)) or
     cardinality(p_permissions) <> (select count(distinct val) from unnest(p_permissions) as g(val)) then
    raise exception using errcode = '22023', message = 'Duplicate menus or actions are not allowed.';
  end if;
  if p_role_bundle is not null and cardinality(array_remove(p_menus, 'spoton')) = 0 then
    raise exception using errcode = '22023', message = 'Choose an internal menu for the staff member to land on.';
  end if;
  if p_role_bundle = 'viewer' and p_menus && array['booking','social','audience','server']::text[] then
    raise exception using errcode = '22023', message = 'A Viewer position cannot include Manager-only menus.';
  end if;
  foreach grant_item in array p_permissions loop
    if not coalesce((case grant_item
      when 'programming.edit' then 'programming'
      when 'cameras.move' then 'cameras'
      when 'production.operate' then 'production'
      when 'wall.take' then 'screens'
    end) = any(p_menus), false) then
      raise exception using errcode = '22023', message = 'An action requires its matching menu.';
    end if;
  end loop;
  if p_position_id is null then
    if p_revision is not null then raise exception using errcode = '22023', message = 'A new position cannot have a revision.'; end if;
    insert into public.job_positions (venue_id, name, menus, permissions, role_bundle)
      values (p_venue_id, p_name, p_menus, p_permissions, p_role_bundle) returning * into saved;
  else
    select * into previous from public.job_positions
      where venue_id = p_venue_id and id = p_position_id for update;
    if not found or p_revision is distinct from previous.revision then
      raise exception using errcode = '40001', message = 'Position not found or changed. Refresh and try again.';
    end if;
    -- No assignment writers are enabled. Guard even if a staged assignment exists.
    if exists (select 1 from public.job_position_assignments where venue_id = p_venue_id and position_id = p_position_id) then
      raise exception using errcode = '55000', message = 'This position has assigned staff and cannot be edited here.';
    end if;
    update public.job_positions set name = p_name, menus = p_menus, permissions = p_permissions, role_bundle = p_role_bundle,
        revision = revision + 1, updated_at = now()
      where venue_id = p_venue_id and id = p_position_id returning * into saved;
  end if;
  insert into public.job_position_template_audit (venue_id, actor_id, position_id, previous, current_value)
  values (p_venue_id, p_actor_id, saved.id, case when p_position_id is not null then to_jsonb(previous) end, to_jsonb(saved));
end;
$$;

revoke all on function public.job_position_admin_list(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.job_position_admin_save(uuid, uuid, uuid, bigint, text, text[], text[], public.staff_role) from public, anon, authenticated, service_role;
grant execute on function public.job_position_admin_list(uuid, uuid) to service_role;
grant execute on function public.job_position_admin_save(uuid, uuid, uuid, bigint, text, text[], text[], public.staff_role) to service_role;

-- Apply only after Job Position templates, in an isolated rehearsal first.
-- Role bundles use the installed authorization model. Menus are navigation, not extra permissions.

alter table public.job_position_assignments
  add column prior_role public.staff_role,
  add column prior_menus text[],
  add constraint job_position_prior_regular_staff check (prior_role in ('manager','viewer'));

create table public.job_position_assignment_audit (
  id bigint generated always as identity primary key,
  venue_id uuid not null references public.venues(id) on delete cascade,
  actor_id uuid not null,
  target_id uuid not null,
  previous_position_id uuid,
  current_position_id uuid,
  previous_role public.staff_role not null,
  resulting_role public.staff_role not null,
  previous_menus text[],
  current_menus text[],
  saved_at timestamptz not null default now()
);
alter table public.job_position_assignment_audit enable row level security;
alter table public.job_position_assignment_audit force row level security;
revoke all on public.job_position_assignment_audit from public, anon, authenticated, service_role;

-- Guard legacy settings/API writes; the assignment RPC first sets the selected
-- template, then updates membership to the exact projection in the same transaction.
create function public.enforce_job_position_membership()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  expected_role public.staff_role;
  expected_menus text[];
begin
  select p.role_bundle, p.menus into expected_role, expected_menus
    from public.job_position_assignments a left join public.job_positions p
      on (p.venue_id, p.id) = (a.venue_id, a.position_id)
    where (a.venue_id, a.user_id) = (old.venue_id, old.user_id);
  if found and (expected_role is null or new.role is distinct from expected_role or
      new.menus is distinct from expected_menus or new.user_id is distinct from old.user_id or new.venue_id is distinct from old.venue_id) then
    raise exception using errcode = '23514', message = 'Remove the job position before changing this staff member’s access.';
  end if;
  return new;
end;
$$;
create trigger enforce_job_position_membership
  before update of role, menus, user_id, venue_id on public.venue_memberships
  for each row execute function public.enforce_job_position_membership();
revoke all on function public.enforce_job_position_membership() from public, anon, authenticated, service_role;

create function public.prevent_assigned_wall_account()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.wall_ops_user_id is distinct from old.wall_ops_user_id and exists (
    select 1 from public.job_position_assignments where venue_id = new.id and user_id = new.wall_ops_user_id
  ) then raise exception using errcode = '23514', message = 'Remove the job position before marking this account as the dedicated wall login.'; end if;
  return new;
end;
$$;
create trigger prevent_assigned_wall_account before update of wall_ops_user_id on public.venues
  for each row execute function public.prevent_assigned_wall_account();
revoke all on function public.prevent_assigned_wall_account() from public, anon, authenticated, service_role;

create function public.job_position_admin_assignments(p_venue_id uuid, p_actor_id uuid)
returns table (user_id uuid, position_id uuid)
language plpgsql security definer stable set search_path = '' as $$
begin
  if not exists(select 1 from public.venue_memberships m where m.venue_id = p_venue_id and m.user_id = p_actor_id and m.role = 'admin'
      and not exists (select 1 from public.venues v where v.id = p_venue_id and v.wall_ops_user_id = p_actor_id)) then
    raise exception using errcode = '42501', message = 'Only venue admins can view job positions.';
  end if;
  return query select a.user_id, a.position_id from public.job_position_assignments a where a.venue_id = p_venue_id;
end;
$$;

create function public.job_position_admin_assign(
  p_venue_id uuid, p_actor_id uuid, p_target_id uuid, p_position_id uuid,
  p_revision bigint, p_expected_position_id uuid, p_wall_ops_email text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  staff public.venue_memberships%rowtype;
  assignment public.job_position_assignments%rowtype;
  position public.job_positions%rowtype;
  next_role public.staff_role;
  next_menus text[];
  fallback_role public.staff_role;
  fallback_menus text[];
  configured_wall uuid;
  target_email text;
begin
  perform 1 from public.venue_memberships
    where venue_id = p_venue_id and user_id = p_actor_id and role = 'admin' for share;
  if found and exists (select 1 from auth.users u where u.id = p_actor_id and lower(btrim(u.email)) = p_wall_ops_email) then
    raise exception using errcode = '42501', message = 'The wall login cannot manage job positions.';
  end if;
  if not found or p_actor_id = p_target_id then
    raise exception using errcode = '42501', message = 'Only venue admins can assign job positions to other staff.';
  end if;
  select wall_ops_user_id into configured_wall from public.venues where id = p_venue_id for share;
  if configured_wall = p_actor_id then
    raise exception using errcode = '42501', message = 'The wall login cannot manage job positions.';
  end if;
  select * into staff from public.venue_memberships where venue_id = p_venue_id and user_id = p_target_id for update;
  select lower(btrim(email)) into target_email from auth.users where id = p_target_id;
  if staff.role is null or staff.role not in ('manager','viewer') or configured_wall = p_target_id or
    target_email is null or target_email = 'zak@view360.marketing' or target_email = p_wall_ops_email then
    raise exception using errcode = '42501', message = 'This account cannot use Job Positions.';
  end if;
  select * into assignment from public.job_position_assignments
    where venue_id = p_venue_id and user_id = p_target_id for update;
  if assignment.position_id is distinct from p_expected_position_id then
    raise exception using errcode = '40001', message = 'The assignment changed. Refresh and try again.';
  end if;
  if assignment.position_id is null then
    fallback_role := staff.role;
    fallback_menus := staff.menus;
  else
    if assignment.prior_role is null then
      raise exception using errcode = '55000', message = 'Original staff access needs review.';
    end if;
    fallback_role := assignment.prior_role;
    fallback_menus := assignment.prior_menus;
  end if;
  if p_position_id is null then
    if assignment.position_id is null or p_revision is not null then
      raise exception using errcode = '22023', message = 'No assignment to remove.';
    end if;
    delete from public.job_position_assignments where venue_id = p_venue_id and user_id = p_target_id;
    next_role := fallback_role;
    next_menus := fallback_menus;
  else
    select * into position from public.job_positions
      where venue_id = p_venue_id and id = p_position_id for update;
    if not found or p_revision is distinct from position.revision then
      raise exception using errcode = '40001', message = 'This position changed. Refresh and try again.';
    end if;
    if position.role_bundle is null or (fallback_role = 'viewer' and position.role_bundle = 'manager') then
      raise exception using errcode = '42501', message = 'Choose a template no broader than the original role.';
    end if;
    if not (position.menus <@ coalesce(fallback_menus, case when fallback_role = 'viewer' then
      array['dashboard','programming','screens','cameras','production','ticketing','spoton','artists','settings','customer']::text[]
      else array['dashboard','programming','booking','social','audience','screens','cameras','production','ticketing','spoton','artists','settings','server','customer']::text[] end)) then
      raise exception using errcode = '42501', message = 'A template cannot open menus the original staff access did not allow.';
    end if;
    if cardinality(array_remove(position.menus, 'spoton')) = 0 or
       (position.role_bundle = 'viewer' and position.menus && array['booking','social','audience','server']::text[]) then
      raise exception using errcode = '42501', message = 'This template does not have valid menus for the selected role.';
    end if;
    next_role := position.role_bundle;
    next_menus := position.menus;
    insert into public.job_position_assignments (venue_id, user_id, position_id, prior_role, prior_menus)
      values (p_venue_id, p_target_id, p_position_id, fallback_role, fallback_menus)
      on conflict (venue_id, user_id) do update set position_id = excluded.position_id, assigned_at = now();
  end if;
  update public.venue_memberships set role = next_role, menus = next_menus
    where venue_id = p_venue_id and user_id = p_target_id;
  insert into public.job_position_assignment_audit (
    venue_id, actor_id, target_id, previous_position_id, current_position_id, previous_role,
    resulting_role, previous_menus, current_menus
  ) values (
    p_venue_id, p_actor_id, p_target_id, assignment.position_id, p_position_id,
    staff.role, next_role, staff.menus, next_menus
  );
end;
$$;

revoke all on function public.job_position_admin_assignments(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.job_position_admin_assign(uuid, uuid, uuid, uuid, bigint, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.job_position_admin_assignments(uuid, uuid) to service_role;
grant execute on function public.job_position_admin_assign(uuid, uuid, uuid, uuid, bigint, uuid, text) to service_role;