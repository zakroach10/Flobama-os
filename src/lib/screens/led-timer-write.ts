import type { SupabaseClient } from "@supabase/supabase-js";
import { LED_WALL_TIMER_SQL } from "@/lib/constants";
import type { Database, Json } from "@/lib/database.types";
import { writeServerStationAudit, type ServerStationActor } from "@/lib/server-station/context";
import {
  idleLedTimer,
  isMissingLedTimerRelation,
  ledTimerFromRow,
  type LedTimerRow,
  type LedTimerSnapshot,
} from "@/lib/screens/led-timer";

export type LedTimerWriteResult = {
  ok: boolean;
  message: string;
  timer?: LedTimerSnapshot;
  serverNow?: string;
};

const TIMER_COLUMNS =
  "active, mode, label, duration_ms, started_at, accumulated_paused_ms, paused_at, updated_at";

type Db = SupabaseClient<Database>;

function timerSqlMessage(message: string) {
  if (isMissingLedTimerRelation(message)) {
    return `Apply ${LED_WALL_TIMER_SQL} in the Supabase SQL editor, then try again.`;
  }
  return message;
}

async function loadTimerRow(db: Db, venueId: string) {
  const { data, error } = await db
    .from("led_wall_timers")
    .select(TIMER_COLUMNS)
    .eq("venue_id", venueId)
    .maybeSingle();
  return { row: (data as LedTimerRow | null) ?? null, error };
}

function resultFromRow(row: LedTimerRow | null, message: string, serverNow: string): LedTimerWriteResult {
  return { ok: true, message, timer: ledTimerFromRow(row), serverNow };
}

/** Writes the single venue timer row. Callers authorize first. */
export async function writeLedWallTimerStart(
  db: Db,
  input: {
    venueId: string;
    actor: ServerStationActor;
    mode: "countdown" | "stopwatch";
    label: string;
    durationMs: number;
  },
): Promise<LedTimerWriteResult> {
  const nowIso = new Date().toISOString();
  const { error } = await db.from("led_wall_timers").upsert(
    {
      venue_id: input.venueId,
      active: true,
      mode: input.mode,
      label: input.label,
      duration_ms: input.durationMs,
      started_at: nowIso,
      accumulated_paused_ms: 0,
      paused_at: null,
    },
    { onConflict: "venue_id" },
  );
  if (error) return { ok: false, message: timerSqlMessage(error.message) };

  const loaded = await loadTimerRow(db, input.venueId);
  if (loaded.error) return { ok: false, message: timerSqlMessage(loaded.error.message) };

  await writeServerStationAudit(db, {
    venueId: input.venueId,
    actor: input.actor,
    action: "led_timer_start",
    detail: {
      mode: input.mode,
      label: input.label,
      durationMs: input.durationMs,
    } satisfies Json,
  });
  const message = input.mode === "stopwatch" ? "Stopwatch is on the wall." : "Countdown is on the wall.";
  return resultFromRow(loaded.row, message, nowIso);
}

/** Pause, resume, reset, or stop the single venue timer. Callers authorize first. */
export async function writeLedWallTimerControl(
  db: Db,
  input: {
    venueId: string;
    actor: ServerStationActor;
    action: "pause" | "resume" | "reset" | "stop";
  },
): Promise<LedTimerWriteResult> {
  const loaded = await loadTimerRow(db, input.venueId);
  if (loaded.error) return { ok: false, message: timerSqlMessage(loaded.error.message) };
  const current = ledTimerFromRow(loaded.row);
  const now = new Date();
  const nowIso = now.toISOString();

  if (input.action === "stop") {
    if (!current.active) {
      return { ok: true, message: "Timer is off the wall.", timer: idleLedTimer(), serverNow: nowIso };
    }
    const { error } = await db
      .from("led_wall_timers")
      .update({
        active: false,
        started_at: null,
        paused_at: null,
        accumulated_paused_ms: 0,
      })
      .eq("venue_id", input.venueId);
    if (error) return { ok: false, message: timerSqlMessage(error.message) };
    await writeServerStationAudit(db, {
      venueId: input.venueId,
      actor: input.actor,
      action: "led_timer_stop",
      detail: { mode: current.mode } satisfies Json,
    });
    const stopped = await loadTimerRow(db, input.venueId);
    return resultFromRow(stopped.row, "Timer is off the wall. The wall is back to its previous show.", nowIso);
  }

  if (!current.active || !loaded.row) {
    return { ok: false, message: "Start a timer before using that control." };
  }

  if (input.action === "pause") {
    if (current.pausedAt) {
      return { ok: true, message: "Timer is paused.", timer: current, serverNow: nowIso };
    }
    const { error } = await db.from("led_wall_timers").update({ paused_at: nowIso }).eq("venue_id", input.venueId);
    if (error) return { ok: false, message: timerSqlMessage(error.message) };
    await writeServerStationAudit(db, {
      venueId: input.venueId,
      actor: input.actor,
      action: "led_timer_pause",
      detail: {} satisfies Json,
    });
    const next = await loadTimerRow(db, input.venueId);
    return resultFromRow(next.row, "Timer paused.", nowIso);
  }

  if (input.action === "resume") {
    if (!current.pausedAt) {
      return { ok: true, message: "Timer is running.", timer: current, serverNow: nowIso };
    }
    const pausedMs = Date.parse(current.pausedAt);
    const extra = Number.isFinite(pausedMs) ? Math.max(0, now.getTime() - pausedMs) : 0;
    const { error } = await db
      .from("led_wall_timers")
      .update({
        accumulated_paused_ms: current.accumulatedPausedMs + extra,
        paused_at: null,
      })
      .eq("venue_id", input.venueId);
    if (error) return { ok: false, message: timerSqlMessage(error.message) };
    await writeServerStationAudit(db, {
      venueId: input.venueId,
      actor: input.actor,
      action: "led_timer_resume",
      detail: {} satisfies Json,
    });
    const next = await loadTimerRow(db, input.venueId);
    return resultFromRow(next.row, "Timer resumed.", nowIso);
  }

  const stayPaused = Boolean(current.pausedAt);
  const { error } = await db
    .from("led_wall_timers")
    .update({
      started_at: nowIso,
      accumulated_paused_ms: 0,
      paused_at: stayPaused ? nowIso : null,
    })
    .eq("venue_id", input.venueId);
  if (error) return { ok: false, message: timerSqlMessage(error.message) };
  await writeServerStationAudit(db, {
    venueId: input.venueId,
    actor: input.actor,
    action: "led_timer_reset",
    detail: { paused: stayPaused } satisfies Json,
  });
  const next = await loadTimerRow(db, input.venueId);
  return resultFromRow(next.row, stayPaused ? "Timer reset and paused." : "Timer reset.", nowIso);
}
