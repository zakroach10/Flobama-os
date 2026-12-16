import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { resolveDesiredObsScene, resolveTimerReturnObsScene, type LedSceneRef } from "@/lib/screens/led-wall";

type Client = SupabaseClient<Database>;

/**
 * While led_wall_timers.active is true (running or paused), cut OBS to the
 * scene that holds the /display/timer browser source. Stop clears active, so
 * the next heartbeat returns the scene resolveDesiredObsScene would have chosen.
 */
export async function desiredLedObsCommand(client: Client, venueId: string, activeScene: LedSceneRef | null) {
  const [settings, timerActive] = await Promise.all([
    loadObsSceneSettings(client, venueId),
    readTimerActive(client, venueId),
  ]);
  const desiredObsScene = resolveDesiredObsScene({
    activeScene,
    mediaObsSceneName: settings.mediaObsSceneName,
    timerActive,
    timerObsSceneName: settings.timerObsSceneName,
  });
  const returnObsScene = resolveTimerReturnObsScene({
    activeScene,
    mediaObsSceneName: settings.mediaObsSceneName,
    returnObsSceneName: settings.returnObsSceneName,
  });
  return {
    desiredObsScene,
    timerActive,
    timerObsScene: timerActive ? settings.timerObsSceneName : null,
    returnObsScene,
  };
}

async function loadObsSceneSettings(client: Client, venueId: string) {
  const full = await client
    .from("led_wall_settings")
    .select("media_obs_scene_name, timer_obs_scene_name, timer_return_obs_scene_name")
    .eq("venue_id", venueId)
    .maybeSingle();
  if (!full.error) {
    return {
      mediaObsSceneName: full.data?.media_obs_scene_name ?? null,
      timerObsSceneName: full.data?.timer_obs_scene_name ?? null,
      returnObsSceneName: full.data?.timer_return_obs_scene_name ?? null,
    };
  }
  if (!/timer_obs_scene_name|timer_return_obs_scene_name/i.test(full.error.message)) {
    return { mediaObsSceneName: null, timerObsSceneName: null, returnObsSceneName: null };
  }
  const basic = await client
    .from("led_wall_settings")
    .select("media_obs_scene_name")
    .eq("venue_id", venueId)
    .maybeSingle();
  return {
    mediaObsSceneName: basic.data?.media_obs_scene_name ?? null,
    timerObsSceneName: null,
    returnObsSceneName: null,
  };
}

async function readTimerActive(client: Client, venueId: string) {
  const { data, error } = await client
    .from("led_wall_timers")
    .select("active")
    .eq("venue_id", venueId)
    .maybeSingle();
  if (error || !data) return false;
  return data.active === true;
}
