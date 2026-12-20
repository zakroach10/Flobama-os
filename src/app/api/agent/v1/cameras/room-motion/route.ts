import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateCameraDevice, readBearerToken } from "@/lib/cameras/agent-auth";
import { activeRoomTakeover, ROOM_TAKEOVER_CAPABILITY } from "@/lib/cameras/room-view-takeover";
import { roomCommandMatchesViewer } from "@/lib/cameras/room-preset-session";
import { roomViewHostEnabled } from "@/lib/cameras/room-view-session";

import { roomOfferIncludesDirectPtz } from "@/lib/cameras/room-view-offer";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  sessionId: z.string().uuid(),
  results: z.array(z.object({
    id: z.string().uuid(),
    status: z.enum(["expired", "rejected", "completed"]),
    reason: z.string().max(300).optional(),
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
    .select("camera_id,requester_user_id,created_at,offer_sdp")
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
  const acknowledgements = await Promise.all(parsed.data.results.map(r => admin.from("camera_commands")
    .update({ status:r.status, reject_reason:r.reason ?? null, completed_at:now })
    .match(forViewer).in("kind",supported).eq("id",r.id)));
  if (acknowledgements.some(r=>r.error)) return NextResponse.json({ commands: [] }, { status: 503 });
  const earliest = takeover && takeover.confirmed_at > viewer.created_at ? takeover.confirmed_at : viewer.created_at;
  const { data, error } = await admin.from("camera_commands")
    .select("id,kind,payload,expires_at").match(forViewer).in("kind",supported)
    .gt("expires_at",now).gte("issued_at",earliest).order("issued_at",{ascending:false}).limit(20);
  if (error) return NextResponse.json({commands:[]},{status:503});
  return NextResponse.json({ directControlMs, takeoverUntil:takeover?.expires_at ?? null, commands: (data ?? []).filter(c=>roomCommandMatchesViewer(c.kind,c.payload,parsed.data.sessionId)).reverse().map(c=>({
    id:c.id, kind:c.kind, payload:c.payload, expiresAt:c.expires_at,
  })) });
}
