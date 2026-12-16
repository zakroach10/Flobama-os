-- OBS scene the Local Runner cuts to while the LED timer takeover is active.
-- Staff paste /display/timer into a Browser Source, put that source in its own
-- OBS scene, then save that scene name here.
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

-- Where OBS goes when the timer ends, if the runner did not see the previous
-- program scene. Null means the media / Local Runner scene.
alter table public.led_wall_settings
  add column if not exists timer_return_obs_scene_name text;

alter table public.led_wall_settings
  drop constraint if exists led_wall_settings_timer_return_obs_scene_len;

alter table public.led_wall_settings
  add constraint led_wall_settings_timer_return_obs_scene_len check (
    timer_return_obs_scene_name is null
    or char_length(btrim(timer_return_obs_scene_name)) between 1 and 200
  );

notify pgrst, 'reload schema';
