"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getServerStationGate } from "@/lib/server-station/context";
import { getServerStationSettings } from "@/lib/server-station/settings";
import { LED_TIMER_MAX_MS, cleanLedTimerLabel, ledTimerDurationMs } from "@/lib/screens/led-timer";
import { writeLedWallTimerControl, writeLedWallTimerStart, type LedTimerWriteResult } from "@/lib/screens/led-timer-write";
import { createServiceRoleClient } from "@/lib/supabase/admin";

export type LedTimerActionResult = LedTimerWriteResult;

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

  const written = await writeLedWallTimerStart(auth.db, {
    venueId: auth.gate.venueId,
    actor: auth.gate.actor,
    mode: parsed.data.mode,
    label,
    durationMs,
  });
  if (written.ok) revalidateTimer();
  return written;
}

export async function controlLedWallTimerAction(input: unknown): Promise<LedTimerActionResult> {
  const auth = await authorizeTimer();
  if (!auth.ok) return { ok: false, message: auth.message };

  const parsed = z.object({ action: z.enum(["pause", "resume", "reset", "stop"]) }).safeParse(input);
  if (!parsed.success) return { ok: false, message: "Unknown timer control." };

  const written = await writeLedWallTimerControl(auth.db, {
    venueId: auth.gate.venueId,
    actor: auth.gate.actor,
    action: parsed.data.action,
  });
  if (written.ok) revalidateTimer();
  return written;
}
