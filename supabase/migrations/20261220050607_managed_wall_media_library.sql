-- Private library originals only. No legacy buckets, scene consumers, or user roles change.
create schema managed_wall_media;
revoke all on schema managed_wall_media from public, anon, authenticated;

create table managed_wall_media.assets (
  venue_id uuid not null references public.venues(id),
  id uuid not null,
  ext text not null check (ext in ('png','jpg','webp','mp4')),
  object_key text generated always as ('media-library/' || venue_id::text || '/' || id::text || '/original.' || ext) stored,
  state text not null default 'uploading' check (state in ('uploading','ready','purging','review','deleted')),
  ref_epoch bigint not null default 0,
  claim_id uuid unique,
  created_at timestamptz not null default now(),
  primary key (venue_id,id), unique (object_key),
  check ((state in ('purging','review','deleted')) = (claim_id is not null))
);
create table managed_wall_media.asset_refs (
  venue_id uuid not null,
  asset_id uuid not null,
  destination text not null check (destination in ('led_scene','vertical_ad','menu_special','server_upload')),
  record_id uuid not null,
  primary key (venue_id,asset_id,destination,record_id),
  foreign key (venue_id,asset_id) references managed_wall_media.assets(venue_id,id) on delete restrict
);
create table managed_wall_media.purge_audit (
  claim_id uuid primary key references managed_wall_media.assets(claim_id) on delete restrict,
  actor_id uuid not null,
  requested_at timestamptz not null default now(),
  outcome text not null default 'claimed' check (outcome in ('claimed','gone','not_verified')),
  checked_at timestamptz
);
alter table managed_wall_media.assets enable row level security;
alter table managed_wall_media.asset_refs enable row level security;
alter table managed_wall_media.purge_audit enable row level security;
alter table managed_wall_media.assets force row level security;
alter table managed_wall_media.asset_refs force row level security;
alter table managed_wall_media.purge_audit force row level security;
revoke all on all tables in schema managed_wall_media from public, anon, authenticated;

create function managed_wall_media.guard_object_identity() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'Managed keys are never reused'; end if;
  if row(new.venue_id,new.id,new.ext) is distinct from row(old.venue_id,old.id,old.ext) then
    raise exception 'Managed key is immutable';
  end if;
  if old.state in ('purging','review','deleted') and
     (new.claim_id is distinct from old.claim_id or new.state in ('uploading','ready')) then
    raise exception 'Deleted or claimed key cannot be opened again';
  end if;
  return new;
end;
$$;
create trigger guard_object before update or delete on managed_wall_media.assets
for each row execute function managed_wall_media.guard_object_identity();

create function managed_wall_media.lock_attachable_asset() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  -- Claim uses the same row lock. Increment the version so a stricter-snapshot
  -- transaction cannot use a pre-attach view once a competing attach commits.
  update managed_wall_media.assets set ref_epoch = ref_epoch + 1
    where venue_id = new.venue_id and id = new.asset_id and state = 'ready';
  if not found then raise exception 'Asset is not available to attach' using errcode = '23514'; end if;
  return new;
end;
$$;
create trigger guard_attachment before insert or update on managed_wall_media.asset_refs
for each row execute function managed_wall_media.lock_attachable_asset();

create function managed_wall_media.claim_purge(p_venue uuid, p_actor uuid, p_asset uuid)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare v_asset managed_wall_media.assets%rowtype; v_claim uuid;
begin
  perform 1 from public.venue_memberships vm
    where vm.venue_id = p_venue and vm.user_id = p_actor and vm.role = 'admin'
    and (vm.menus is null or 'screens' = any(vm.menus)) for share;
  if not found then return jsonb_build_object('status','denied'); end if;
  select * into v_asset from managed_wall_media.assets
    where venue_id = p_venue and id = p_asset for update;
  if not found then return jsonb_build_object('status','unsupported'); end if;
  if v_asset.state = 'deleted' then return jsonb_build_object('status','already_deleted'); end if;
  if v_asset.state <> 'ready' then return jsonb_build_object('status','busy'); end if;
  if exists(select 1 from managed_wall_media.asset_refs where venue_id = p_venue and asset_id = p_asset) then
    return jsonb_build_object('status','in_use');
  end if;
  v_claim := gen_random_uuid();
  update managed_wall_media.assets set state = 'purging', claim_id = v_claim
    where venue_id = p_venue and id = p_asset;
  insert into managed_wall_media.purge_audit(claim_id, actor_id) values (v_claim,p_actor);
  return jsonb_build_object('status','claimed','claimId',v_claim,'bucket','managed-wall-media','key',v_asset.object_key);
end;
$$;

create function managed_wall_media.settle_purge(p_claim uuid, p_outcome text)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if p_outcome is null or p_outcome not in ('gone','not_verified') then raise exception 'Invalid purge outcome'; end if;
  update managed_wall_media.assets set state = case p_outcome when 'gone' then 'deleted' else 'review' end
    where claim_id = p_claim and state = 'purging';
  if not found then raise exception 'Inactive purge claim'; end if;
  update managed_wall_media.purge_audit set outcome = p_outcome, checked_at = clock_timestamp()
    where claim_id = p_claim and outcome = 'claimed';
  if not found then raise exception 'Missing or settled audit record'; end if;
end;
$$;
revoke all on all functions in schema managed_wall_media from public, anon, authenticated;

alter table managed_wall_media.assets
  add column title text not null default 'Untitled' check (char_length(title) between 1 and 120);

-- This bucket contains originals, not published or scheduled assets.
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types,versioning_status)
values ('managed-wall-media','managed-wall-media',false,4194304,
        array['image/png','image/jpeg','image/webp','video/mp4'],'DISABLED');
create policy managed_wall_media_no_direct_access on storage.objects
  as restrictive for all to anon, authenticated
  using (bucket_id <> 'managed-wall-media') with check (bucket_id <> 'managed-wall-media');

grant usage on schema managed_wall_media to service_role;
grant select,insert,update on all tables in schema managed_wall_media to service_role;
grant execute on all functions in schema managed_wall_media to service_role;

-- All calls use a server-derived actor, never a browser-provided user id.
create function public.manage_wall_media_original(p_venue uuid,p_actor uuid,p_operation text,
  p_asset uuid default null,p_title text default null,p_ext text default null,p_claim uuid default null,
  p_outcome text default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_asset managed_wall_media.assets%rowtype;
begin
  if p_operation = 'settle' then
    perform managed_wall_media.settle_purge(p_claim,p_outcome);
    return jsonb_build_object('status','ok');
  end if;
  perform 1 from public.venue_memberships vm join public.venues v on v.id=vm.venue_id
    where vm.venue_id=p_venue and vm.user_id=p_actor and vm.role='admin'
      and (vm.menus is null or 'screens'=any(vm.menus))
      and v.wall_ops_user_id is distinct from p_actor for share of vm,v;
  if not found then return jsonb_build_object('status','denied'); end if;

  if p_operation = 'claim' then return managed_wall_media.claim_purge(p_venue,p_actor,p_asset); end if;
  if p_operation = 'list' then
    return jsonb_build_object('status','ok','rows',coalesce((select jsonb_agg(to_jsonb(t) order by t.created_at desc,t.id)
      from (select id,title,ext,state,created_at from managed_wall_media.assets
            where venue_id=p_venue and state in ('uploading','ready','purging','review')
            order by created_at desc,id limit 501) t),'[]'::jsonb));
  end if;
  if p_operation = 'reserve' then
    insert into managed_wall_media.assets(venue_id,id,ext,title)
      values(p_venue,p_asset,p_ext,p_title) returning * into v_asset;
  elsif p_operation = 'finish' then
    update managed_wall_media.assets set state='ready' where venue_id=p_venue and id=p_asset
      and state='uploading' returning * into v_asset;
  elsif p_operation = 'preview' then
    select * into v_asset from managed_wall_media.assets where venue_id=p_venue and id=p_asset and state='ready';
  else
    return jsonb_build_object('status','unsupported');
  end if;
  if v_asset.id is null then return jsonb_build_object('status','unsupported'); end if;
  return jsonb_build_object('status','ok','key',v_asset.object_key,'ext',v_asset.ext);
end;
$$;
revoke all on function public.manage_wall_media_original(uuid,uuid,text,uuid,text,text,uuid,text)
  from public,anon,authenticated;
grant execute on function public.manage_wall_media_original(uuid,uuid,text,uuid,text,text,uuid,text)
  to service_role;
