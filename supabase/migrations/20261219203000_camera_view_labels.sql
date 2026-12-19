-- FloBama display metadata only: -1 denotes the camera alias; 0–99 are names
-- for existing NDI presets. No hardware identifier or preset is written here.
create table if not exists public.camera_view_labels (
  venue_id uuid not null references public.venues(id) on delete cascade,
  source_key text not null check (char_length(source_key) between 1 and 200),
  slot smallint not null check (slot between -1 and 99),
  label text not null check (char_length(btrim(label)) between 1 and 64),
  primary key (venue_id, source_key, slot)
);

alter table public.camera_view_labels enable row level security;
alter table public.camera_view_labels force row level security;
revoke all on public.camera_view_labels from public, anon, authenticated;
grant select, insert, update, delete on public.camera_view_labels to authenticated;
grant select on public.camera_view_labels to service_role;

create policy camera_view_labels_select_member on public.camera_view_labels
  for select to authenticated using (public.is_venue_member(venue_id));
create policy camera_view_labels_write_admin on public.camera_view_labels
  for all to authenticated
  using (public.has_venue_role(venue_id, array['admin']::public.staff_role[]))
  with check (public.has_venue_role(venue_id, array['admin']::public.staff_role[]));
