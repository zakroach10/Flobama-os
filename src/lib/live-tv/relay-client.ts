import { encodeProxyTarget } from "@/lib/live-tv/proxy-path";

/** Loopback ports. 4173 is the Local Runner. 4174 is the relay started on its own. */
export const LIVE_TV_RELAY_ORIGINS = ["http://127.0.0.1:4173", "http://127.0.0.1:4174"];

export function relayHlsUrl(origin: string, token: string, streamUrl: string) {
  const params = new URLSearchParams({
    token,
    u: encodeProxyTarget(streamUrl),
  });
  return `${origin}/live-tv/hls?${params.toString()}`;
}

export async function detectLiveTvRelay(): Promise<{ origin: string; token: string } | null> {
  for (const origin of LIVE_TV_RELAY_ORIGINS) {
    try {
      const response = await fetch(`${origin}/live-tv/health`, { cache: "no-store" });
      if (!response.ok) continue;
      const body = (await response.json()) as { ok?: boolean; token?: unknown };
      if (body.ok === true && typeof body.token === "string" && body.token.length >= 16) {
        return { origin, token: body.token };
      }
    } catch {
      // The next loopback port may still be up.
    }
  }
  return null;
}
