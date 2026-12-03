-- Live TV admin timed out because listing 10k+ channels ran as the
-- authenticated role (statement_timeout 8s) with has_venue_role() per row.
-- This replaces the list functions so the membership check happens once,
-- and stores playback extras that must not be sent to the browser.

alter table public.live_tv_settings
  add column if not exists external_kind text,
  add column if not exists external_youtube_id text,
  add column if not exists external_headers jsonb,
  add column if not exists external_subtitles jsonb;

alter table public.live_tv_settings
  drop constraint if exists live_tv_settings_external_kind_check;
alter table public.live_tv_settings
  add constraint live_tv_settings_external_kind_check
  check (external_kind is null or external_kind in ('hls', 'file', 'youtube'));

alter table public.live_tv_settings
  drop constraint if exists live_tv_settings_external_youtube_len;
alter table public.live_tv_settings
  add constraint live_tv_settings_external_youtube_len
  check (external_youtube_id is null or char_length(external_youtube_id) <= 20);

create index if not exists live_tv_channels_venue_gen_sort_idx
  on public.live_tv_channels (venue_id, refresh_generation, sort_order, id);

create index if not exists live_tv_channels_playlist_gen_sort_idx
  on public.live_tv_channels (playlist_id, refresh_generation, sort_order);

create table if not exists public.live_tv_stremio_manifests (
  venue_id uuid not null references public.venues (id) on delete cascade,
  addon_id text not null,
  manifest jsonb not null,
  fetched_at timestamptz not null default now(),
  primary key (venue_id, addon_id),
  constraint live_tv_stremio_manifests_id_len check (char_length(addon_id) between 1 and 160)
);

alter table public.live_tv_stremio_manifests enable row level security;
alter table public.live_tv_stremio_manifests force row level security;
revoke all on public.live_tv_stremio_manifests from anon, public, authenticated;
grant select, insert, update, delete on public.live_tv_stremio_manifests to authenticated;

-- One membership lookup, reused by policies. Security definer so the
-- policy does not call has_venue_role once per channel row.
create or replace function public.live_tv_staff_venue_ids()
returns table (venue_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select m.venue_id
  from public.venue_memberships m
  where m.user_id = (select auth.uid())
    and m.role = any (array['admin', 'manager', 'interactor']::public.staff_role[]);
$$;

revoke all on function public.live_tv_staff_venue_ids() from public, anon;
grant execute on function public.live_tv_staff_venue_ids() to authenticated, service_role;

drop policy if exists live_tv_settings_staff on public.live_tv_settings;
create policy live_tv_settings_staff
  on public.live_tv_settings for all to authenticated
  using (venue_id in (select ids.venue_id from public.live_tv_staff_venue_ids() ids))
  with check (venue_id in (select ids.venue_id from public.live_tv_staff_venue_ids() ids));

drop policy if exists live_tv_playlists_staff on public.live_tv_playlists;
create policy live_tv_playlists_staff
  on public.live_tv_playlists for all to authenticated
  using (venue_id in (select ids.venue_id from public.live_tv_staff_venue_ids() ids))
  with check (venue_id in (select ids.venue_id from public.live_tv_staff_venue_ids() ids));

drop policy if exists live_tv_channels_staff on public.live_tv_channels;
create policy live_tv_channels_staff
  on public.live_tv_channels for all to authenticated
  using (venue_id in (select ids.venue_id from public.live_tv_staff_venue_ids() ids))
  with check (venue_id in (select ids.venue_id from public.live_tv_staff_venue_ids() ids));

drop policy if exists live_tv_epg_staff on public.live_tv_epg;
create policy live_tv_epg_staff
  on public.live_tv_epg for all to authenticated
  using (
    playlist_id in (
      select p.id
      from public.live_tv_playlists p
      where p.venue_id in (select ids.venue_id from public.live_tv_staff_venue_ids() ids)
    )
  )
  with check (
    playlist_id in (
      select p.id
      from public.live_tv_playlists p
      where p.venue_id in (select ids.venue_id from public.live_tv_staff_venue_ids() ids)
    )
  );

drop policy if exists live_tv_stremio_staff on public.live_tv_stremio;
create policy live_tv_stremio_staff
  on public.live_tv_stremio for all to authenticated
  using (venue_id in (select ids.venue_id from public.live_tv_staff_venue_ids() ids))
  with check (venue_id in (select ids.venue_id from public.live_tv_staff_venue_ids() ids));

drop policy if exists live_tv_stremio_manifests_staff on public.live_tv_stremio_manifests;
create policy live_tv_stremio_manifests_staff
  on public.live_tv_stremio_manifests for all to authenticated
  using (venue_id in (select ids.venue_id from public.live_tv_staff_venue_ids() ids))
  with check (venue_id in (select ids.venue_id from public.live_tv_staff_venue_ids() ids));

drop function if exists public.live_tv_channel_page(uuid, text, text, boolean, integer, integer);

create function public.live_tv_channel_page(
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
security definer
set search_path = public
as $$
  with allowed as (
    select 1 as ok
    where coalesce(auth.role(), '') = 'service_role'
       or exists (
         select 1 from public.live_tv_staff_venue_ids() ids where ids.venue_id = p_venue_id
       )
  ),
  matched as (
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
    from allowed
    join public.live_tv_channels c on true
    join public.live_tv_playlists p
      on p.id = c.playlist_id
     and p.refresh_generation = c.refresh_generation
    left join public.live_tv_epg e
      on e.playlist_id = c.playlist_id
     and e.tvg_id = c.tvg_id
     and c.tvg_id is not null
     and c.tvg_id <> ''
    where c.venue_id = p_venue_id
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
    select count(*)::bigint as total_count from matched
  )
  select
    m.id,
    m.name,
    m.group_title,
    m.tvg_id,
    m.tvg_logo,
    m.favorite,
    m.sort_order,
    m.now_title,
    m.now_start,
    m.now_stop,
    m.next_title,
    m.next_start,
    m.next_stop,
    counted.total_count
  from matched m
  cross join counted
  order by m.sort_order asc, m.name asc, m.id asc
  limit least(greatest(coalesce(p_limit, 40), 1), 80)
  offset least(greatest(coalesce(p_offset, 0), 0), 5000);
$$;

drop function if exists public.live_tv_groups(uuid);

create function public.live_tv_groups(p_venue_id uuid)
returns table (group_title text, channel_count bigint)
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(c.group_title, '') as group_title, count(*)::bigint as channel_count
  from public.live_tv_channels c
  join public.live_tv_playlists p
    on p.id = c.playlist_id
   and p.refresh_generation = c.refresh_generation
  where c.venue_id = p_venue_id
    and (
      coalesce(auth.role(), '') = 'service_role'
      or exists (select 1 from public.live_tv_staff_venue_ids() ids where ids.venue_id = p_venue_id)
    )
  group by coalesce(c.group_title, '')
  order by count(*) desc, coalesce(c.group_title, '')
  limit 200;
$$;

revoke all on function public.live_tv_channel_page(uuid, text, text, boolean, integer, integer) from public, anon;
revoke all on function public.live_tv_groups(uuid) from public, anon;
grant execute on function public.live_tv_channel_page(uuid, text, text, boolean, integer, integer) to authenticated, service_role;
grant execute on function public.live_tv_groups(uuid) to authenticated, service_role;
