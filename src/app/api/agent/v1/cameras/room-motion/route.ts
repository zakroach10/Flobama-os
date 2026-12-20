import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateCameraDevice, readBearerToken } from "@/lib/cameras/agent-auth";
import { activeRoomTakeover, ROOM_TAKEOVER_CAPABILITY } from "@/lib/cameras/room-view-takeover";
import { roomCommandMatchesViewer } from "@/lib/cameras/room-preset-session";
import { ROOM_PRESET_RECEIPT_TTL_MS, verifyRoomPresetStore } from "@/lib/cameras/room-preset-store";
import { roomViewHostEnabled } from "@/lib/cameras/room-view-session";

import { roomOfferIncludesDirectPtz } from "@/lib/cameras/room-view-offer";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  sessionId: z.string().uuid(),
  presetStore: z.literal(true).optional(),
  results: z.array(z.object({
    id: z.string().uuid(),
    status: z.enum(["expired", "rejected", "completed"]),
    reason: z.string().max(300).optional(),
    presetStore: z.literal(true).optional(),
  })).max(20),
});

export async function POST(request: Request) {
  const token = readBearerToken(request);
  if (!token) return NextResponse.json({ error: "Device token required." }, { status: 401 });
  const auth = await authenticateCameraDevice(token);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { admin, device } = auth;
  if (!roomViewHostEnabled(process.env.FLOBAMA_LAN_ROOM_VIEW, process.env.VERCEL_ENV, device.venue_id)) return NextResponse.json({ commands: [] }, { status: 403 });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid Room View motion request." }, { status: 400 });

  const now = new Date().toISOString();
  const { data: viewer, error: viewerError } = await admin.from("camera_preview_sessions")
    .select("camera_id,requester_user_id,created_at,offer_sdp,answer_sdp")
    .eq("id",parsed.data.sessionId).eq("device_id",device.id).eq("venue_id",device.venue_id)
    .eq("mode","webrtc").eq("status","active").gt("expires_at",now).maybeSingle();
  if (viewerError) return NextResponse.json({ commands: [] }, { status: 503 });
  if (!viewer?.requester_user_id) return NextResponse.json({ commands: [] }, { status: 403 });
  const takeover = !device.remote_control_enabled && device.status_detail?.startsWith(ROOM_TAKEOVER_CAPABILITY)
    ? await activeRoomTakeover(admin,parsed.data.sessionId,viewer.requester_user_id,now) : null;
  if (!device.remote_control_enabled && !takeover) return NextResponse.json({ commands: [] }, { status: 403 });
  const direct = Boolean(viewer.offer_sdp && roomOfferIncludesDirectPtz(viewer.offer_sdp));
  let directControlMs = 0;
  if (direct) {
    const {data: lease, error} = await admin.from("camera_control_leases").select("expires_at")
      .eq("camera_id",viewer.camera_id).eq("venue_id",device.venue_id)
      .eq("holder_user_id",viewer.requester_user_id).gt("expires_at",now).maybeSingle();
    if (error) return NextResponse.json({commands:[]},{status:503});
    directControlMs = Math.max(0, Math.min(1500, Date.parse(lease?.expires_at ?? now)-Date.now()));
  }
  const forViewer = {
    device_id: device.id, venue_id: device.venue_id, camera_id: viewer.camera_id,
    issued_by: viewer.requester_user_id, status: "pending" as const,
  };
  const supported = direct ? ["ptz_stop", "ptz_preset_recall"] as const
    : ["ptz_move", "ptz_zoom", "ptz_stop", "ptz_preset_recall"] as const;
  // Preset saves are accepted only through this booth endpoint and are claimed
  // before delivery. An interrupted response may fail, but must not re-store.
  const presetResults = parsed.data.results;
  const presetScope = { ...forViewer, status:"accepted" as const, kind:"ptz_preset_save" as const };
  const presetCommit = async (result: (typeof presetResults)[number]) => {
    const { data:row, error } = await admin.from("camera_commands").select("id,payload,expires_at")
      .match(presetScope).eq("id",result.id).maybeSingle();
    if (error) return false;
    if (!row) return true;
    const target = {id:row.id,venueId:device.venue_id,cameraId:viewer.camera_id,deviceId:device.id,userId:forViewer.issued_by,expiresAt:row.expires_at};
    const slot = verifyRoomPresetStore(target,row.payload);
    if (!slot || slot.roomSessionId !== parsed.data.sessionId ||
        Date.now() > Date.parse(row.expires_at) + ROOM_PRESET_RECEIPT_TTL_MS) return true;
    let status = result.status === "completed" ? "completed" as const : "rejected" as const;
    let reason = result.status === "completed" ? null : (result.reason ?? "The booth rejected the save.");
    if (status === "completed") {
      const { data:source } = await admin.from("camera_sources").select("source_key")
        .eq("venue_id",device.venue_id).eq("id",viewer.camera_id).eq("device_id",device.id).maybeSingle();
      const saved = source?.source_key === slot.sourceKey && await admin.from("camera_view_labels").upsert({
        venue_id:device.venue_id,source_key:slot.sourceKey,slot:slot.slot,label:slot.label,
      }, { onConflict:"venue_id,source_key,slot" });
      if (!saved || saved.error) {
        status = "rejected";
        reason = "The camera accepted the save, but FloBama couldn’t save its name. Link the existing slot in Settings.";
      }
    }
    const receipt = await admin.from("camera_commands")
      .update({ status, reject_reason:reason, completed_at:now }).match(presetScope).eq("id",row.id);
    return !receipt.error;
  };
  // This executes only while a store command is outstanding; the usual motion
  // response schema still works for older workers and requires no extra query.
  const storeReceipts = presetResults.filter(r => r.presetStore === true);
  for (const result of storeReceipts) {
    if (!await presetCommit(result)) return NextResponse.json({commands:[]},{status:503});
  }
  const acknowledgements = await Promise.all(parsed.data.results.filter(r => r.presetStore !== true).map(r => admin.from("camera_commands")
    .update({ status:r.status, reject_reason:r.reason ?? null, completed_at:now })
    .match(forViewer).in("kind",supported).eq("id",r.id)));
  if (acknowledgements.some(r=>r.error)) return NextResponse.json({ commands: [] }, { status: 503 });
  const earliest = takeover && takeover.confirmed_at > viewer.created_at ? takeover.confirmed_at : viewer.created_at;
  const mayDeliverStore = parsed.data.presetStore === true && device.remote_control_enabled && Boolean(viewer.answer_sdp);
  const eligibleKinds = mayDeliverStore ? [...supported, "ptz_preset_save" as const] : supported;
  const { data, error } = await admin.from("camera_commands")
    .select("id,kind,payload,expires_at").match(forViewer).in("kind",eligibleKinds)
    .gt("expires_at",now).gte("issued_at",earliest).order("issued_at",{ascending:false}).limit(20);
  if (error) return NextResponse.json({commands:[]},{status:503});
  const ordinary = (data ?? []).filter(c=>c.kind !== "ptz_preset_save" && roomCommandMatchesViewer(c.kind,c.payload,parsed.data.sessionId));
  // Never send any other movement in the same poll as a store command.
  // Invalid/forged rows are ignored rather than falling back to a stored slot.
  const candidate = (data ?? []).find(c => c.kind === "ptz_preset_save" && verifyRoomPresetStore({
    id:c.id,venueId:device.venue_id,cameraId:viewer.camera_id,deviceId:device.id,userId:forViewer.issued_by,expiresAt:c.expires_at,
  },c.payload)?.roomSessionId === parsed.data.sessionId);
  if (candidate && mayDeliverStore) {
    const { data:saveLease, error:saveLeaseError } = await admin.from("camera_control_leases").select("expires_at")
      .eq("venue_id",device.venue_id).eq("camera_id",viewer.camera_id)
      .eq("holder_user_id",viewer.requester_user_id).gt("expires_at",now).maybeSingle();
    if (saveLeaseError) return NextResponse.json({commands:[]},{status:503});
    if (!saveLease) return NextResponse.json({directControlMs:0, takeoverUntil:null, commands:[]});
    const { data:claim, error:claimError } = await admin.from("camera_commands")
      .update({ status:"accepted", accepted_at:now }).match(forViewer).eq("kind","ptz_preset_save")
      .eq("id",candidate.id).gt("expires_at",new Date().toISOString()).select("id").maybeSingle();
    if (claimError) return NextResponse.json({commands:[]},{status:503});
    if (claim) return NextResponse.json({ directControlMs:0, takeoverUntil:null, commands:[{
      id:candidate.id, kind:candidate.kind, payload:candidate.payload, expiresAt:candidate.expires_at,
    }] });
  }
  return NextResponse.json({ directControlMs, takeoverUntil:takeover?.expires_at ?? null, commands:ordinary.reverse().map(c=>({
    id:c.id, kind:c.kind, payload:c.payload, expiresAt:c.expires_at,
  })) });
}
