import type { createServiceRoleClient } from "@/lib/supabase/admin";

export const ROOM_TAKEOVER_MS = 5 * 60_000;
export const ROOM_TAKEOVER_CAPABILITY = "Room View ready · PTZ takeover v1 ·";
type Db = NonNullable<ReturnType<typeof createServiceRoleClient>>;

export function isRoomTakeoverOwner(userId: string, configured = process.env.FLOBAMA_ROOM_TAKEOVER_USER_ID) {
  return Boolean(configured && userId === configured);
}

export async function activeRoomTakeover(db: Db, sessionId: string, userId: string, now: string) {
  if (!isRoomTakeoverOwner(userId)) return null;
  const {data, error} = await db.from("room_view_ptz_takeovers").select("confirmed_at,expires_at")
    .eq("session_id",sessionId).lte("confirmed_at",now).gt("expires_at",now).maybeSingle();
  return error ? null : data;
}
