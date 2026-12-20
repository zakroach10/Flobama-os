-- Apply only after flobama-job-positions-foundation.sql, in a migration rehearsal first.
-- This slice manages position templates. It deliberately cannot assign them.
begin;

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

commit;
