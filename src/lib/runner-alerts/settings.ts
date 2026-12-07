import type { SupabaseClient } from "@supabase/supabase-js";
import { RUNNER_ALERTS_SQL } from "@/lib/constants";
import type { Database } from "@/lib/database.types";
import { validateRunnerAlertSettings } from "@/lib/runner-alerts/webhook";

type Client = SupabaseClient<Database>;

export type RunnerAlertSettingsView = {
  enabled: boolean;
  webhookUrls: string;
  missingTable: boolean;
  error: string | null;
};

export function isMissingRunnerAlertRelation(message: string) {
  return (
    /runner_alert_(settings|state|deliveries)/i.test(message) &&
    /does not exist|schema cache|could not find/i.test(message)
  );
}

export function runnerAlertSettingsError(message: string) {
  if (isMissingRunnerAlertRelation(message)) {
    return `Apply ${RUNNER_ALERTS_SQL} in the Supabase SQL editor, then try again.`;
  }
  if (/row-level security|permission denied/i.test(message)) {
    return "Only admins can change Local Runner alert settings.";
  }
  return "Could not save Local Runner alert settings.";
}

const EMPTY_SETTINGS: RunnerAlertSettingsView = {
  enabled: false,
  webhookUrls: "",
  missingTable: false,
  error: null,
};

export async function loadRunnerAlertSettings(supabase: Client, venueId: string): Promise<RunnerAlertSettingsView> {
  const { data, error } = await supabase
    .from("runner_alert_settings")
    .select("enabled, webhook_urls")
    .eq("venue_id", venueId)
    .maybeSingle();
  if (error) {
    if (isMissingRunnerAlertRelation(error.message)) {
      return { ...EMPTY_SETTINGS, missingTable: true };
    }
    return { ...EMPTY_SETTINGS, error: "Could not load Local Runner alert settings." };
  }
  if (!data) return EMPTY_SETTINGS;
  return {
    enabled: data.enabled,
    webhookUrls: data.webhook_urls.join("\n"),
    missingTable: false,
    error: null,
  };
}

export async function saveRunnerAlertSettings(
  supabase: Client,
  input: { venueId: string; userId: string; enabled: boolean; webhookUrlsRaw: string },
): Promise<{ ok: true; urls: string[] } | { ok: false; message: string }> {
  const validated = validateRunnerAlertSettings({
    enabled: input.enabled,
    webhookUrlsRaw: input.webhookUrlsRaw,
  });
  if (!validated.ok) return validated;

  const { error } = await supabase.from("runner_alert_settings").upsert(
    {
      venue_id: input.venueId,
      enabled: validated.enabled,
      webhook_urls: validated.urls,
      updated_by: input.userId,
    },
    { onConflict: "venue_id" },
  );
  if (error) return { ok: false, message: runnerAlertSettingsError(error.message) };
  return { ok: true, urls: validated.urls };
}
