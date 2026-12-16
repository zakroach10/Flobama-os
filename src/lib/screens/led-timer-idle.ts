import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { ledTimerFromRow, ledTimerShouldReturnToHouse, type LedTimerRow } from "@/lib/screens/led-timer";

type Client = SupabaseClient<Database>;

const TIMER_COLUMNS =
  "active, mode, label, duration_ms, started_at, accumulated_paused_ms, paused_at, updated_at";

/**
 * If a countdown has sat at 0:00, or any timer has stayed paused, for two minutes,
 * turn the takeover off and put the default house ad roll back on the wall.
 * A Food Challenge Won screen uses the same clear after 60 seconds of wall clock.
 * A live band program (artist_auto) is left in place; only the timer comes down.
 * Returns true when a timer was retired.
 */
export async function retireUnusedLedTimer(venueId: string, now = new Date()) {
  const admin = createServiceRoleClient();
  if (!admin) return false;
  return retireUnusedLedTimerWith(admin, venueId, now);
}

export async function retireUnusedLedTimerWith(admin: Client, venueId: string, now = new Date()) {
  const { data, error } = await admin
    .from("led_wall_timers")
    .select(TIMER_COLUMNS)
    .eq("venue_id", venueId)
    .maybeSingle();
  if (error || !data) return false;
  const timer = ledTimerFromRow(data as LedTimerRow);
  if (!ledTimerShouldReturnToHouse(timer, now.getTime())) return false;

  const { error: clearError } = await admin
    .from("led_wall_timers")
    .update({
      active: false,
      started_at: null,
      paused_at: null,
      accumulated_paused_ms: 0,
    })
    .eq("venue_id", venueId)
    .eq("active", true);
  if (clearError) return false;

  await restoreHouseAds(admin, venueId);
  return true;
}

async function restoreHouseAds(admin: Client, venueId: string) {
  const { data: runtime } = await admin
    .from("led_wall_runtime")
    .select("activation_source")
    .eq("venue_id", venueId)
    .maybeSingle();
  if (runtime?.activation_source === "artist_auto") return;

  const { data: settings } = await admin
    .from("led_wall_settings")
    .select("default_playlist_id")
    .eq("venue_id", venueId)
    .maybeSingle();
  if (!settings?.default_playlist_id) return;

  await admin.from("led_wall_overrides").delete().eq("venue_id", venueId);
  await admin.from("led_wall_runtime").upsert(
    {
      venue_id: venueId,
      active_scene_id: null,
      active_playlist_id: settings.default_playlist_id,
      activation_source: "ad_roll",
      auto_event_id: null,
      auto_artist_id: null,
      activated_at: new Date().toISOString(),
    },
    { onConflict: "venue_id" },
  );
}
