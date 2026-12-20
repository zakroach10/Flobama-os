"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { CAMERA_ALIAS_SLOT, ROOM_PRESET_SLOT_PATTERN } from "@/lib/cameras/view-labels";
import { activeRoomTakeover, isRoomTakeoverOwner, ROOM_TAKEOVER_CAPABILITY } from "@/lib/cameras/room-view-takeover";
import { freshestRoomSample } from "@/lib/cameras/latest-ptz-input";
import { isWallOpsAccount } from "@/lib/auth/wall-ops";
import { roomPresetStoreSchema, ROOM_PRESET_STORE_TTL_MS, ROOM_PRESET_RECEIPT_TTL_MS,
  roomPresetStoreVersionSupported, signRoomPresetStore, verifyRoomPresetStore } from "@/lib/cameras/room-preset-store";
import { checkRoomPresetSession } from "@/lib/cameras/room-preset-session";
import { roomViewHostEnabled } from "@/lib/cameras/room-view-session";
import { getStaffContext } from "@/lib/auth/staff";
import {
  authorizeCameraConfigure,
  authorizeCameraOperate,
  authorizeCameraView,
  canConfigureCameraConnector,
} from "@/lib/auth/permissions";
import {
  cameraCommandExpiresAt,
  commandSupportedByCamera,
} from "@/lib/cameras/commands";
import {
  createCameraPairingCode,
  hashCameraSecret,
  normalizePairingCode,
} from "@/lib/cameras/crypto";
import { isMissingCameraRelation } from "@/lib/cameras/status";
import {
  CAMERA_COMMAND_TTL_MS,
  CAMERA_LEASE_TTL_MS,
  CAMERA_PAIRING_TTL_MS,
  CAMERA_PREVIEW_TTL_MS,
} from "@/lib/cameras/types";
import { CAMERA_CONNECTOR_SQL, CAMERA_DELETE_SQL, CAMERA_INVENTORY_SQL } from "@/lib/constants";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import {
  cameraControlCommandSchema,
  cameraInventoryDeleteSchema,
  cameraInventoryUpsertSchema,
  cameraLeaseSchema,
  cameraPreviewStartSchema,
  cameraSourceDeleteSchema,
  revokeCameraDeviceSchema,
} from "@/lib/validation/schemas";
import type { Json } from "@/lib/database.types";

export type CameraActionResult = {
  ok: boolean;
  message: string;
  pairingCode?: string;
  expiresAt?: string;
  commandId?: string;
  leaseExpiresAt?: string;
  previewSessionId?: string;
  previewUrl?: string;
  presetStatus?: "pending" | "saved" | "failed";
};

function fieldMessage(error: z.ZodError) {
  return error.issues[0]?.message ?? "Check the highlighted fields.";
}

function cameraSqlMessage(message: string) {
  if (/camera_inventory/i.test(message) && /does not exist|schema cache|could not find/i.test(message)) {
    return `Apply ${CAMERA_INVENTORY_SQL} in the Supabase SQL editor, then try again.`;
  }
  if (/camera_hidden_sources|permission denied.*camera_sources/i.test(message)) {
    return `Apply ${CAMERA_DELETE_SQL} in the Supabase SQL editor, then try again.`;
  }
  if (isMissingCameraRelation(message)) {
    return `Apply ${CAMERA_CONNECTOR_SQL} in the Supabase SQL editor, then try again.`;
  }
  return message;
}

async function hideCameraSourceKey(
  supabase: NonNullable<Awaited<ReturnType<typeof createServerSupabaseClient>>>,
  venueId: string,
  userId: string,
  sourceKey: string,
) {
  const { error } = await supabase.from("camera_hidden_sources").upsert(
    {
      venue_id: venueId,
      source_key: sourceKey,
      hidden_by: userId,
      hidden_at: new Date().toISOString(),
    },
    { onConflict: "venue_id,source_key" },
  );
  return error;
}

async function unhideCameraSourceKey(
  supabase: NonNullable<Awaited<ReturnType<typeof createServerSupabaseClient>>>,
  venueId: string,
  sourceKey: string,
) {
  await supabase.from("camera_hidden_sources").delete().eq("venue_id", venueId).eq("source_key", sourceKey);
}

async function staffGate(mode: "view" | "operate" | "configure") {
  const context = await getStaffContext();
  if (context.status === "unconfigured") return { ok: false as const, message: "Supabase is not configured." };
  if (context.status === "unauthenticated") return { ok: false as const, message: "Sign in required." };
  if (context.status === "denied") return { ok: false as const, message: "You do not have staff access." };
  if (context.status === "error") return { ok: false as const, message: context.message };
  const allowed =
    mode === "configure"
      ? authorizeCameraConfigure(context.role)
      : mode === "operate"
        ? authorizeCameraOperate(context.role)
        : authorizeCameraView(context.role);
  if (!allowed.allowed) return { ok: false as const, message: allowed.reason };
  const supabase = await createServerSupabaseClient();
  if (!supabase) return { ok: false as const, message: "Supabase is not configured." };
  return { ok: true as const, context, supabase };
}

function revalidateCameras() {
  revalidatePath("/cameras");
}

async function writeAudit(
  venueId: string,
  actorUserId: string | null,
  action: string,
  detail: Record<string, unknown>,
  ids?: { deviceId?: string | null; cameraId?: string | null },
) {
  const admin = createServiceRoleClient();
  const client = admin ?? (await createServerSupabaseClient());
  if (!client) return;
  await client.from("camera_audit_log").insert({
    venue_id: venueId,
    actor_user_id: actorUserId,
    device_id: ids?.deviceId ?? null,
    camera_id: ids?.cameraId ?? null,
    action,
    detail: detail as Json,
  });
}

export async function createCameraPairingCodeAction(): Promise<CameraActionResult> {
  const gate = await staffGate("configure");
  if (!gate.ok) return { ok: false, message: gate.message };

  const code = createCameraPairingCode();
  const expiresAt = new Date(Date.now() + CAMERA_PAIRING_TTL_MS).toISOString();
  const { error } = await gate.supabase.from("camera_connector_pairing_codes").insert({
    venue_id: gate.context.venue.id,
    code_hash: hashCameraSecret(normalizePairingCode(code)),
    expires_at: expiresAt,
    created_by: gate.context.userId,
  });
  if (error) return { ok: false, message: cameraSqlMessage(error.message) };

  await writeAudit(gate.context.venue.id, gate.context.userId, "pairing_code_created", {
    expiresAt,
  });
  revalidateCameras();
  return {
    ok: true,
    pairingCode: code,
    expiresAt,
    message: "Pairing code created. Enter it on the Mac connector within 10 minutes. It will not be shown again.",
  };
}

export async function revokeCameraDeviceAction(input: unknown): Promise<CameraActionResult> {
  const gate = await staffGate("configure");
  if (!gate.ok) return { ok: false, message: gate.message };
  const parsed = revokeCameraDeviceSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: fieldMessage(parsed.error) };

  const admin = createServiceRoleClient();
  if (!admin) {
    return { ok: false, message: "Set SUPABASE_SERVICE_ROLE_KEY before revoking a device." };
  }

  const { data: device, error: findError } = await admin
    .from("camera_connector_devices")
    .select("id, venue_id, revoked_at")
    .eq("id", parsed.data.deviceId)
    .eq("venue_id", gate.context.venue.id)
    .maybeSingle();
  if (findError) return { ok: false, message: cameraSqlMessage(findError.message) };
  if (!device) return { ok: false, message: "Device not found." };
  if (device.revoked_at) return { ok: true, message: "Device was already revoked." };

  const now = new Date().toISOString();
  const { error } = await admin
    .from("camera_connector_devices")
    .update({ revoked_at: now, remote_control_enabled: false })
    .eq("id", device.id);
  if (error) return { ok: false, message: cameraSqlMessage(error.message) };

  await admin
    .from("camera_sources")
    .update({ online: false, last_error: "Device credential revoked." })
    .eq("device_id", device.id);

  await writeAudit(gate.context.venue.id, gate.context.userId, "device_revoked", {}, { deviceId: device.id });
  revalidateCameras();
  return { ok: true, message: "Mac connector credential revoked." };
}

/** Prefer the Mac that is actually heartbeating after re-pair (zombie device_id safe). */
async function resolveLiveCameraDeviceId(
  supabase: NonNullable<Awaited<ReturnType<typeof createServerSupabaseClient>>>,
  venueId: string,
  linkedDeviceId: string | null,
): Promise<string | null> {
  const { data: devices } = await supabase
    .from("camera_connector_devices")
    .select("id, revoked_at, last_seen_at")
    .eq("venue_id", venueId)
    .is("revoked_at", null)
    .order("last_seen_at", { ascending: false })
    .limit(8);

  const live = devices ?? [];
  if (linkedDeviceId && live.some((row) => row.id === linkedDeviceId)) {
    return linkedDeviceId;
  }
  return live[0]?.id ?? null;
}

async function ensureControlLease(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  input: { venueId: string; cameraId: string; userId: string },
): Promise<{ ok: true; expiresAt: string } | { ok: false; message: string }> {
  if (!supabase) return { ok: false, message: "Supabase is not configured." };
  const now = new Date();
  const expiresAt = new Date(now.getTime() + CAMERA_LEASE_TTL_MS).toISOString();
  const { data: existing } = await supabase
    .from("camera_control_leases")
    .select("holder_user_id, expires_at")
    .eq("camera_id", input.cameraId)
    .maybeSingle();

  if (existing && existing.holder_user_id !== input.userId && Date.parse(existing.expires_at) > now.getTime()) {
    return { ok: false, message: "Another staff member currently controls this camera." };
  }

  const { error } = await supabase.from("camera_control_leases").upsert(
    {
      camera_id: input.cameraId,
      venue_id: input.venueId,
      holder_user_id: input.userId,
      expires_at: expiresAt,
    },
    { onConflict: "camera_id" },
  );
  if (error) return { ok: false, message: cameraSqlMessage(error.message) };
  return { ok: true, expiresAt };
}

export async function renewCameraLeaseAction(input: unknown): Promise<CameraActionResult> {
  const gate = await staffGate("operate");
  if (!gate.ok) return { ok: false, message: gate.message };
  const parsed = cameraLeaseSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: fieldMessage(parsed.error) };

  const { data: camera, error } = await gate.supabase
    .from("camera_sources")
    .select("id, device_id, is_program_output, supports_ptz")
    .eq("id", parsed.data.cameraId)
    .eq("venue_id", gate.context.venue.id)
    .maybeSingle();
  if (error) return { ok: false, message: cameraSqlMessage(error.message) };
  if (!camera) return { ok: false, message: "Camera not found." };
  if (camera.is_program_output) {
    return { ok: false, message: "Program output is preview-only." };
  }

  const lease = await ensureControlLease(gate.supabase, {
    venueId: gate.context.venue.id,
    cameraId: camera.id,
    userId: gate.context.userId,
  });
  if (!lease.ok) return { ok: false, message: lease.message };
  return { ok: true, message: "Control lease renewed.", leaseExpiresAt: lease.expiresAt };
}

export async function releaseCameraLeaseAction(input: unknown): Promise<CameraActionResult> {
  const gate = await staffGate("operate");
  if (!gate.ok) return { ok: false, message: gate.message };
  const parsed = cameraLeaseSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: fieldMessage(parsed.error) };

  await gate.supabase
    .from("camera_control_leases")
    .delete()
    .eq("camera_id", parsed.data.cameraId)
    .eq("venue_id", gate.context.venue.id)
    .eq("holder_user_id", gate.context.userId);

  // Best-effort stop when releasing control.
  const { data: camera } = await gate.supabase
    .from("camera_sources")
    .select("id, device_id")
    .eq("id", parsed.data.cameraId)
    .eq("venue_id", gate.context.venue.id)
    .maybeSingle();
  if (camera) {
    const deviceId = await resolveLiveCameraDeviceId(
      gate.supabase,
      gate.context.venue.id,
      camera.device_id,
    );
    if (deviceId) {
      await gate.supabase.from("camera_commands").insert({
        venue_id: gate.context.venue.id,
        camera_id: camera.id,
        device_id: deviceId,
        kind: "ptz_stop",
        payload: {},
        issued_by: gate.context.userId,
        expires_at: cameraCommandExpiresAt(),
      });
    }
  }

  revalidateCameras();
  return { ok: true, message: "Control released." };
}

export async function issueCameraCommandAction(input: unknown, sampledAt?: number, roomViewerSessionId?: string | null): Promise<CameraActionResult> {
  const arrivalSample = sampledAt === undefined ? undefined : freshestRoomSample(sampledAt,Date.now());
  if (arrivalSample === null) return {ok:true, message:"Stale movement ignored."};
  const gate = await staffGate("operate");
  if (!gate.ok) return { ok: false, message: gate.message };
  const parsed = cameraControlCommandSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: fieldMessage(parsed.error) };
  const gesture = (parsed.data.kind === "ptz_move" || parsed.data.kind === "ptz_zoom") && arrivalSample !== undefined;

  const { data: camera, error } = await gate.supabase
    .from("camera_sources")
    .select(
      "id, device_id, is_program_output, supports_ptz, supports_zoom, supports_presets, supports_preset_save, supports_focus, online, capabilities, source_key",
    )
    .eq("id", parsed.data.cameraId)
    .eq("venue_id", gate.context.venue.id)
    .maybeSingle();
  if (error) return { ok: false, message: cameraSqlMessage(error.message) };
  if (!camera) return { ok: false, message: "Camera not found." };

  const roomCapabilities = camera.capabilities as { roomView?: boolean; roomPresetRecall?: boolean } | null;
  if (parsed.data.kind === "ptz_preset_save") {
    return { ok: false, message: "Save camera positions through the confirmed Room Cam preset workflow." };
  }
  if (roomCapabilities?.roomView && parsed.data.kind === "ptz_preset_recall") {
    if (!roomCapabilities.roomPresetRecall || !ROOM_PRESET_SLOT_PATTERN.test(parsed.data.payload.presetId)) {
      return { ok: false, message: "This Room View camera can only recall named existing preset slots." };
    }
    const { data: preset, error: presetError } = await gate.supabase.from("camera_view_labels")
      .select("slot").eq("venue_id", gate.context.venue.id).eq("source_key", camera.source_key)
      .eq("slot", Number(parsed.data.payload.presetId)).maybeSingle();
    if (presetError || !preset) return { ok: false, message: "Link this existing camera preset in Camera setup first." };
  }

  const roomRecall = Boolean(roomCapabilities?.roomView && parsed.data.kind === "ptz_preset_recall");
  const roomMotion = Boolean(roomCapabilities?.roomView && ["ptz_move","ptz_zoom","ptz_stop","ptz_preset_recall"].includes(parsed.data.kind));
  const deviceId = gesture || roomMotion ? camera.device_id : await resolveLiveCameraDeviceId(
    gate.supabase,
    gate.context.venue.id,
    camera.device_id,
  );
  if (!deviceId) {
    return { ok: false, message: "Mac connector has not linked this camera yet." };
  }
  if (camera.device_id !== deviceId) {
    await gate.supabase
      .from("camera_sources")
      .update({ device_id: deviceId })
      .eq("id", camera.id)
      .eq("venue_id", gate.context.venue.id);
  }

  const support = commandSupportedByCamera(parsed.data.kind, {
    ptz: camera.supports_ptz,
    zoom: camera.supports_zoom,
    presets: camera.supports_presets,
    presetSave: camera.supports_preset_save,
    focus: camera.supports_focus,
    isProgramOutput: camera.is_program_output,
  });
  if (!support.ok) return { ok: false, message: support.reason };

  const { data: device } = await gate.supabase
    .from("camera_connector_devices")
    .select("id, remote_control_enabled, revoked_at, last_seen_at, status_detail")
    .eq("id", deviceId)
    .maybeSingle();
  if (!device || device.revoked_at) return { ok: false, message: "Mac connector is not paired." };

  let verifiedRoomSession: string | null = null;
  if (roomRecall) {
    const { context } = gate;
    if (!canConfigureCameraConnector(context.role) ||
        !roomViewHostEnabled(process.env.FLOBAMA_LAN_ROOM_VIEW, process.env.VERCEL_ENV, context.venue.id)) {
      return { ok: false, message: "Room View preset control is not available for this account." };
    }
    const admin = createServiceRoleClient();
    if (!admin) return { ok: false, message: "Could not verify the live camera session." };
    const viewer = await checkRoomPresetSession(admin, {
      sessionId:roomViewerSessionId,venueId:context.venue.id,cameraId:camera.id,
      deviceId,userId:context.userId,now:new Date().toISOString(),
    });
    if (viewer.status === "unavailable") return { ok: false, message: "Could not verify the live camera session." };
    if (viewer.status !== "live") return { ok: false, message: "This camera’s live session isn’t active. Resume Live View and try again." };
    verifiedRoomSession = viewer.id;
  }

  if (!device.remote_control_enabled) {
    const { context } = gate;
    const db = roomMotion && device.status_detail?.startsWith(ROOM_TAKEOVER_CAPABILITY) &&
      isRoomTakeoverOwner(context.userId) ? createServiceRoleClient() : null;
    const now = new Date().toISOString();
    const viewer = verifiedRoomSession ? { id: verifiedRoomSession } : db ? (await db.from("camera_preview_sessions").select("id")
      .eq("venue_id",context.venue.id).eq("camera_id",camera.id).eq("device_id",deviceId)
      .eq("requester_user_id",context.userId).eq("mode","webrtc").eq("status","active").gt("expires_at",now)
      .order("created_at",{ascending:false}).limit(1).maybeSingle()).data : null;
    if (!db || !viewer || !(await activeRoomTakeover(db,viewer.id,context.userId,now))) {
      return { ok: false, message: "External controls are off on the booth Mac." };
    }
  }

  const lease = await ensureControlLease(gate.supabase, {
    venueId: gate.context.venue.id,
    cameraId: camera.id,
    userId: gate.context.userId,
  });
  if (!lease.ok) return { ok: false, message: lease.message };

  const expiresAt = cameraCommandExpiresAt();
  const fresh = gesture ? freshestRoomSample(arrivalSample,Date.now()) : null;
  if (gesture && fresh === null) return {ok:true, message:"Stale movement ignored."};
  const payload = { ...(("payload" in parsed.data ? parsed.data.payload : {}) ?? {}),
    ...(fresh !== null ? {roomSampleAt:fresh} : {}),
    ...(verifiedRoomSession ? {roomSessionId:verifiedRoomSession} : {}),
  };
  const { data: command, error: insertError } = await gate.supabase
    .from("camera_commands")
    .insert({
      venue_id: gate.context.venue.id,
      camera_id: camera.id,
      device_id: deviceId,
      kind: parsed.data.kind,
      payload: payload as Json,
      issued_by: gate.context.userId,
      expires_at: expiresAt,
    })
    .select("id")
    .single();
  if (insertError) return { ok: false, message: cameraSqlMessage(insertError.message) };

  await writeAudit(
    gate.context.venue.id,
    gate.context.userId,
    "command_issued",
    { kind: parsed.data.kind, expiresAt, ttlMs: CAMERA_COMMAND_TTL_MS },
    { deviceId, cameraId: camera.id },
  );

  return {
    ok: true,
    message: "Command queued.",
    commandId: command.id,
    leaseExpiresAt: lease.expiresAt,
  };
}

function canStoreRoomPreset(context: Extract<Awaited<ReturnType<typeof getStaffContext>>, {status: "ok"}>) {
  return context.menus.includes("cameras") && canConfigureCameraConnector(context.role) &&
    !isWallOpsAccount({ userId:context.userId, email:context.email, wallOpsUserId:context.venue.wall_ops_user_id }) &&
    roomViewHostEnabled(process.env.FLOBAMA_LAN_ROOM_VIEW, process.env.VERCEL_ENV, context.venue.id);
}

export async function saveRoomCameraPresetAction(input: unknown): Promise<CameraActionResult> {
  const gate = await staffGate("configure");
  if (!gate.ok) return { ok:false, message:gate.message };
  const { context, supabase } = gate;
  if (!canStoreRoomPreset(context)) return { ok:false, message:"Your account can’t save Room Cam presets." };
  const parsed = roomPresetStoreSchema.safeParse(input);
  if (!parsed.success) return { ok:false, message:"Enter a name and slot, and confirm you can replace the camera’s preset in that slot." };
  const { cameraId, sessionId, slot, label, confirmOverwrite } = parsed.data;
  const venueId = context.venue.id;
  const { data:camera } = await supabase.from("camera_sources")
    .select("id, source_key, device_id, protocol, is_simulated, is_program_output, online, supports_preset_save, capabilities")
    .eq("venue_id",venueId).eq("id",cameraId).maybeSingle();
  if (!camera || camera.is_simulated || camera.is_program_output || camera.protocol !== "ndi_ptz" || !camera.online) {
    return { ok:false, message:"This camera isn’t available for saving a position." };
  }
  if (!camera.supports_preset_save || (camera.capabilities as {roomView?:boolean} | null)?.roomView !== true || !camera.device_id) {
    return { ok:false, message:"Update the booth Mac Camera connector to save positions from Room Cam." };
  }
  const deviceId = camera.device_id;
  const { data:device } = await supabase.from("camera_connector_devices").select("id,remote_control_enabled,revoked_at,connector_version")
    .eq("id",deviceId).eq("venue_id",venueId).maybeSingle();
  if (!device || device.revoked_at || !roomPresetStoreVersionSupported(device.connector_version)) {
    return { ok:false, message:"The booth Mac Camera connector needs the preset save update." };
  }
  if (!device.remote_control_enabled) return { ok:false, message:"Enable external camera controls on the booth Mac before saving." };
  const admin = createServiceRoleClient();
  if (!admin) return { ok:false, message:"Couldn’t verify the live camera session." };
  const viewer = await checkRoomPresetSession(admin, { sessionId,venueId,cameraId,deviceId,userId:context.userId,now:new Date().toISOString() });
  if (viewer.status !== "live") return { ok:false, message:"Resume this camera’s live view before saving a shot." };
  const lease = await ensureControlLease(supabase, { venueId,cameraId,userId:context.userId });
  if (!lease.ok) return { ok:false, message:lease.message };

  const id = randomUUID();
  const expiresAt = new Date(Date.now() + ROOM_PRESET_STORE_TTL_MS).toISOString();
  const payload = signRoomPresetStore({ id,venueId,cameraId,deviceId,userId:context.userId,expiresAt }, {
    roomSessionId:viewer.id, sourceKey:camera.source_key, slot,label,confirmOverwrite,
  });
  if (!payload) return { ok:false, message:"Couldn’t authorize this preset save." };
  const { error } = await admin.from("camera_commands").insert({
    id, venue_id:venueId, camera_id:cameraId, device_id:deviceId, issued_by:context.userId,
    kind:"ptz_preset_save", payload, expires_at:expiresAt,
  });
  if (error) return { ok:false, message:"Couldn’t request this preset save." };
  await writeAudit(venueId,context.userId,"room_preset_store_requested",{ commandId:id,slot }, { deviceId,cameraId });
  return { ok:true, message:"Waiting for the booth camera.", commandId:id, presetStatus:"pending" };
}

export async function finishRoomCameraPresetAction(input: unknown): Promise<CameraActionResult> {
  const gate = await staffGate("configure");
  if (!gate.ok) return { ok:false, message:gate.message, presetStatus:"failed" };
  const { context, supabase } = gate;
  const parsed = z.object({commandId:z.string().uuid()}).safeParse(input);
  if (!parsed.success || !canStoreRoomPreset(context)) return { ok:false, message:"Couldn’t check that preset save.", presetStatus:"failed" };
  const { data:row } = await supabase.from("camera_commands")
    .select("id, camera_id, device_id, payload, status, expires_at, reject_reason")
    .eq("venue_id",context.venue.id).eq("issued_by",context.userId).eq("kind","ptz_preset_save").eq("id",parsed.data.commandId).maybeSingle();
  if (!row || !verifyRoomPresetStore({
    id:row.id, venueId:context.venue.id, cameraId:row.camera_id, deviceId:row.device_id, userId:context.userId, expiresAt:row.expires_at,
  }, row.payload)) return { ok:false, message:"Couldn’t verify that preset save.", presetStatus:"failed" };
  if (row.status === "completed") {
    revalidateCameras();
    revalidatePath("/dashboard");
    revalidatePath("/settings");
    return { ok:true, message:"The booth sent the preset to the camera and saved its name in FloBama OS.", presetStatus:"saved" };
  }
  if (row.status === "rejected" || row.status === "expired") {
    return { ok:false, message:row.reject_reason ?? "The booth didn’t confirm the preset save.", presetStatus:"failed" };
  }
  if (Date.now() >= Date.parse(row.expires_at) + ROOM_PRESET_RECEIPT_TTL_MS) {
    return { ok:false, message:"The booth didn’t confirm the save. Check the slot before trying again.", presetStatus:"failed" };
  }
  return { ok:true, message:"Waiting for the booth camera.", presetStatus:"pending" };
}

export async function startCameraPreviewAction(input: unknown): Promise<CameraActionResult> {
  const gate = await staffGate("operate");
  if (!gate.ok) return { ok: false, message: gate.message };
  const parsed = cameraPreviewStartSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: fieldMessage(parsed.error) };

  const { data: camera, error } = await gate.supabase
    .from("camera_sources")
    .select("id, device_id, online")
    .eq("id", parsed.data.cameraId)
    .eq("venue_id", gate.context.venue.id)
    .maybeSingle();
  if (error) return { ok: false, message: cameraSqlMessage(error.message) };
  if (!camera) return { ok: false, message: "Camera not found." };

  const deviceId = await resolveLiveCameraDeviceId(
    gate.supabase,
    gate.context.venue.id,
    camera.device_id,
  );
  if (!deviceId) {
    return { ok: false, message: "Mac connector has not linked this camera yet. Pair/start the Mac app first." };
  }

  if (camera.device_id !== deviceId) {
    await gate.supabase
      .from("camera_sources")
      .update({ device_id: deviceId })
      .eq("id", camera.id)
      .eq("venue_id", gate.context.venue.id);
  }

  // End prior sessions for this user/camera.
  await gate.supabase
    .from("camera_preview_sessions")
    .update({ status: "ended" })
    .eq("camera_id", camera.id)
    .eq("requester_user_id", gate.context.userId)
    .in("status", ["requested", "active"]);

  const expiresAt = new Date(Date.now() + CAMERA_PREVIEW_TTL_MS).toISOString();
  const { data: session, error: insertError } = await gate.supabase
    .from("camera_preview_sessions")
    .insert({
      venue_id: gate.context.venue.id,
      camera_id: camera.id,
      device_id: deviceId,
      requester_user_id: gate.context.userId,
      mode: parsed.data.mode,
      status: "requested",
      offer_sdp: parsed.data.offerSdp ?? null,
      expires_at: expiresAt,
    })
    .select("id")
    .single();
  if (insertError) return { ok: false, message: cameraSqlMessage(insertError.message) };

  await writeAudit(
    gate.context.venue.id,
    gate.context.userId,
    "preview_started",
    { mode: parsed.data.mode },
    { deviceId, cameraId: camera.id },
  );

  return {
    ok: true,
    message: "Preview session requested.",
    previewSessionId: session.id,
    previewUrl: `/api/media/v1/cameras/preview/${session.id}`,
  };
}

export async function endCameraPreviewAction(input: unknown): Promise<CameraActionResult> {
  const gate = await staffGate("operate");
  if (!gate.ok) return { ok: false, message: gate.message };
  const parsed = z.object({ sessionId: z.string().uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, message: fieldMessage(parsed.error) };

  await gate.supabase
    .from("camera_preview_sessions")
    .update({ status: "ended" })
    .eq("id", parsed.data.sessionId)
    .eq("venue_id", gate.context.venue.id)
    .eq("requester_user_id", gate.context.userId);

  return { ok: true, message: "Preview ended." };
}

export async function upsertCameraInventoryAction(input: unknown): Promise<CameraActionResult> {
  const gate = await staffGate("operate");
  if (!gate.ok) return { ok: false, message: gate.message };
  const parsed = cameraInventoryUpsertSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: fieldMessage(parsed.error) };

  const fields = {
    source_key: parsed.data.sourceKey.toLowerCase(),
    title: parsed.data.title,
    protocol: parsed.data.protocol,
    connection_target: parsed.data.connectionTarget?.trim() || null,
    connection_port: parsed.data.connectionPort ?? null,
    is_program_output: parsed.data.isProgramOutput,
    supports_ptz: parsed.data.isProgramOutput ? false : parsed.data.supportsPtz,
    supports_zoom: parsed.data.isProgramOutput ? false : parsed.data.supportsZoom,
    supports_presets: parsed.data.isProgramOutput ? false : parsed.data.supportsPresets,
    supports_preset_save: parsed.data.isProgramOutput ? false : parsed.data.supportsPresetSave,
    supports_focus: parsed.data.isProgramOutput ? false : parsed.data.supportsFocus,
    enabled: parsed.data.enabled,
    notes: parsed.data.notes?.trim() || null,
  };

  let inventoryId = parsed.data.id ?? null;
  if (inventoryId) {
    const { error } = await gate.supabase
      .from("camera_inventory")
      .update(fields)
      .eq("id", inventoryId)
      .eq("venue_id", gate.context.venue.id);
    if (error) return { ok: false, message: cameraSqlMessage(error.message) };
  } else {
    const { count } = await gate.supabase
      .from("camera_inventory")
      .select("id", { count: "exact", head: true })
      .eq("venue_id", gate.context.venue.id);
    const { data, error } = await gate.supabase
      .from("camera_inventory")
      .insert({ ...fields, venue_id: gate.context.venue.id, sort_order: count ?? 0 })
      .select("id")
      .single();
    if (error) return { ok: false, message: cameraSqlMessage(error.message) };
    inventoryId = data.id;
  }

  // Re-adding a camera clears any prior dismiss/hide so the Mac can report it again.
  await unhideCameraSourceKey(gate.supabase, gate.context.venue.id, fields.source_key);

  // Seed / update operational source row so it appears immediately in the UI.
  const { data: device } = await gate.supabase
    .from("camera_connector_devices")
    .select("id")
    .eq("venue_id", gate.context.venue.id)
    .is("revoked_at", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const linkStatus =
    fields.protocol === "simulated"
      ? "simulated"
      : fields.protocol.startsWith("visca")
        ? "visca_pending"
        : fields.protocol === "ndi_ptz"
          ? "ndi_pending"
          : "unknown";

  const sourceFields = {
    device_id: device?.id ?? null,
    inventory_id: inventoryId,
    title: fields.title,
    protocol: fields.protocol,
    is_simulated: fields.protocol === "simulated",
    is_program_output: fields.is_program_output,
    supports_ptz: fields.supports_ptz,
    supports_zoom: fields.supports_zoom,
    supports_presets: fields.supports_presets,
    supports_preset_save: fields.supports_preset_save,
    supports_focus: fields.supports_focus,
    online: false,
    last_error:
      fields.protocol === "simulated"
        ? null
        : "Configured in FloBama OS. Waiting for Mac connector / NDI runtime to link this source.",
    connection_target: fields.connection_target,
    connection_port: fields.connection_port,
    link_status: linkStatus,
    capabilities: {
      ptz: fields.supports_ptz,
      zoom: fields.supports_zoom,
      presets: fields.supports_presets,
      presetSave: fields.supports_preset_save,
      focus: fields.supports_focus,
      preview: true,
      speeds: [1, 2, 4, 8, 12, 16],
      presetsList: fields.supports_presets
        ? [
            { id: "1", label: "Wide" },
            { id: "2", label: "Stage left" },
            { id: "3", label: "Stage right" },
          ]
        : [],
    } as unknown as Json,
  };

  const { data: existingSource } = await gate.supabase
    .from("camera_sources")
    .select("id")
    .eq("venue_id", gate.context.venue.id)
    .eq("source_key", fields.source_key)
    .maybeSingle();

  if (existingSource) {
    await gate.supabase.from("camera_sources").update(sourceFields).eq("id", existingSource.id);
  } else {
    await gate.supabase.from("camera_sources").insert({
      ...sourceFields,
      venue_id: gate.context.venue.id,
      source_key: fields.source_key,
    });
  }

  await writeAudit(gate.context.venue.id, gate.context.userId, "camera_inventory_upsert", {
    sourceKey: fields.source_key,
    protocol: fields.protocol,
  });
  revalidateCameras();
  return { ok: true, message: `${fields.title} saved. The Mac will pick it up on the next sync.` };
}

export async function deleteCameraInventoryAction(input: unknown): Promise<CameraActionResult> {
  const gate = await staffGate("operate");
  if (!gate.ok) return { ok: false, message: gate.message };
  const parsed = cameraInventoryDeleteSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: fieldMessage(parsed.error) };

  const { data: item, error: findError } = await gate.supabase
    .from("camera_inventory")
    .select("id, source_key, title")
    .eq("id", parsed.data.id)
    .eq("venue_id", gate.context.venue.id)
    .maybeSingle();
  if (findError) return { ok: false, message: cameraSqlMessage(findError.message) };
  if (!item) return { ok: false, message: "Camera not found." };

  const hideError = await hideCameraSourceKey(
    gate.supabase,
    gate.context.venue.id,
    gate.context.userId,
    item.source_key,
  );
  if (hideError && !/does not exist|schema cache|could not find/i.test(hideError.message)) {
    return { ok: false, message: cameraSqlMessage(hideError.message) };
  }

  const { error } = await gate.supabase
    .from("camera_inventory")
    .delete()
    .eq("id", item.id)
    .eq("venue_id", gate.context.venue.id);
  if (error) return { ok: false, message: cameraSqlMessage(error.message) };

  const { error: sourceError } = await gate.supabase
    .from("camera_sources")
    .delete()
    .eq("venue_id", gate.context.venue.id)
    .eq("source_key", item.source_key);
  if (sourceError) return { ok: false, message: cameraSqlMessage(sourceError.message) };

  await writeAudit(gate.context.venue.id, gate.context.userId, "camera_inventory_deleted", {
    sourceKey: item.source_key,
  });
  revalidateCameras();
  return { ok: true, message: `${item.title} removed.` };
}

export async function deleteCameraSourceAction(input: unknown): Promise<CameraActionResult> {
  const gate = await staffGate("operate");
  if (!gate.ok) return { ok: false, message: gate.message };
  const parsed = cameraSourceDeleteSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: fieldMessage(parsed.error) };

  const { data: source, error: findError } = await gate.supabase
    .from("camera_sources")
    .select("id, source_key, title, inventory_id")
    .eq("id", parsed.data.cameraId)
    .eq("venue_id", gate.context.venue.id)
    .maybeSingle();
  if (findError) return { ok: false, message: cameraSqlMessage(findError.message) };
  if (!source) return { ok: false, message: "Camera not found." };

  const hideError = await hideCameraSourceKey(
    gate.supabase,
    gate.context.venue.id,
    gate.context.userId,
    source.source_key,
  );
  if (hideError && !/does not exist|schema cache|could not find/i.test(hideError.message)) {
    return { ok: false, message: cameraSqlMessage(hideError.message) };
  }

  if (source.inventory_id) {
    await gate.supabase
      .from("camera_inventory")
      .delete()
      .eq("id", source.inventory_id)
      .eq("venue_id", gate.context.venue.id);
  } else {
    await gate.supabase
      .from("camera_inventory")
      .delete()
      .eq("venue_id", gate.context.venue.id)
      .eq("source_key", source.source_key);
  }

  const { error: sourceError } = await gate.supabase
    .from("camera_sources")
    .delete()
    .eq("id", source.id)
    .eq("venue_id", gate.context.venue.id);
  if (sourceError) return { ok: false, message: cameraSqlMessage(sourceError.message) };

  await writeAudit(gate.context.venue.id, gate.context.userId, "camera_source_deleted", {
    sourceKey: source.source_key,
  });
  revalidateCameras();
  return { ok: true, message: `${source.title} deleted.` };
}

const cameraViewLabelSchema = z.object({
  cameraId: z.string().uuid(),
  slot: z.number().int().min(CAMERA_ALIAS_SLOT).max(99),
  label: z.string().trim().max(64),
});

export async function setCameraViewLabelAction(input: unknown): Promise<CameraActionResult> {
  const gate = await staffGate("configure");
  if (!gate.ok) return { ok: false, message: gate.message };
  const parsed = cameraViewLabelSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: fieldMessage(parsed.error) };
  const { cameraId, slot, label } = parsed.data;
  const venueId = gate.context.venue.id;
  const { data: camera, error: loadError } = await gate.supabase.from("camera_sources")
    .select("source_key, protocol, is_simulated, is_program_output")
    .eq("venue_id", venueId).eq("id", cameraId).maybeSingle();
  if (loadError || !camera) return { ok: false, message: "Camera not found." };
  if (slot >= 0 && (camera.is_program_output || camera.is_simulated || camera.protocol !== "ndi_ptz")) {
    return { ok: false, message: "Named Room View slots are only available for NDI PTZ cameras." };
  }
  const table = gate.supabase.from("camera_view_labels");
  const { error } = label
    ? await table.upsert({ venue_id: venueId, source_key: camera.source_key, slot, label },
      { onConflict: "venue_id,source_key,slot" })
    : await table.delete().eq("venue_id", venueId).eq("source_key", camera.source_key).eq("slot", slot);
  if (error) {
    if (isMissingCameraRelation(error.message)) {
      return { ok: false, message: "Camera names require the camera view labels database update." };
    }
    return { ok: false, message: "Could not update the FloBama camera label." };
  }
  await writeAudit(venueId, gate.context.userId, "camera_view_label_updated", { slot, removed: !label }, { cameraId });
  revalidateCameras();
  revalidatePath("/dashboard");
  return { ok: true, message: slot === CAMERA_ALIAS_SLOT
    ? (label ? "Camera renamed in FloBama OS." : "Original camera name restored.")
    : (label ? "Existing preset linked in FloBama OS." : "Preset link removed in FloBama OS.") };
}
