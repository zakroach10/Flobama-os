-- Live TV for the venue OBS browser source.
-- Playlist URLs, pasted M3U text, and EPG URLs stay in these tables.
-- The public display reads one selected stream through the service role.
-- Apply on production before merge. This file does not run by itself.

create table if not exists public.live_tv_settings (
  venue_id uuid primary key references public.venues (id) on delete cascade,
  playing boolean not null default false,
  selected_channel_id uuid,
  volume numeric(4, 3) not null default 1.000,
  muted boolean not null default false,
  show_channel_bug boolean not null default true,
  proxy_enabled boolean not null default false,
  proxy_hosts text[] not null default '{}',
  refresh_interval_minutes integer not null default 360,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint live_tv_settings_volume_range check (volume >= 0 and volume <= 1),
  constraint live_tv_settings_refresh_range check (refresh_interval_minutes between 15 and 1440),
  constraint live_tv_settings_proxy_hosts_count check (cardinality(proxy_hosts) <= 40)
);

create table if not exists public.live_tv_playlists (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues (id) on delete cascade,
  label text not null default '',
  source_url text,
  source_text text,
  epg_url text,
  last_refreshed_at timestamptz,
  last_error text,
  last_channel_count integer not null default 0,
  last_epg_at timestamptz,
  last_epg_error text,
  epg_pending boolean not null default false,
  refresh_generation integer not null default 0,
  pending_generation integer,
  pending_started_at timestamptz,
  pending_token text,
  pending_channels_done boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint live_tv_playlists_label_len check (char_length(label) <= 120),
  constraint live_tv_playlists_source check (
    (source_url is not null and char_length(btrim(source_url)) between 8 and 2000)
    or (source_text is not null and char_length(btrim(source_text)) between 1 and 2000000)
  ),
  constraint live_tv_playlists_url_len check (source_url is null or char_length(source_url) <= 2000),
  constraint live_tv_playlists_text_len check (source_text is null or char_length(source_text) <= 2000000),
  constraint live_tv_playlists_epg_len check (epg_url is null or char_length(btrim(epg_url)) between 8 and 2000),
  constraint live_tv_playlists_error_len check (last_error is null or char_length(last_error) <= 300),
  constraint live_tv_playlists_epg_error_len check (last_epg_error is null or char_length(last_epg_error) <= 300),
  constraint live_tv_playlists_count check (last_channel_count >= 0),
  constraint live_tv_playlists_generation check (refresh_generation >= 0)
);

create table if not exists public.live_tv_channels (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues (id) on delete cascade,
  playlist_id uuid not null references public.live_tv_playlists (id) on delete cascade,
  name text not null,
  group_title text,
  tvg_logo text,
  tvg_id text,
  stream_url text not null,
  source_key text not null,
  sort_order integer not null default 0,
  favorite boolean not null default false,
  refresh_generation integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint live_tv_channels_name_len check (char_length(btrim(name)) between 1 and 200),
  constraint live_tv_channels_group_len check (group_title is null or char_length(group_title) <= 120),
  constraint live_tv_channels_logo_len check (tvg_logo is null or char_length(tvg_logo) <= 2000),
  constraint live_tv_channels_tvg_len check (tvg_id is null or char_length(tvg_id) <= 200),
  constraint live_tv_channels_url_len check (char_length(stream_url) between 1 and 4000),
  constraint live_tv_channels_key_len check (char_length(source_key) between 8 and 80),
  constraint live_tv_channels_sort check (sort_order >= 0),
  constraint live_tv_channels_playlist_key unique (playlist_id, source_key),
  constraint live_tv_channels_venue_sort_unique unique (venue_id, sort_order) deferrable initially immediate
);

create table if not exists public.live_tv_epg (
  playlist_id uuid not null references public.live_tv_playlists (id) on delete cascade,
  tvg_id text not null,
  now_title text,
  now_start timestamptz,
  now_stop timestamptz,
  next_title text,
  next_start timestamptz,
  next_stop timestamptz,
  updated_at timestamptz not null default now(),
  primary key (playlist_id, tvg_id),
  constraint live_tv_epg_tvg_len check (char_length(tvg_id) between 1 and 200),
  constraint live_tv_epg_now_len check (now_title is null or char_length(now_title) <= 300),
  constraint live_tv_epg_next_len check (next_title is null or char_length(next_title) <= 300)
);

alter table public.live_tv_settings
  drop constraint if exists live_tv_settings_selected_channel_fkey;

alter table public.live_tv_settings
  add constraint live_tv_settings_selected_channel_fkey
  foreign key (selected_channel_id) references public.live_tv_channels (id) on delete set null;

create index if not exists live_tv_playlists_venue_idx
  on public.live_tv_playlists (venue_id, created_at);

create index if not exists live_tv_channels_venue_sort_idx
  on public.live_tv_channels (venue_id, sort_order);

create index if not exists live_tv_channels_venue_group_idx
  on public.live_tv_channels (venue_id, group_title, sort_order);

create index if not exists live_tv_channels_playlist_gen_idx
  on public.live_tv_channels (playlist_id, refresh_generation);

create index if not exists live_tv_channels_favorites_idx
  on public.live_tv_channels (venue_id, sort_order)
  where favorite;

create index if not exists live_tv_epg_playlist_idx
  on public.live_tv_epg (playlist_id);

drop trigger if exists live_tv_settings_set_updated_at on public.live_tv_settings;
create trigger live_tv_settings_set_updated_at
  before update on public.live_tv_settings
  for each row execute function public.set_updated_at();

drop trigger if exists live_tv_playlists_set_updated_at on public.live_tv_playlists;
create trigger live_tv_playlists_set_updated_at
  before update on public.live_tv_playlists
  for each row execute function public.set_updated_at();

drop trigger if exists live_tv_channels_set_updated_at on public.live_tv_channels;
create trigger live_tv_channels_set_updated_at
  before update on public.live_tv_channels
  for each row execute function public.set_updated_at();

alter table public.live_tv_settings enable row level security;
alter table public.live_tv_settings force row level security;
alter table public.live_tv_playlists enable row level security;
alter table public.live_tv_playlists force row level security;
alter table public.live_tv_channels enable row level security;
alter table public.live_tv_channels force row level security;
alter table public.live_tv_epg enable row level security;
alter table public.live_tv_epg force row level security;

revoke all on public.live_tv_settings from anon, public, authenticated;
revoke all on public.live_tv_playlists from anon, public, authenticated;
revoke all on public.live_tv_channels from anon, public, authenticated;
revoke all on public.live_tv_epg from anon, public, authenticated;

grant select, insert, update, delete on public.live_tv_settings to authenticated;
grant select, insert, update, delete on public.live_tv_playlists to authenticated;
grant select, insert, update, delete on public.live_tv_channels to authenticated;
grant select, insert, update, delete on public.live_tv_epg to authenticated;

drop policy if exists live_tv_settings_staff on public.live_tv_settings;
create policy live_tv_settings_staff
  on public.live_tv_settings for all to authenticated
  using (public.has_venue_role(venue_id, array['admin', 'manager', 'interactor']::public.staff_role[]))
  with check (public.has_venue_role(venue_id, array['admin', 'manager', 'interactor']::public.staff_role[]));

drop policy if exists live_tv_playlists_staff on public.live_tv_playlists;
create policy live_tv_playlists_staff
  on public.live_tv_playlists for all to authenticated
  using (public.has_venue_role(venue_id, array['admin', 'manager', 'interactor']::public.staff_role[]))
  with check (public.has_venue_role(venue_id, array['admin', 'manager', 'interactor']::public.staff_role[]));

drop policy if exists live_tv_channels_staff on public.live_tv_channels;
create policy live_tv_channels_staff
  on public.live_tv_channels for all to authenticated
  using (public.has_venue_role(venue_id, array['admin', 'manager', 'interactor']::public.staff_role[]))
  with check (public.has_venue_role(venue_id, array['admin', 'manager', 'interactor']::public.staff_role[]));

drop policy if exists live_tv_epg_staff on public.live_tv_epg;
create policy live_tv_epg_staff
  on public.live_tv_epg for all to authenticated
  using (
    exists (
      select 1
      from public.live_tv_playlists p
      where p.id = playlist_id
        and public.has_venue_role(p.venue_id, array['admin', 'manager', 'interactor']::public.staff_role[])
    )
  )
  with check (
    exists (
      select 1
      from public.live_tv_playlists p
      where p.id = playlist_id
        and public.has_venue_role(p.venue_id, array['admin', 'manager', 'interactor']::public.staff_role[])
    )
  );

-- Published generation only, so a refresh in progress does not flash a partial list.
create or replace function public.live_tv_channel_page(
  p_venue_id uuid,
  p_search text,
  p_group text,
  p_favorites boolean,
  p_limit integer,
  p_offset integer
)
returns table (
  id uuid,
  name text,
  group_title text,
  tvg_id text,
  tvg_logo text,
  favorite boolean,
  sort_order integer,
  now_title text,
  now_start timestamptz,
  now_stop timestamptz,
  next_title text,
  next_start timestamptz,
  next_stop timestamptz,
  total_count bigint
)
language sql
stable
security invoker
set search_path = public
as $$
  with filtered as (
    select
      c.id,
      c.name,
      c.group_title,
      c.tvg_id,
      c.tvg_logo,
      c.favorite,
      c.sort_order,
      e.now_title,
      e.now_start,
      e.now_stop,
      e.next_title,
      e.next_start,
      e.next_stop
    from public.live_tv_channels c
    join public.live_tv_playlists p on p.id = c.playlist_id
    left join public.live_tv_epg e
      on e.playlist_id = c.playlist_id
     and e.tvg_id = c.tvg_id
     and c.tvg_id is not null
     and c.tvg_id <> ''
    where c.venue_id = p_venue_id
      and c.refresh_generation = p.refresh_generation
      and (
        nullif(btrim(coalesce(p_search, '')), '') is null
        or c.name ilike '%' || replace(replace(btrim(p_search), '%', ''), '_', '') || '%'
        or coalesce(c.tvg_id, '') ilike '%' || replace(replace(btrim(p_search), '%', ''), '_', '') || '%'
        or coalesce(c.group_title, '') ilike '%' || replace(replace(btrim(p_search), '%', ''), '_', '') || '%'
      )
      and (
        p_group is null
        or (p_group = '' and c.group_title is null)
        or c.group_title = p_group
      )
      and (coalesce(p_favorites, false) = false or c.favorite)
  ),
  counted as (
    select count(*)::bigint as total_count from filtered
  )
  select
    f.id,
    f.name,
    f.group_title,
    f.tvg_id,
    f.tvg_logo,
    f.favorite,
    f.sort_order,
    f.now_title,
    f.now_start,
    f.now_stop,
    f.next_title,
    f.next_start,
    f.next_stop,
    c.total_count
  from filtered f
  cross join counted c
  order by f.sort_order asc, f.name asc, f.id asc
  limit least(greatest(coalesce(p_limit, 40), 1), 80)
  offset least(greatest(coalesce(p_offset, 0), 0), 200000);
$$;

create or replace function public.live_tv_groups(p_venue_id uuid)
returns table (group_title text, channel_count bigint)
language sql
stable
security invoker
set search_path = public
as $$
  select coalesce(c.group_title, '') as group_title, count(*)::bigint as channel_count
  from public.live_tv_channels c
  join public.live_tv_playlists p on p.id = c.playlist_id
  where c.venue_id = p_venue_id
    and c.refresh_generation = p.refresh_generation
  group by coalesce(c.group_title, '')
  order by count(*) desc, coalesce(c.group_title, '')
  limit 500;
$$;

create or replace function public.live_tv_move_channel(
  p_channel_id uuid,
  p_direction integer,
  p_search text,
  p_group text,
  p_favorites boolean
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_venue uuid;
  v_sort integer;
  v_other uuid;
  v_other_sort integer;
begin
  if p_direction <> -1 and p_direction <> 1 then
    raise exception 'invalid direction';
  end if;

  select c.venue_id, c.sort_order
    into v_venue, v_sort
  from public.live_tv_channels c
  join public.live_tv_playlists p on p.id = c.playlist_id
  where c.id = p_channel_id
    and c.refresh_generation = p.refresh_generation;

  if v_venue is null then
    raise exception 'channel not found';
  end if;

  select c.id, c.sort_order
    into v_other, v_other_sort
  from public.live_tv_channels c
  join public.live_tv_playlists p on p.id = c.playlist_id
  where c.venue_id = v_venue
    and c.refresh_generation = p.refresh_generation
    and (
      nullif(btrim(coalesce(p_search, '')), '') is null
      or c.name ilike '%' || replace(replace(btrim(p_search), '%', ''), '_', '') || '%'
      or coalesce(c.tvg_id, '') ilike '%' || replace(replace(btrim(p_search), '%', ''), '_', '') || '%'
      or coalesce(c.group_title, '') ilike '%' || replace(replace(btrim(p_search), '%', ''), '_', '') || '%'
    )
    and (
      p_group is null
      or (p_group = '' and c.group_title is null)
      or c.group_title = p_group
    )
    and (coalesce(p_favorites, false) = false or c.favorite)
    and (
      (p_direction < 0 and c.sort_order < v_sort)
      or (p_direction > 0 and c.sort_order > v_sort)
    )
  order by
    case when p_direction < 0 then c.sort_order end desc,
    case when p_direction > 0 then c.sort_order end asc
  limit 1;

  if v_other is null or v_other_sort = v_sort then
    return;
  end if;

  set constraints live_tv_channels_venue_sort_unique deferred;
  update public.live_tv_channels
  set sort_order = case id when p_channel_id then v_other_sort else v_sort end
  where id in (p_channel_id, v_other);
end;
$$;

create or replace function public.live_tv_apply_order(p_ids uuid[])
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_count integer;
  v_orders integer[];
begin
  if p_ids is null or cardinality(p_ids) < 2 or cardinality(p_ids) > 80 then
    raise exception 'invalid order';
  end if;
  if (select count(distinct x) from unnest(p_ids) as x) <> cardinality(p_ids) then
    raise exception 'invalid order';
  end if;

  select count(*)::integer, array_agg(c.sort_order order by c.sort_order)
    into v_count, v_orders
  from public.live_tv_channels c
  where c.id = any (p_ids);

  if v_count <> cardinality(p_ids) then
    raise exception 'channel not found';
  end if;

  set constraints live_tv_channels_venue_sort_unique deferred;
  update public.live_tv_channels c
  set sort_order = v_orders[u.ord::integer]
  from unnest(p_ids) with ordinality as u(id, ord)
  where c.id = u.id;
end;
$$;

revoke all on function public.live_tv_channel_page(uuid, text, text, boolean, integer, integer) from public, anon;
revoke all on function public.live_tv_groups(uuid) from public, anon;
revoke all on function public.live_tv_move_channel(uuid, integer, text, text, boolean) from public, anon;
revoke all on function public.live_tv_apply_order(uuid[]) from public, anon;

grant execute on function public.live_tv_channel_page(uuid, text, text, boolean, integer, integer) to authenticated;
grant execute on function public.live_tv_groups(uuid) to authenticated;
grant execute on function public.live_tv_move_channel(uuid, integer, text, text, boolean) to authenticated;
grant execute on function public.live_tv_apply_order(uuid[]) to authenticated;
