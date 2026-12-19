-- Room View signaling must only be read/written through the owner-scoped
-- server actions and the paired device API. Preserve legacy snapshot policies.
create policy camera_room_view_signaling_service_only
  on public.camera_preview_sessions
  as restrictive
  for all
  to authenticated, anon
  using (mode <> 'webrtc')
  with check (mode <> 'webrtc');
