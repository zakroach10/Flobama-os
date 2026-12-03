import { relayProbeDelayMs } from "@/lib/live-tv/backoff";
import { encodeProxyTarget } from "@/lib/live-tv/proxy-path";

/** Loopback ports. 4173 is the Local Runner. 4174 is the relay started on its own. */
export const LIVE_TV_RELAY_ORIGINS = ["http://127.0.0.1:4173", "http://127.0.0.1:4174"];

type RelayHit = { origin: string; token: string };

let probe = { failures: 0, nextAt: 0, result: null as RelayHit | null };

export function resetRelayProbeCache() {
  probe = { failures: 0, nextAt: 0, result: null };
}

export function relayHlsUrl(origin: string, token: string, streamUrl: string) {
  const params = new URLSearchParams({
    token,
    u: encodeProxyTarget(streamUrl),
  });
  return `${origin}/live-tv/hls?${params.toString()}`;
}

/**
 * Probe 4173, then 4174. A miss is cached and the next probe waits.
 * Repeat calls inside that window do not touch the network.
 */
export async function detectLiveTvRelay(options?: {
  now?: number;
  random?: number;
  fetchImpl?: typeof fetch;
}): Promise<RelayHit | null> {
  const now = options?.now ?? Date.now();
  if (now < probe.nextAt) return probe.result;
  const fetchImpl = options?.fetchImpl ?? fetch;
  let found: RelayHit | null = null;
  for (const origin of LIVE_TV_RELAY_ORIGINS) {
    try {
      const response = await fetchImpl(`${origin}/live-tv/health`, {
        cache: "no-store",
        signal: AbortSignal.timeout(700),
      });
      if (!response.ok) continue;
      const body = (await response.json()) as { ok?: boolean; token?: unknown };
      if (body.ok === true && typeof body.token === "string" && body.token.length >= 16) {
        found = { origin, token: body.token };
        break;
      }
    } catch {
      // Connection refused is a miss. Try the other port once, then back off.
    }
  }
  if (found) {
    probe = { failures: 0, nextAt: now + 60_000, result: found };
    return found;
  }
  const failures = probe.failures + 1;
  probe = { failures, nextAt: now + relayProbeDelayMs(failures, options?.random ?? 0), result: null };
  return null;
}
