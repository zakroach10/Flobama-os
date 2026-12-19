import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateCameraDevice, readBearerToken } from "@/lib/cameras/agent-auth";
import { roomViewHostEnabled } from "@/lib/cameras/room-view-session";
import { issueRoomViewIce, roomViewRelayBudget, roomViewRelayConfig } from "@/lib/cameras/room-view-relay";

export const dynamic = "force-dynamic";
const bodySchema = z.object({ sessionId: z.string().uuid() });
const reply = (body: object, status = 200) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

export async function POST(request: Request) {
  const token = readBearerToken(request);
  if (!token) return reply({ error: "Device token required." }, 401);
  const auth = await authenticateCameraDevice(token);
  if (!auth.ok) return reply({ error: auth.error }, auth.status);
  const { admin, device } = auth;
  if (!roomViewHostEnabled(process.env.FLOBAMA_LAN_ROOM_VIEW, process.env.VERCEL_ENV, device.venue_id)) {
    return reply({ error: "Room View is unavailable." }, 403);
  }
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return reply({ error: "Invalid Room View session." }, 400);
  const { data, error } = await admin.from("camera_preview_sessions").select("id,offer_sdp")
    .eq("id", body.data.sessionId).eq("device_id", device.id).eq("venue_id", device.venue_id)
    .eq("mode", "webrtc").eq("status", "requested").gt("expires_at", new Date().toISOString()).maybeSingle();
  if (error || !data) return reply({ error: "No active Room View request." }, 404);
  const config = roomViewRelayConfig(process.env);
  if (!config || !/^a=candidate:[^\r\n]* typ relay(?:\s|$)/m.test(data.offer_sdp ?? "")) return reply({ iceServers: [] });
  if (!(await roomViewRelayBudget(admin, device.venue_id, "booth"))) return reply({ error: "Relay busy." }, 429);
  try {
    return reply({ iceServers: await issueRoomViewIce(config) });
  } catch {
    return reply({ error: "Relay unavailable." }, 503);
  }
}
