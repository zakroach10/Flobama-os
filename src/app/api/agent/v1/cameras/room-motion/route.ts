import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateCameraDevice, readBearerToken } from "@/lib/cameras/agent-auth";
import { roomViewHostEnabled } from "@/lib/cameras/room-view-session";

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
  if (!roomViewHostEnabled(process.env.FLOBAMA_LAN_ROOM_VIEW, process.env.VERCEL_ENV, device.venue_id) ||
      !device.remote_control_enabled) return NextResponse.json({ commands: [] }, { status: 403 });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid Room View motion request." }, { status: 400 });

  const now = new Date().toISOString();
  const { data: viewer, error: viewerError } = await admin.from("camera_preview_sessions")
    .select("camera_id,requester_user_id,created_at")
    .eq("id",parsed.data.sessionId).eq("device_id",device.id).eq("venue_id",device.venue_id)
    .eq("mode","webrtc").eq("status","active").gt("expires_at",now).maybeSingle();
  if (viewerError) return NextResponse.json({ commands: [] }, { status: 503 });
  if (!viewer?.requester_user_id) return NextResponse.json({ commands: [] }, { status: 403 });
  const forViewer = {
    device_id: device.id, venue_id: device.venue_id, camera_id: viewer.camera_id,
    issued_by: viewer.requester_user_id, status: "pending" as const,
  };
  const supported = ["ptz_move", "ptz_zoom", "ptz_stop", "ptz_preset_recall"] as const;
  const acknowledgements = await Promise.all(parsed.data.results.map(r => admin.from("camera_commands")
    .update({ status:r.status, reject_reason:r.reason ?? null, completed_at:now })
    .match(forViewer).in("kind",supported).eq("id",r.id)));
  if (acknowledgements.some(r=>r.error)) return NextResponse.json({ commands: [] }, { status: 503 });
  const { data, error } = await admin.from("camera_commands")
    .select("id,kind,payload,expires_at").match(forViewer).in("kind",supported)
    .gt("expires_at",now).gte("issued_at",viewer.created_at).order("issued_at",{ascending:false}).limit(20);
  if (error) return NextResponse.json({commands:[]},{status:503});
  return NextResponse.json({ commands: (data ?? []).reverse().map(c=>({
    id:c.id, kind:c.kind, payload:c.payload, expiresAt:c.expires_at,
  })) });
}
