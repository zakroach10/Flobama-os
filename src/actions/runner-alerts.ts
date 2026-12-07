"use server";

import { revalidatePath } from "next/cache";
import { getStaffContext } from "@/lib/auth/staff";
import { authorizeVenueSettings } from "@/lib/auth/permissions";
import { saveRunnerAlertSettings } from "@/lib/runner-alerts/settings";
import { deliverRunnerAlertTest } from "@/lib/runner-alerts/webhook";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export type RunnerAlertActionResult = {
  ok: boolean;
  message: string;
};

async function adminGate() {
  const context = await getStaffContext();
  if (context.status === "unconfigured") return { ok: false as const, message: "Supabase is not configured." };
  if (context.status === "unauthenticated") return { ok: false as const, message: "Sign in required." };
  if (context.status === "denied") return { ok: false as const, message: "You do not have staff access." };
  if (context.status === "error") return { ok: false as const, message: context.message };
  const allowed = authorizeVenueSettings(context.role);
  if (!allowed.allowed) return { ok: false as const, message: allowed.reason };
  const supabase = await createServerSupabaseClient();
  if (!supabase) return { ok: false as const, message: "Supabase is not configured." };
  return { ok: true as const, context, supabase };
}

export async function saveRunnerAlertSettingsAction(input: {
  enabled: boolean;
  webhookUrls: string;
}): Promise<RunnerAlertActionResult> {
  const gate = await adminGate();
  if (!gate.ok) return gate;
  const saved = await saveRunnerAlertSettings(gate.supabase, {
    venueId: gate.context.venue.id,
    userId: gate.context.userId,
    enabled: input.enabled,
    webhookUrlsRaw: input.webhookUrls,
  });
  if (!saved.ok) return saved;
  revalidatePath("/settings");
  return {
    ok: true,
    message: saved.urls.length
      ? input.enabled
        ? "Local Runner alerts saved."
        : "Local Runner alerts saved. They stay off until you turn them on."
      : "Local Runner alerts cleared.",
  };
}

export async function sendRunnerAlertTestAction(webhookUrls: string): Promise<RunnerAlertActionResult> {
  const gate = await adminGate();
  if (!gate.ok) return gate;
  return deliverRunnerAlertTest({
    webhookUrlsRaw: webhookUrls,
    venueName: gate.context.venue.name,
  });
}
