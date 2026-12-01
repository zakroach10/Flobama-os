import type { SupabaseClient } from "@supabase/supabase-js";
import { SafeFetchError, safeGet } from "@/lib/live-tv/ssrf";

/** Public Flix-Streams live hosts. The account id is never part of this list. */
export const FLIX_LIVE_HOSTS = [
  "https://live.flixnest.app",
  "https://live2.flixnest.app",
  "https://live3.flixnest.app",
  "https://live4.flixnest.app",
  "https://live5.flixnest.app",
  "https://live6.flixnest.app",
] as const;

/** One playlist per provider. The suffix is appended to the account id in the path. */
export const FLIX_PROVIDERS = [
  { suffix: "trex", label: "Trex" },
  { suffix: "strong", label: "Strong8K" },
  { suffix: "dream", label: "Dream 4K" },
  { suffix: "dino", label: "DINO" },
  { suffix: "cloud", label: "Neo 4K Pro" },
] as const;

export type FlixProvider = (typeof FLIX_PROVIDERS)[number];

const USER_RE = /^[A-Za-z0-9._-]{1,80}$/;

export function readFlixAccount(): { user: string; password: string | null } | null {
  const user = process.env.FLIX_XTREAM_USER?.trim() ?? "";
  if (!USER_RE.test(user)) return null;
  const password = process.env.FLIX_XTREAM_PASSWORD?.trim() ?? "";
  return { user, password: password || null };
}

export function flixLiveUrl(host: string, user: string, suffix: string, file: "playlist.m3u8" | "epg.xml.gz") {
  const origin = host.replace(/\/$/, "");
  return `${origin}/u/${user}.${suffix}/live/${file}`;
}

/** Same path on each Flix host, starting with the host already in the saved link. */
export function flixCandidateUrls(url: string): string[] {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return [url];
  }
  const known = FLIX_LIVE_HOSTS.some((host) => new URL(host).host === parsed.host);
  if (!known) return [url];
  const rest = `${parsed.pathname}${parsed.search}`;
  const ordered = [parsed.origin, ...FLIX_LIVE_HOSTS.filter((host) => new URL(host).host !== parsed.host)];
  return [...new Set(ordered.map((host) => `${host.replace(/\/$/, "")}${rest}`))];
}

function basicAuthHeader(): Record<string, string> | null {
  const account = readFlixAccount();
  if (!account?.password) return null;
  return { authorization: `Basic ${Buffer.from(`${account.user}:${account.password}`).toString("base64")}` };
}

/** Download a playlist or guide. Tries the other Flix hosts, then the account password only after a 401. */
export async function fetchFlixResource(url: string, timeoutMs: number) {
  const candidates = flixCandidateUrls(url);
  let last: unknown;
  for (const candidate of candidates) {
    try {
      return await safeGet(candidate, { timeoutMs });
    } catch (error) {
      last = error;
      const denied = error instanceof SafeFetchError && error.code === "http" && /status 401/.test(error.message);
      const auth = denied ? basicAuthHeader() : null;
      if (!auth) continue;
      try {
        return await safeGet(candidate, { timeoutMs, headers: auth });
      } catch (retryError) {
        last = retryError;
      }
    }
  }
  if (last instanceof SafeFetchError) throw last;
  throw new SafeFetchError("The playlist could not be downloaded.", "network");
}

type Client = SupabaseClient;

/**
 * When the account id is in the environment, keep five playlist rows for this venue.
 * The URLs are written only to the database. When the env var is unset, seeded rows are left as they are.
 */
export async function ensureFlixPlaylists(client: Client, venueId: string) {
  const account = readFlixAccount();
  if (!account) return;
  const existing = await client
    .from("live_tv_playlists" as never)
    .select("id, label, source_url, epg_url")
    .eq("venue_id", venueId);
  if (existing.error) return;
  const rows = (existing.data ?? []) as Array<{ id: string; label: string; source_url: string | null; epg_url: string | null }>;
  for (const provider of FLIX_PROVIDERS) {
    const sourceUrl = flixLiveUrl(FLIX_LIVE_HOSTS[0], account.user, provider.suffix, "playlist.m3u8");
    const epgUrl = flixLiveUrl(FLIX_LIVE_HOSTS[0], account.user, provider.suffix, "epg.xml.gz");
    const current = rows.find((row) => row.label === provider.label);
    if (current?.source_url === sourceUrl && current.epg_url === epgUrl) continue;
    if (current) {
      await client
        .from("live_tv_playlists" as never)
        .update({ source_url: sourceUrl, epg_url: epgUrl, source_text: null } as never)
        .eq("id", current.id)
        .eq("venue_id", venueId);
      continue;
    }
    const inserted = await client.from("live_tv_playlists" as never).insert({
      venue_id: venueId,
      label: provider.label,
      source_kind: "m3u",
      source_url: sourceUrl,
      source_text: null,
      epg_url: epgUrl,
    } as never);
    if (inserted.error && /source_kind/i.test(inserted.error.message)) {
      await client.from("live_tv_playlists" as never).insert({
        venue_id: venueId,
        label: provider.label,
        source_url: sourceUrl,
        source_text: null,
        epg_url: epgUrl,
      } as never);
    }
  }
}
