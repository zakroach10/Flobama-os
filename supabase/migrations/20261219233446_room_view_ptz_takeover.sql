-- Server-owned approval for one live Room View session; never grant it to browser roles.
create table public.room_view_ptz_takeovers (
  session_id uuid primary key references public.camera_preview_sessions(id) on delete cascade,
  confirmed_at timestamptz not null,
  expires_at timestamptz not null,
  check (expires_at > confirmed_at and expires_at <= confirmed_at + interval '5 minutes')
);
alter table public.room_view_ptz_takeovers enable row level security;
alter table public.room_view_ptz_takeovers force row level security;
revoke all on public.room_view_ptz_takeovers from public, anon, authenticated;
grant select, insert, update, delete on public.room_view_ptz_takeovers to service_role;
