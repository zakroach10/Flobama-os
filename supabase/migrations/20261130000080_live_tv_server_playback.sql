-- Server station staff can play on the Live TV wall.
-- Playlist rows and the Stremio session stay with the owner (admin).
-- Those rows hold M3U addresses and the sealed Stremio key.
-- Apply after 20261130000079_live_tv_flix_sources.sql. This file does not run by itself.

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
    and m.role = any (array['admin', 'manager', 'interactor', 'server']::public.staff_role[]);
$$;

revoke all on function public.live_tv_staff_venue_ids() from public, anon;
grant execute on function public.live_tv_staff_venue_ids() to authenticated, service_role;

-- Channel list and playback settings include the server role through the helper above.
-- Playlist and Stremio credential tables do not.

drop policy if exists live_tv_playlists_staff on public.live_tv_playlists;
create policy live_tv_playlists_owner
  on public.live_tv_playlists for all to authenticated
  using (
    exists (
      select 1
      from public.venue_memberships m
      where m.user_id = (select auth.uid())
        and m.venue_id = live_tv_playlists.venue_id
        and m.role = 'admin'
    )
  )
  with check (
    exists (
      select 1
      from public.venue_memberships m
      where m.user_id = (select auth.uid())
        and m.venue_id = live_tv_playlists.venue_id
        and m.role = 'admin'
    )
  );

drop policy if exists live_tv_stremio_staff on public.live_tv_stremio;
create policy live_tv_stremio_owner
  on public.live_tv_stremio for all to authenticated
  using (
    exists (
      select 1
      from public.venue_memberships m
      where m.user_id = (select auth.uid())
        and m.venue_id = live_tv_stremio.venue_id
        and m.role = 'admin'
    )
  )
  with check (
    exists (
      select 1
      from public.venue_memberships m
      where m.user_id = (select auth.uid())
        and m.venue_id = live_tv_stremio.venue_id
        and m.role = 'admin'
    )
  );

drop policy if exists live_tv_stremio_manifests_staff on public.live_tv_stremio_manifests;
create policy live_tv_stremio_manifests_owner
  on public.live_tv_stremio_manifests for all to authenticated
  using (
    exists (
      select 1
      from public.venue_memberships m
      where m.user_id = (select auth.uid())
        and m.venue_id = live_tv_stremio_manifests.venue_id
        and m.role = 'admin'
    )
  )
  with check (
    exists (
      select 1
      from public.venue_memberships m
      where m.user_id = (select auth.uid())
        and m.venue_id = live_tv_stremio_manifests.venue_id
        and m.role = 'admin'
    )
  );
