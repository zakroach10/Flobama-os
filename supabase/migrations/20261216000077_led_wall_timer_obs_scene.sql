-- OBS scene the Local Runner cuts to while a Server Station timer is active.
-- Pausing keeps the timer active, so OBS stays on this scene until Stop.
-- Apply manually in the Supabase SQL editor.

alter table public.led_wall_settings
  add column if not exists timer_obs_scene_name text;

alter table public.led_wall_settings
  drop constraint if exists led_wall_settings_timer_obs_scene_len;

alter table public.led_wall_settings
  add constraint led_wall_settings_timer_obs_scene_len check (
    timer_obs_scene_name is null
    or char_length(btrim(timer_obs_scene_name)) between 1 and 200
  );

notify pgrst, 'reload schema';
