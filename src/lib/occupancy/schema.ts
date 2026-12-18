import { z } from "zod";

export const OCCUPANCY_MIGRATION = "20261218030628_occupancy.sql";
export const RUN_TTL_MS = 90_000;
export const REQUEST_TTL_MS = 20_000;
export const ECAMM_FRESH_MS = 8_000;
export const zoneSchema = z.object({
  label: z.string().trim().min(1).max(40),
  preset: z.number().int().min(0).max(99),
  left: z.number().min(0).max(1),
  right: z.number().min(0).max(1),
}).refine((zone) => zone.left < zone.right, "The left boundary must precede the right boundary.");
export const presetsSchema = z.array(zoneSchema).min(2).max(3)
  .refine((zones) => new Set(zones.map((zone) => zone.preset)).size === zones.length, "Use distinct presets.")
  .refine((zones) => new Set(zones.map((zone) => zone.label.toLowerCase())).size === zones.length, "Use distinct zone names.");
export const settingsSchema = z.object({
  enabled: z.boolean(),
  automatic: z.boolean(),
  intervalMinutes: z.number().int().min(1).max(60),
  sourceKey: z.string().trim().min(1).max(160),
  ecammDeviceId: z.string().uuid(),
  zones: presetsSchema,
  returnPreset: z.number().int().min(0).max(99),
  calibrated: z.boolean(),
});
export const countSchema = z.object({ label: z.string().min(1).max(40), count: z.number().int().min(0).max(600) });
export type Zone = z.infer<typeof zoneSchema>;
export type Count = z.infer<typeof countSchema>;

export function ecammIsIdle(row: {
  last_success_at: string | null;
  reported_at: string;
  last_error: string | null;
  endpoint_status: unknown;
  button_label: string | null;
  pause_button_label: string | null;
}, now = Date.now()) {
  const fresh = (value: string | null) => value !== null && now - Date.parse(value) >= -1000 && now - Date.parse(value) <= ECAMM_FRESH_MS;
  const payload = row.endpoint_status as { live?: { connected?: boolean; broadcast?: { active?: boolean; kind?: string }; permission?: string } } | null;
  const live = payload?.live;
  // Do not use a loose "contains record" inference: paused/stop/unknown all block.
  const label = row.button_label?.trim().toLowerCase() ?? "";
  const idleLabels = /^(start (recording|record|streaming|stream|broadcast|broadcasting|live streaming)|go live|record)$/;
  return fresh(row.reported_at) && fresh(row.last_success_at) && !row.last_error &&
    live?.connected === true && live.broadcast?.active === false && live.broadcast.kind === "idle" &&
    idleLabels.test(label) && !/resume/i.test(row.pause_button_label ?? "");
}
