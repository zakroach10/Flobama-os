"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { LED_WALL_TIMER_SQL } from "@/lib/constants";
import type { Database, Json } from "@/lib/database.types";
import { getServerStationGate, writeServerStationAudit } from "@/lib/server-station/context";
import { getServerStationSettings } from "@/lib/server-station/settings";
import {
  LED_TIMER_MAX_MS,
  cleanLedTimerLabel,
  idleLedTimer,
  isMissingLedTimerRelation,
  ledTimerDurationMs,
  ledTimerFromRow,
  type LedTimerRow,
  type LedTimerSnapshot,
} from "@/lib/screens/led-timer";
import { createServiceRoleClient } from "@/lib/supabase/admin";

export type LedTimerActionResult = {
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

function revalidateTimer() {
  revalidatePath("/server");
  revalidatePath("/server/timer");
  revalidatePath("/display/led");
  revalidatePath("/api/public/v1/screens/led/timer");
}

async function authorizeTimer() {
  const gate = await getServerStationGate("content");
  if (!gate.ok) return gate;
  const { settings } = await getServerStationSettings(gate.writeClient, gate.venueId);
  if (!settings.menus_enabled.timer) {
    return { ok: false as const, message: "Timer is turned off for Server Station." };
  }
  const db = createServiceRoleClient() ?? gate.writeClient;
  return { ok: true as const, gate, db };
}

async function loadTimerRow(db: Db, venueId: string) {
  const { data, error } = await db
    .from("led_wall_timers")
    .select(TIMER_COLUMNS)
    .eq("venue_id", venueId)
    .maybeSingle();
  return { row: (data as LedTimerRow | null) ?? null, error };
}

function resultFromRow(row: LedTimerRow | null, message: string, serverNow: string): LedTimerActionResult {
  return { ok: true, message, timer: ledTimerFromRow(row), serverNow };
}

export async function startLedWallTimerAction(input: unknown): Promise<LedTimerActionResult> {
  const auth = await authorizeTimer();
  if (!auth.ok) return { ok: false, message: auth.message };

  const parsed = z
    .object({
      mode: z.enum(["countdown", "stopwatch"]),
      label: z.string().max(80).optional(),
      minutes: z.number().int().min(0).max(999).optional(),
      seconds: z.number().int().min(0).max(59).optional(),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, message: "Check the timer settings and try again." };

  const label = cleanLedTimerLabel(parsed.data.label ?? "");
  const durationMs =
    parsed.data.mode === "stopwatch"
      ? 0
      : ledTimerDurationMs(parsed.data.minutes ?? 0, parsed.data.seconds ?? 0);
  if (parsed.data.mode === "countdown" && (durationMs < 1000 || durationMs > LED_TIMER_MAX_MS)) {
    return { ok: false, message: "Set a countdown between 1 second and 12 hours." };
  }

  const nowIso = new Date().toISOString();
  const { error } = await auth.db.from("led_wall_timers").upsert(
    {
      venue_id: auth.gate.venueId,
      active: true,
      mode: parsed.data.mode,
      label,
      duration_ms: durationMs,
      started_at: nowIso,
      accumulated_paused_ms: 0,
      paused_at: null,
    },
    { onConflict: "venue_id" },
  );
  if (error) return { ok: false, message: timerSqlMessage(error.message) };

  const loaded = await loadTimerRow(auth.db, auth.gate.venueId);
  if (loaded.error) return { ok: false, message: timerSqlMessage(loaded.error.message) };

  await writeServerStationAudit(auth.db, {
    venueId: auth.gate.venueId,
    actor: auth.gate.actor,
    action: "led_timer_start",
    detail: {
      mode: parsed.data.mode,
      label,
      durationMs,
    } satisfies Json,
  });
  revalidateTimer();
  const message = parsed.data.mode === "stopwatch" ? "Stopwatch is on the wall." : "Countdown is on the wall.";
  return resultFromRow(loaded.row, message, nowIso);
}

export async function controlLedWallTimerAction(input: unknown): Promise<LedTimerActionResult> {
  const auth = await authorizeTimer();
  if (!auth.ok) return { ok: false, message: auth.message };

  const parsed = z.object({ action: z.enum(["pause", "resume", "reset", "stop"]) }).safeParse(input);
  if (!parsed.success) return { ok: false, message: "Unknown timer control." };

  const loaded = await loadTimerRow(auth.db, auth.gate.venueId);
  if (loaded.error) return { ok: false, message: timerSqlMessage(loaded.error.message) };
  const current = ledTimerFromRow(loaded.row);
  const now = new Date();
  const nowIso = now.toISOString();

  if (parsed.data.action === "stop") {
    if (!current.active) {
      return { ok: true, message: "Timer is off the wall.", timer: idleLedTimer(), serverNow: nowIso };
    }
    const { error } = await auth.db
      .from("led_wall_timers")
      .update({
        active: false,
        started_at: null,
        paused_at: null,
        accumulated_paused_ms: 0,
      })
      .eq("venue_id", auth.gate.venueId);
    if (error) return { ok: false, message: timerSqlMessage(error.message) };
    await writeServerStationAudit(auth.db, {
      venueId: auth.gate.venueId,
      actor: auth.gate.actor,
      action: "led_timer_stop",
      detail: { mode: current.mode } satisfies Json,
    });
    revalidateTimer();
    const stopped = await loadTimerRow(auth.db, auth.gate.venueId);
    return resultFromRow(stopped.row, "Timer is off the wall. The wall is back to its previous show.", nowIso);
  }

  if (!current.active || !loaded.row) {
    return { ok: false, message: "Start a timer before using that control." };
  }

  if (parsed.data.action === "pause") {
    if (current.pausedAt) {
      return { ok: true, message: "Timer is paused.", timer: current, serverNow: nowIso };
    }
    const { error } = await auth.db
      .from("led_wall_timers")
      .update({ paused_at: nowIso })
      .eq("venue_id", auth.gate.venueId);
    if (error) return { ok: false, message: timerSqlMessage(error.message) };
    await writeServerStationAudit(auth.db, {
      venueId: auth.gate.venueId,
      actor: auth.gate.actor,
      action: "led_timer_pause",
      detail: {} satisfies Json,
    });
    revalidateTimer();
    const next = await loadTimerRow(auth.db, auth.gate.venueId);
    return resultFromRow(next.row, "Timer paused.", nowIso);
  }

  if (parsed.data.action === "resume") {
    if (!current.pausedAt) {
      return { ok: true, message: "Timer is running.", timer: current, serverNow: nowIso };
    }
    const pausedMs = Date.parse(current.pausedAt);
    const extra = Number.isFinite(pausedMs) ? Math.max(0, now.getTime() - pausedMs) : 0;
    const { error } = await auth.db
      .from("led_wall_timers")
      .update({
        accumulated_paused_ms: current.accumulatedPausedMs + extra,
        paused_at: null,
      })
      .eq("venue_id", auth.gate.venueId);
    if (error) return { ok: false, message: timerSqlMessage(error.message) };
    await writeServerStationAudit(auth.db, {
      venueId: auth.gate.venueId,
      actor: auth.gate.actor,
      action: "led_timer_resume",
      detail: {} satisfies Json,
    });
    revalidateTimer();
    const next = await loadTimerRow(auth.db, auth.gate.venueId);
    return resultFromRow(next.row, "Timer resumed.", nowIso);
  }

  const stayPaused = Boolean(current.pausedAt);
  const { error } = await auth.db
    .from("led_wall_timers")
    .update({
      started_at: nowIso,
      accumulated_paused_ms: 0,
      paused_at: stayPaused ? nowIso : null,
    })
    .eq("venue_id", auth.gate.venueId);
  if (error) return { ok: false, message: timerSqlMessage(error.message) };
  await writeServerStationAudit(auth.db, {
    venueId: auth.gate.venueId,
    actor: auth.gate.actor,
    action: "led_timer_reset",
    detail: { paused: stayPaused } satisfies Json,
  });
  revalidateTimer();
  const next = await loadTimerRow(auth.db, auth.gate.venueId);
  return resultFromRow(next.row, stayPaused ? "Timer reset and paused." : "Timer reset.", nowIso);
}
