import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/database.types";

const sessionIdSchema = z.string().uuid();

export async function checkRoomPresetSession(
  admin: SupabaseClient<Database>,
  request: { sessionId: unknown; venueId: string; cameraId: string; deviceId: string; userId: string; now: string },
) {
  const session = sessionIdSchema.safeParse(request.sessionId);
  if (!session.success) return { status: "not_live" as const };
  // WEBRTC rows are intentionally invisible to staff API clients. The caller
  // must authorize the Room View role and venue before passing a server client.
  const { data, error } = await admin.from("camera_preview_sessions").select("id")
    .eq("id",session.data).eq("venue_id",request.venueId).eq("camera_id",request.cameraId)
    .eq("device_id",request.deviceId).eq("requester_user_id",request.userId)
    .eq("mode","webrtc").eq("status","active").gt("expires_at",request.now)
    .not("answer_sdp","is",null).maybeSingle();
  if (error) return { status: "unavailable" as const };
  return data ? { status: "live" as const, id: data.id } : { status: "not_live" as const };
}

export function roomCommandMatchesViewer(kind: string, payload: Json, sessionId: string) {
  if (kind !== "ptz_preset_recall") return true;
  return Boolean(payload && typeof payload === "object" && !Array.isArray(payload) && payload.roomSessionId === sessionId);
}
