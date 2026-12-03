import { assessUrl } from "@/lib/live-tv/ssrf";

/** Labels for the admin playlist form. Staff never pick one of these. */
export const LIVE_TV_PROVIDER_LABELS = ["Strong8K", "Trex", "Dream 4K", "DINO"] as const;

export type LiveTvProviderLabel = (typeof LIVE_TV_PROVIDER_LABELS)[number];

/**
 * Keep the server origin and drop any pasted player path or query.
 * Credentials in the pasted URL are discarded here; they belong in the sealed fields.
 */
export function normalizeXtreamServer(raw: string): { ok: true; server: string } | { ok: false; message: string } {
  const assessed = assessUrl(raw.trim());
  if (!assessed.ok) return { ok: false, message: assessed.reason };
  const url = assessed.url;
  url.username = "";
  url.password = "";
  url.search = "";
  url.hash = "";
  url.pathname = url.pathname.replace(/\/(player_api|get|xmltv)\.php$/i, "").replace(/\/+$/, "");
  const server = url.toString().replace(/\/$/, "");
  if (server.length < 8 || server.length > 300) return { ok: false, message: "Check the Xtream server URL." };
  return { ok: true, server };
}

export function xtreamLiveM3uUrl(server: string, username: string, password: string): string {
  const url = new URL(`${server}/get.php`);
  url.searchParams.set("username", username);
  url.searchParams.set("password", password);
  url.searchParams.set("type", "m3u_plus");
  url.searchParams.set("output", "m3u8");
  return url.toString();
}

export function xtreamEpgUrl(server: string, username: string, password: string): string {
  const url = new URL(`${server}/xmltv.php`);
  url.searchParams.set("username", username);
  url.searchParams.set("password", password);
  return url.toString();
}
