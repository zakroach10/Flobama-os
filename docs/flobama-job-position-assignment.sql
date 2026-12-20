-- Apply only after Job Position templates, in an isolated rehearsal first.
-- Role bundles use the installed authorization model. Menus are navigation, not extra permissions.
begin;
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
commit;
