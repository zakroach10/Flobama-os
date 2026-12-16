"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  addFoodChallengeTag,
  getFoodChallengeContact,
  searchWaiverSignedContacts,
} from "@/lib/food-challenge/ghl";
import {
  controlFoodChallengeTimer,
  listFoodChallengeBoard,
  recordFoodChallengeResult,
  startFoodChallenge,
  type FoodChallengeBoard,
  type FoodChallengeCommandResult,
  type FoodChallengeGhlPort,
  type FoodChallengeTimerPort,
} from "@/lib/food-challenge/service";
import { createFoodChallengeRepository } from "@/lib/food-challenge/store";
import { ghlConfigured } from "@/lib/ghl/client";
import { getServerStationGate } from "@/lib/server-station/context";
import { getServerStationSettings } from "@/lib/server-station/settings";
import { ledTimerDurationMs } from "@/lib/screens/led-timer";
import { writeLedWallTimerControl, writeLedWallTimerStart } from "@/lib/screens/led-timer-write";
import { createServiceRoleClient } from "@/lib/supabase/admin";

function revalidateFoodChallenge() {
  revalidatePath("/server");
  revalidatePath("/server/food-challenge");
  revalidatePath("/server/timer");
  revalidatePath("/display/led");
  revalidatePath("/display/timer");
  revalidatePath("/api/public/v1/screens/led/timer");
}

async function authorizeFoodChallenge() {
  const gate = await getServerStationGate("content");
  if (!gate.ok) return gate;
  const { settings } = await getServerStationSettings(gate.writeClient, gate.venueId);
  if (!settings.menus_enabled.food_challenge) {
    return { ok: false as const, message: "Food Challenge is turned off for Server Station." };
  }
  const db = createServiceRoleClient() ?? gate.writeClient;
  return { ok: true as const, gate, db };
}

function ghlPort(): FoodChallengeGhlPort {
  return {
    configured: ghlConfigured(),
    searchWaiverSigned: (query) => searchWaiverSignedContacts(query),
    getContact: (contactId) => getFoodChallengeContact(contactId),
    addResultTag: (contactId, tag) => addFoodChallengeTag(contactId, tag),
  };
}

function timerPort(
  auth: Extract<Awaited<ReturnType<typeof authorizeFoodChallenge>>, { ok: true }>,
): FoodChallengeTimerPort {
  return {
    start: async (input) => {
      const written = await writeLedWallTimerStart(auth.db, {
        venueId: auth.gate.venueId,
        actor: auth.gate.actor,
        mode: "countdown",
        label: input.label,
        durationMs: input.durationMs,
      });
      if (written.ok) revalidateFoodChallenge();
      return written;
    },
    control: async (action) => {
      const written = await writeLedWallTimerControl(auth.db, {
        venueId: auth.gate.venueId,
        actor: auth.gate.actor,
        action,
      });
      if (written.ok) revalidateFoodChallenge();
      return written;
    },
  };
}

export type FoodChallengeBoardResult =
  | { ok: true; board: FoodChallengeBoard }
  | { ok: false; message: string };

export async function loadFoodChallengeBoardAction(input?: { query?: string }): Promise<FoodChallengeBoardResult> {
  const auth = await authorizeFoodChallenge();
  if (!auth.ok) return { ok: false, message: auth.message };
  const board = await listFoodChallengeBoard({
    venueId: auth.gate.venueId,
    query: input?.query,
    ghl: ghlPort(),
    repo: createFoodChallengeRepository(auth.db),
  });
  return { ok: true, board };
}

export async function startFoodChallengeAction(input: unknown): Promise<FoodChallengeCommandResult> {
  const auth = await authorizeFoodChallenge();
  if (!auth.ok) return { ok: false, message: auth.message };
  const parsed = z
    .object({
      contactId: z.string().trim().min(1).max(80),
      minutes: z.number().int().min(0).max(12 * 60),
      seconds: z.number().int().min(0).max(59),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, message: "Choose a contact and a countdown, then try again." };
  const result = await startFoodChallenge({
    venueId: auth.gate.venueId,
    actorName: auth.gate.actor.displayName,
    contactId: parsed.data.contactId,
    countdownMs: ledTimerDurationMs(parsed.data.minutes, parsed.data.seconds),
    ghl: ghlPort(),
    repo: createFoodChallengeRepository(auth.db),
    timer: timerPort(auth),
  });
  if (result.ok) revalidateFoodChallenge();
  return result;
}

export async function controlFoodChallengeTimerAction(input: unknown): Promise<FoodChallengeCommandResult> {
  const auth = await authorizeFoodChallenge();
  if (!auth.ok) return { ok: false, message: auth.message };
  const parsed = z.object({ action: z.enum(["pause", "resume", "restart"]) }).safeParse(input);
  if (!parsed.success) return { ok: false, message: "Unknown timer control." };
  const result = await controlFoodChallengeTimer({
    venueId: auth.gate.venueId,
    action: parsed.data.action,
    repo: createFoodChallengeRepository(auth.db),
    timer: timerPort(auth),
  });
  if (result.ok) revalidateFoodChallenge();
  return result;
}

export async function recordFoodChallengeResultAction(input: unknown): Promise<FoodChallengeCommandResult> {
  const auth = await authorizeFoodChallenge();
  if (!auth.ok) return { ok: false, message: auth.message };
  const parsed = z
    .object({
      attemptId: z.string().uuid(),
      result: z.enum(["won", "lost"]),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, message: "Choose Won or Lost for the attempt that is running." };
  const result = await recordFoodChallengeResult({
    venueId: auth.gate.venueId,
    attemptId: parsed.data.attemptId,
    result: parsed.data.result,
    actorName: auth.gate.actor.displayName,
    ghl: ghlPort(),
    repo: createFoodChallengeRepository(auth.db),
    timer: timerPort(auth),
  });
  if (result.ok || result.code === "tag_failed") revalidateFoodChallenge();
  return result;
}
