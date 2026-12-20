"use server";

import { z } from "zod";
import { validRoomViewOffer, roomOfferIncludesDirectPtz, ROOM_DIRECT_PTZ_MARKER } from "@/lib/cameras/room-view-offer";
import { getStaffContext } from "@/lib/auth/staff";
import { canConfigureCameraConnector } from "@/lib/auth/permissions";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { CAMERA_CONNECTOR_STALE_MS } from "@/lib/cameras/types";
import { ROOM_VIEW_LEASE_MS, ROOM_VIEW_READY_MARKER, roomViewHostEnabled } from "@/lib/cameras/room-view-session";

import { issueRoomViewIce, roomViewRelayBudget, roomViewRelayConfig } from "@/lib/cameras/room-view-relay";

const sessionId = z.string().uuid();
const sourceRequest = z.object({ cameraId: z.string().uuid(), offerSdp: z.string().min(10).max(48_000) });
const fail = (message = "Room View is unavailable.") => ({ ok: false as const, message });

async function roomAdmin() {
  const user = await getStaffContext();
  if (user.status !== "ok" || !canConfigureCameraConnector(user.role) ||
      !roomViewHostEnabled(process.env.FLOBAMA_LAN_ROOM_VIEW, process.env.VERCEL_ENV, user.venue.id)) return null;
  const db = createServiceRoleClient();
  return db ? { db, venueId: user.venue.id, userId: user.userId } : null;
}

async function readyCamera(admin: NonNullable<Awaited<ReturnType<typeof roomAdmin>>>, cameraId: string, now: number) {
  const { db, venueId } = admin;
  const { data: camera } = await db.from("camera_sources")
    .select("id,device_id,capabilities").eq("id",cameraId).eq("venue_id",venueId)
    .eq("online",true).eq("is_simulated",false).eq("is_program_output",false)
    .eq("protocol","ndi_ptz").maybeSingle();
  if (!camera?.device_id || !camera.capabilities || typeof camera.capabilities !== "object" ||
      Array.isArray(camera.capabilities) || camera.capabilities.roomView !== true) return { camera: null, connector: null };
  const { data: connector } = await db.from("camera_connector_devices")
    .select("id,status_detail").eq("id",camera.device_id).eq("venue_id",venueId)
    .is("revoked_at",null).like("status_detail",ROOM_VIEW_READY_MARKER+" ·%").gt("last_seen_at",new Date(now - CAMERA_CONNECTOR_STALE_MS).toISOString())
    .maybeSingle();
  return { camera, connector };
}

export async function getRoomViewerIceAction(input: unknown) {
  const admin = await roomAdmin();
  const camera = sessionId.safeParse(input);
  if (!admin || !camera.success) return fail();
  const config = roomViewRelayConfig(process.env);
  const ready = await readyCamera(admin, camera.data, Date.now());
  if (!ready.connector) return fail("The booth Mac is not ready for this camera.");
  const directPtzAvailable = ready.connector.status_detail?.split(" · ").includes(ROOM_DIRECT_PTZ_MARKER) === true;
  const audioAvailable = ready.connector.status_detail?.split(" · ").includes("Room audio v1") === true;
  if (!config) return { ok: true as const, audioAvailable, directPtzAvailable, iceServers: [] as RTCIceServer[] };
  if (!(await roomViewRelayBudget(admin.db, admin.venueId, "viewer"))) return fail("Too many Room View starts. Wait a few minutes and try again.");
  try {
    return { ok: true as const, audioAvailable, directPtzAvailable, iceServers: await issueRoomViewIce(config) };
  } catch {
    // Keep existing on-site viewing available if the relay provider is down.
    return { ok: true as const, audioAvailable, directPtzAvailable, iceServers: [] as RTCIceServer[] };
  }
}

export async function openLiveRoomAction(input: unknown) {
  const admin = await roomAdmin();
  if (!admin) return fail();
  const parsed = sourceRequest.safeParse(input);
  if (!parsed.success || !validRoomViewOffer(parsed.data.offerSdp)) return fail("Invalid video connection request.");
  const { db, venueId, userId } = admin;
  const now = Date.now();
  const { camera, connector } = await readyCamera(admin, parsed.data.cameraId, now);
  if (!camera) return fail("The selected physical NDI camera is not opted in on the booth Mac.");
  if (!connector) return fail("The paired Mac has not reported a ready Room View worker.");

  if (roomOfferIncludesDirectPtz(parsed.data.offerSdp) &&
      !connector.status_detail?.split(" · ").includes(ROOM_DIRECT_PTZ_MARKER)) {
    return fail("The booth worker’s direct controls changed. Select Resume to reconnect.");
  }
  const prior = await db.from("camera_preview_sessions")
    .update({status:"ended",offer_sdp:null,answer_sdp:null})
    .eq("venue_id",venueId).eq("mode","webrtc").eq("requester_user_id",userId)
    .in("status",["requested","active"]);
  if (prior.error) return fail("Could not close the earlier Room View session.");
  const { data, error } = await db.from("camera_preview_sessions").insert({
    camera_id:camera.id, device_id:connector.id, venue_id:venueId, requester_user_id:userId,
    mode:"webrtc",status:"requested",offer_sdp:parsed.data.offerSdp,
    expires_at:new Date(now + ROOM_VIEW_LEASE_MS).toISOString(),
  }).select("id").single();
  if (error || !data) return fail("Could not start Room View.");
  return {ok:true as const,sessionId:data.id};
}

export async function pollLiveRoomAction(input: unknown, keepAlive = false) {
  const admin = await roomAdmin();
  if (!admin) return fail();
  const parsed = sessionId.safeParse(input);
  if (!parsed.success) return fail();
  const { db, venueId, userId } = admin;
  const now = Date.now(), liveAt = new Date(now).toISOString();
  const base = db.from("camera_preview_sessions");
  const query = keepAlive === true
    ? base.update({expires_at:new Date(now + ROOM_VIEW_LEASE_MS).toISOString()}).select("status,answer_sdp")
    : base.select("status,answer_sdp");
  const {data,error} = await query.eq("id",parsed.data).eq("venue_id",venueId)
    .eq("mode","webrtc").eq("requester_user_id",userId).gt("expires_at",liveAt)
    .in("status",["requested","active"]).maybeSingle();
  if (error || !data) return fail("Room View disconnected. Select Resume to start again.");
  return {ok:true as const,status:data.status,answerSdp:data.answer_sdp};
}

export async function closeLiveRoomAction(input: unknown) {
  const admin = await roomAdmin();
  if (!admin) return fail();
  const parsed = sessionId.safeParse(input);
  if (!parsed.success) return fail();
  const { db, venueId, userId } = admin;
  const {error} = await db.from("camera_preview_sessions")
    .update({status:"ended",offer_sdp:null,answer_sdp:null})
    .eq("id",parsed.data).eq("venue_id",venueId).eq("mode","webrtc").eq("requester_user_id",userId);
  return error ? fail() : {ok:true as const};
}
