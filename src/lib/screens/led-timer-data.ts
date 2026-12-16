import { createAnonSupabaseClient } from "@/lib/supabase/anon";
import {
  idleLedTimer,
  isMissingLedTimerRelation,
  ledTimerFromRow,
  type LedTimerRow,
  type LedTimerSnapshot,
} from "@/lib/screens/led-timer";

const TIMER_COLUMNS =
  "active, mode, label, duration_ms, started_at, accumulated_paused_ms, paused_at, updated_at";

export async function readPublicLedTimer(venueId: string): Promise<{
  timer: LedTimerSnapshot;
  missingTable: boolean;
  error: string | null;
}> {
  const client = createAnonSupabaseClient();
  if (!client) {
    return { timer: idleLedTimer(), missingTable: false, error: "Public listings are not configured." };
  }

  const { data, error } = await client
    .from("led_wall_timer_listings")
    .select(TIMER_COLUMNS)
    .eq("venue_id", venueId)
    .maybeSingle();

  if (error) {
    const missingTable = isMissingLedTimerRelation(error.message);
    return {
      timer: idleLedTimer(),
      missingTable,
      error: missingTable ? null : error.message,
    };
  }

  return { timer: ledTimerFromRow(data as LedTimerRow | null), missingTable: false, error: null };
}
