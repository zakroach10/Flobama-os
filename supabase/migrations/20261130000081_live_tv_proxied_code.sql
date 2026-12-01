-- Lets the wall record that a channel is playing through the server proxy.
-- Apply after 20261130000080. This file does not run by itself.

alter table public.live_tv_channels
  drop constraint if exists live_tv_channels_playback_code_check;

alter table public.live_tv_channels
  add constraint live_tv_channels_playback_code_check
  check (
    playback_code is null
    or playback_code in ('mixed-content', 'drm', 'unsupported', 'codec', 'proxied')
  );
