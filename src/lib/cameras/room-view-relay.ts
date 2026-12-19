// Server-only: the provider key must never leave the backend. Only temporary
// ICE credentials are issued to an authorized viewer or its paired device.
import type { createServiceRoleClient } from "@/lib/supabase/admin";

const ENDPOINT = "https://rtc.live.cloudflare.com/v1/turn/keys/";
const TTL_SECONDS = 2 * 60 * 60;
const turnUrl = /^turns?:turn\.cloudflare\.com:(?:3478|5349|443)\?transport=(?:tcp|udp)$/;

type Env = Record<string, string | undefined>;
export function roomViewRelayConfig({ ROOM_VIEW_TURN_KEY_ID, ROOM_VIEW_TURN_SECRET }: Env) {
  return ROOM_VIEW_TURN_KEY_ID && ROOM_VIEW_TURN_SECRET
    && /^[a-f0-9]{32}$/i.test(ROOM_VIEW_TURN_KEY_ID)
    ? { key: ROOM_VIEW_TURN_KEY_ID, secret: ROOM_VIEW_TURN_SECRET } : null;
}

export async function roomViewRelayBudget(db: NonNullable<ReturnType<typeof createServiceRoleClient>>, venue: string, side: "viewer" | "booth") {
  // Durable across serverless instances. A reload or concurrent tabs must
  // not mint an unbounded number of credentials against the provider account.
  const { data, error } = await db.rpc("integration_consume_rate_limit", {
    p_bucket_key: `room-view-relay:${venue}:${side}`,
    p_limit: 24, p_window_seconds: 300,
  });
  return !error && data !== null && typeof data === "object" && !Array.isArray(data) && data.allowed === true;
}

export async function issueRoomViewIce(config: NonNullable<ReturnType<typeof roomViewRelayConfig>>, request = fetch): Promise<RTCIceServer[]> {
  const response = await request(`${ENDPOINT}${config.key}/credentials/generate-ice-servers`, {
    method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(4500),
    headers: { authorization: `Bearer ${config.secret}`, "content-type": "application/json" },
    body: JSON.stringify({ ttl: TTL_SECONDS }),
  });
  if (!response.ok) throw new Error("Room View relay is unavailable.");
  const value: unknown = await response.json();
  const servers = (value as { iceServers?: unknown } | null)?.iceServers;
  const results: RTCIceServer[] = [];
  if (Array.isArray(servers)) {
    for (const server of servers.slice(0, 4)) {
      const urls = (Array.isArray(server?.urls) ? server.urls : [server?.urls])
        .filter((url: unknown): url is string => typeof url === "string" && turnUrl.test(url));
      if (urls.length && typeof server.username === "string" && server.username.length > 0 && server.username.length <= 256 &&
          typeof server.credential === "string" && server.credential.length > 0 && server.credential.length <= 512) {
        results.push({ urls, username: server.username, credential: server.credential });
      }
    }
  }
  if (results.length === 0) throw new Error("Room View relay returned no usable servers.");
  return results;
}
