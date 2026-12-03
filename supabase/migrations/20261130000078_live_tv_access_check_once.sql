-- Live TV: the staff check was re-evaluated once per channel row (about 2.5 ms x 13.8k rows),
-- which hit the 8s authenticated statement timeout. Check access once, then query.
drop function if exists public.live_tv_channel_page(uuid, text, text, boolean, integer, integer);
create function public.live_tv_channel_page(
  p_venue_id uuid, p_search text, p_group text, p_favorites boolean, p_limit integer, p_offset integer
)
returns table (
  id uuid, name text, group_title text, tvg_id text, tvg_logo text, favorite boolean, sort_order integer,
  now_title text, now_start timestamptz, now_stop timestamptz,
  next_title text, next_start timestamptz, next_stop timestamptz, total_count bigint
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
  with matched as materialized (
    select c.id, c.name, c.group_title, c.tvg_id, c.tvg_logo, c.favorite, c.sort_order, c.playlist_id
    from public.live_tv_channels c
    join public.live_tv_playlists p
      on p.id = c.playlist_id and p.refresh_generation = c.refresh_generation
    where c.venue_id = p_venue_id
      and (v_pat is null or c.name ilike v_pat or coalesce(c.tvg_id, '') ilike v_pat or coalesce(c.group_title, '') ilike v_pat)
      and (p_group is null or (p_group = '' and c.group_title is null) or c.group_title = p_group)
      and (coalesce(p_favorites, false) = false or c.favorite)
  ),
  counted as (select count(*)::bigint as n from matched),
  page as (
    select * from matched m
    order by m.sort_order asc, m.name asc, m.id asc
    limit least(greatest(coalesce(p_limit, 40), 1), 80)
    offset least(greatest(coalesce(p_offset, 0), 0), 5000)
  )
  select pg.id, pg.name, pg.group_title, pg.tvg_id, pg.tvg_logo, pg.favorite, pg.sort_order,
         e.now_title, e.now_start, e.now_stop, e.next_title, e.next_start, e.next_stop, counted.n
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
  select coalesce(c.group_title, '') as group_title, count(*)::bigint as channel_count
  from public.live_tv_channels c
  join public.live_tv_playlists p
    on p.id = c.playlist_id and p.refresh_generation = c.refresh_generation
  where c.venue_id = p_venue_id
  group by coalesce(c.group_title, '')
  order by count(*) desc, coalesce(c.group_title, '')
  limit 200;
end;
$$;

revoke all on function public.live_tv_channel_page(uuid, text, text, boolean, integer, integer) from public, anon;
revoke all on function public.live_tv_groups(uuid) from public, anon;
grant execute on function public.live_tv_channel_page(uuid, text, text, boolean, integer, integer) to authenticated, service_role;
grant execute on function public.live_tv_groups(uuid) to authenticated, service_role;
