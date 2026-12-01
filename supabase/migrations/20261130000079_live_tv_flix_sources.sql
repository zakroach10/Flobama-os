-- Flix-Streams: one Xtream or M3U playlist per Live TV provider, sealed logins,
-- and a channel list that merges the same title across providers.
-- Staff pick from that merged list. This file does not run by itself.
-- Apply after 20261130000078_live_tv_access_check_once.sql.

alter table public.live_tv_playlists
  add column if not exists source_kind text not null default 'm3u',
  add column if not exists xtream_server_sealed text,
  add column if not exists xtream_username_sealed text,
  add column if not exists xtream_password_sealed text;

alter table public.live_tv_playlists
  drop constraint if exists live_tv_playlists_source_kind_check;
alter table public.live_tv_playlists
  add constraint live_tv_playlists_source_kind_check
  check (source_kind in ('m3u', 'xtream'));

alter table public.live_tv_playlists
  drop constraint if exists live_tv_playlists_xtream_server_len;
alter table public.live_tv_playlists
  add constraint live_tv_playlists_xtream_server_len
  check (xtream_server_sealed is null or char_length(xtream_server_sealed) between 16 and 4000);

alter table public.live_tv_playlists
  drop constraint if exists live_tv_playlists_xtream_username_len;
alter table public.live_tv_playlists
  add constraint live_tv_playlists_xtream_username_len
  check (xtream_username_sealed is null or char_length(xtream_username_sealed) between 16 and 4000);

alter table public.live_tv_playlists
  drop constraint if exists live_tv_playlists_xtream_password_len;
alter table public.live_tv_playlists
  add constraint live_tv_playlists_xtream_password_len
  check (xtream_password_sealed is null or char_length(xtream_password_sealed) between 16 and 4000);

alter table public.live_tv_playlists
  drop constraint if exists live_tv_playlists_source;
alter table public.live_tv_playlists
  add constraint live_tv_playlists_source check (
    (
      source_kind = 'xtream'
      and xtream_server_sealed is not null
      and xtream_username_sealed is not null
      and xtream_password_sealed is not null
    )
    or (
      source_kind = 'm3u'
      and (
        (source_url is not null and char_length(btrim(source_url)) between 8 and 2000)
        or (source_text is not null and char_length(btrim(source_text)) between 1 and 2000000)
      )
    )
  );

alter table public.live_tv_channels
  add column if not exists name_key text,
  add column if not exists playback_code text;

alter table public.live_tv_channels
  drop constraint if exists live_tv_channels_name_key_len;
alter table public.live_tv_channels
  add constraint live_tv_channels_name_key_len
  check (name_key is null or char_length(name_key) between 1 and 120);

alter table public.live_tv_channels
  drop constraint if exists live_tv_channels_playback_code_check;
alter table public.live_tv_channels
  add constraint live_tv_channels_playback_code_check
  check (playback_code is null or playback_code in ('mixed-content', 'drm', 'unsupported', 'codec'));

-- Approximate the app's name key so existing rows can merge before the next refresh.
-- Non-Latin names collapse to an empty string here; store null so the length check allows them.
update public.live_tv_channels
set name_key = nullif(left(
  trim(both from regexp_replace(
    regexp_replace(
      regexp_replace(lower(name), '\[[^\]]*\]|\([^)]*\)', ' ', 'g'),
      '\m(hd|sd|fhd|uhd|4k|8k|hevc|h265|h264|1080p|720p|2160p|fullhd)\M',
      ' ',
      'g'
    ),
    '[^a-z0-9]+',
    ' ',
    'g'
  )),
  120
), '')
where name_key is null;

create index if not exists live_tv_channels_venue_name_key_idx
  on public.live_tv_channels (venue_id, name_key);

drop function if exists public.live_tv_channel_page(uuid, text, text, boolean, integer, integer);
create function public.live_tv_channel_page(
  p_venue_id uuid, p_search text, p_group text, p_favorites boolean, p_limit integer, p_offset integer
)
returns table (
  id uuid, name text, group_title text, tvg_id text, tvg_logo text, favorite boolean, sort_order integer,
  now_title text, now_start timestamptz, now_stop timestamptz,
  next_title text, next_start timestamptz, next_stop timestamptz,
  name_key text, playback_code text, total_count bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_ok boolean;
  v_pat text;
begin
  v_ok := coalesce(auth.role(), '') = 'service_role'
    or exists (select 1 from public.live_tv_staff_venue_ids() ids where ids.venue_id = p_venue_id);
  if not v_ok then
    return;
  end if;
  v_pat := nullif(replace(replace(btrim(coalesce(p_search, '')), '%', ''), '_', ''), '');
  if v_pat is not null then
    v_pat := '%' || v_pat || '%';
  end if;

  return query
  with published as (
    select
      c.id, c.name, c.group_title, c.tvg_id, c.tvg_logo, c.favorite, c.sort_order,
      c.playlist_id, c.playback_code,
      case
        when c.name_key is not null and char_length(c.name_key) >= 3 then c.name_key
        else c.id::text
      end as dedupe_key,
      c.name_key as stored_name_key
    from public.live_tv_channels c
    join public.live_tv_playlists p
      on p.id = c.playlist_id and p.refresh_generation = c.refresh_generation
    where c.venue_id = p_venue_id
  ),
  flags as (
    select
      published.*,
      bool_or(published.favorite) over (partition by published.dedupe_key) as any_favorite
    from published
  ),
  best as (
    select distinct on (f.dedupe_key)
      f.id, f.name, f.group_title, f.tvg_id, f.tvg_logo, f.any_favorite as favorite, f.sort_order,
      f.playlist_id, f.stored_name_key as name_key, f.playback_code
    from flags f
    order by
      f.dedupe_key,
      case
        when f.playback_code is null or f.playback_code = '' then 0
        when f.playback_code = 'codec' then 1
        when f.playback_code = 'mixed-content' then 2
        else 3
      end,
      f.sort_order,
      f.id
  ),
  matched as (
    select * from best b
    where (v_pat is null or b.name ilike v_pat or coalesce(b.tvg_id, '') ilike v_pat or coalesce(b.group_title, '') ilike v_pat)
      and (p_group is null or (p_group = '' and b.group_title is null) or b.group_title = p_group)
      and (coalesce(p_favorites, false) = false or b.favorite)
  ),
  counted as (select count(*)::bigint as n from matched),
  page as (
    select * from matched m
    order by m.sort_order asc, m.name asc, m.id asc
    limit least(greatest(coalesce(p_limit, 40), 1), 80)
    offset least(greatest(coalesce(p_offset, 0), 0), 5000)
  )
  select pg.id, pg.name, pg.group_title, pg.tvg_id, pg.tvg_logo, pg.favorite, pg.sort_order,
         e.now_title, e.now_start, e.now_stop, e.next_title, e.next_start, e.next_stop,
         pg.name_key, pg.playback_code, counted.n
  from page pg
  cross join counted
  left join public.live_tv_epg e
    on e.playlist_id = pg.playlist_id and e.tvg_id = pg.tvg_id and pg.tvg_id is not null and pg.tvg_id <> ''
  order by pg.sort_order asc, pg.name asc, pg.id asc;
end;
$$;

drop function if exists public.live_tv_groups(uuid);
create function public.live_tv_groups(p_venue_id uuid)
returns table (group_title text, channel_count bigint)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not (coalesce(auth.role(), '') = 'service_role'
    or exists (select 1 from public.live_tv_staff_venue_ids() ids where ids.venue_id = p_venue_id)) then
    return;
  end if;
  return query
  with published as (
    select
      c.id,
      coalesce(c.group_title, '') as group_title,
      c.sort_order,
      c.playback_code,
      case
        when c.name_key is not null and char_length(c.name_key) >= 3 then c.name_key
        else c.id::text
      end as dedupe_key
    from public.live_tv_channels c
    join public.live_tv_playlists p
      on p.id = c.playlist_id and p.refresh_generation = c.refresh_generation
    where c.venue_id = p_venue_id
  ),
  best as (
    select distinct on (f.dedupe_key) f.group_title
    from published f
    order by
      f.dedupe_key,
      case
        when f.playback_code is null or f.playback_code = '' then 0
        when f.playback_code = 'codec' then 1
        when f.playback_code = 'mixed-content' then 2
        else 3
      end,
      f.sort_order,
      f.id
  )
  select best.group_title, count(*)::bigint as channel_count
  from best
  group by best.group_title
  order by count(*) desc, best.group_title
  limit 200;
end;
$$;

revoke all on function public.live_tv_channel_page(uuid, text, text, boolean, integer, integer) from public, anon;
revoke all on function public.live_tv_groups(uuid) from public, anon;
grant execute on function public.live_tv_channel_page(uuid, text, text, boolean, integer, integer) to authenticated, service_role;
grant execute on function public.live_tv_groups(uuid) to authenticated, service_role;
