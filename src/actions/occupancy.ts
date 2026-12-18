"use server";

import { randomBytes, createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { getStaffContext } from "@/lib/auth/staff";
import { canConfigureCameraConnector, canOperateCameras } from "@/lib/auth/permissions";
import { hasMenu } from "@/lib/auth/menus";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { settingsSchema } from "@/lib/occupancy/schema";

async function gate(configure: boolean) {
  const ctx = await getStaffContext();
  if (ctx.status !== "ok" || !(configure ? canConfigureCameraConnector(ctx.role) : canOperateCameras(ctx.role)) ||
      !(hasMenu(ctx.menus, "cameras") || (configure && hasMenu(ctx.menus, "settings")))) return null;
  const admin = createServiceRoleClient();
  return admin ? { admin, venueId: ctx.venue.id } : null;
}

function refreshed() {
  revalidatePath("/cameras/occupancy");
  revalidatePath("/settings");
}
export async function saveOccupancySettings(input: unknown) {
  const g = await gate(true);
  if (!g) return { ok: false, message: "Administrator access required." };
  const parsed = settingsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid configuration." };
  const s = parsed.data;
  if (s.enabled && !s.calibrated) return { ok: false, message: "Confirm zone boundaries and preset calibration before enabling." };
  const [camera, ecamm] = await Promise.all([
    g.admin.from("camera_sources").select("id").eq("venue_id", g.venueId).eq("source_key", s.sourceKey)
      .eq("protocol", "ndi_ptz").eq("is_program_output", false).eq("is_simulated", false).maybeSingle(),
    g.admin.from("production_device_status").select("device_id").eq("venue_id", g.venueId).eq("device_id", s.ecammDeviceId).maybeSingle(),
  ]);
  if (camera.error || !camera.data || ecamm.error || !ecamm.data) return { ok: false, message: "Select a physical NDI camera and an existing Ecamm runner from this venue." };
  const { error } = await g.admin.from("occupancy_settings").upsert({
    venue_id: g.venueId, enabled: s.enabled, automatic: s.automatic, interval_minutes: s.intervalMinutes,
    camera_source_key: s.sourceKey, ecamm_device_id: s.ecammDeviceId, presets: s.zones, return_preset: s.returnPreset,
    calibrated: s.calibrated, request_at: null, updated_at: new Date().toISOString(),
  });
  if (error) return { ok: false, message: "Settings not saved. Apply the occupancy migration." };
  refreshed();
  return { ok: true, message: "Occupancy settings saved." };
}
export async function disableOccupancy() {
  const g = await gate(true);
  if (!g) return { ok: false, message: "Administrator access required." };
  const { error } = await g.admin.from("occupancy_settings").upsert({ venue_id: g.venueId, enabled: false, request_at: null, updated_at: new Date().toISOString() });
  if (error) return { ok: false, message: "Could not disable scans. Stop the client locally and check the database." };
  refreshed();
  return { ok: true, message: "Scans disabled. The client will stop before its next operation." };
}
export async function requestOccupancyScan() {
  const g = await gate(false);
  if (!g) return { ok: false, message: "Camera operator access required." };
  const now = new Date().toISOString();
  const { data, error } = await g.admin.from("occupancy_settings").update({ request_at: now, updated_at: now })
    .eq("venue_id", g.venueId).eq("enabled", true).is("active_run", null).select("venue_id").maybeSingle();
  if (error || !data) return { ok: false, message: "Scans are disabled, not configured, or another scan is active." };
  refreshed();
  return { ok: true, message: "Scan requested. It will expire if the client cannot confirm safe conditions." };
}
export async function createOccupancyClientToken() {
  const g = await gate(true);
  if (!g) return { ok: false, message: "Administrator access required." };
  // Rotate only on an explicit user action. Disable before invalidating an old client.
  const now = new Date().toISOString();
  const disabled = await g.admin.from("occupancy_settings").upsert({ venue_id: g.venueId, enabled: false, request_at: null, updated_at: now });
  if (disabled.error) return { ok: false, message: "Apply the occupancy migration first." };
  const token = randomBytes(32).toString("base64url");
  const { error } = await g.admin.from("occupancy_client_credentials").upsert({ venue_id: g.venueId, token_hash: createHash("sha256").update(token).digest("hex"), created_at: now });
  if (error) return { ok: false, message: "Could not issue a client credential." };
  refreshed();
  return { ok: true, message: "New token created; scans disabled until you enable them. Copy the token now.", token };
}
