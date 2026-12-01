export type PlaybackCode = "mixed-content" | "drm" | "unsupported" | "codec";

/** Lowercased name with quality tags and punctuation removed. Keeps Greek, Arabic, Cyrillic, and CJK. */
export function normalizedChannelName(name: string): string {
  return name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\[[^\]]*\]|\([^)]*\)/g, " ")
    .replace(/\b(hd|sd|fhd|uhd|4k|8k|hevc|h265|h264|1080p|720p|2160p|fullhd|high definition)\b/gi, " ")
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Key stored on a channel row. Never returns "".
 * Latin names keep the short ASCII key. Other scripts keep the normalized name.
 * A name that is only a quality tag or punctuation returns null.
 */
export function channelNameKey(name: string): string | null {
  const folded = normalizedChannelName(name);
  const latin = folded.replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  const chosen = latin.length >= 3 ? latin : folded;
  const clipped = chosen.slice(0, 120).trim();
  return clipped.length > 0 ? clipped : null;
}

/** Merge on the stored-style key, or the normalized name when that key is missing or shorter than 3 characters. */
export function channelDedupeKey(name: string, id: string): string {
  const key = channelNameKey(name);
  if (key && key.length >= 3) return key;
  const folded = normalizedChannelName(name);
  if (folded.length > 0) return folded.slice(0, 120);
  return `row:${id}`;
}

/** Lower is a better browser source. Null means the URL looks playable. */
export function playbackRank(code: string | null | undefined): number {
  if (!code) return 0;
  if (code === "codec") return 1;
  if (code === "mixed-content" || code === "proxied") return 2;
  return 3;
}

export type LineupRow = {
  id: string;
  name: string;
  playbackCode: string | null;
  sortOrder: number;
  favorite: boolean;
};

/**
 * One row per normalized name. A source that looks playable beats a broken one.
 * Equal sources keep the earlier sort order, then the smaller id.
 * The row is a favorite when any provider copy was favorited.
 */
export function mergeChannels<T extends LineupRow>(rows: T[]): T[] {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = channelDedupeKey(row.name, row.id);
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }
  const merged: T[] = [];
  for (const list of groups.values()) {
    const best = [...list].sort((left, right) => {
      const rank = playbackRank(left.playbackCode) - playbackRank(right.playbackCode);
      if (rank !== 0) return rank;
      if (left.sortOrder !== right.sortOrder) return left.sortOrder - right.sortOrder;
      return left.id < right.id ? -1 : 1;
    })[0];
    if (!best) continue;
    merged.push({ ...best, favorite: list.some((row) => row.favorite) });
  }
  return merged.sort((left, right) => left.sortOrder - right.sortOrder || left.name.localeCompare(right.name) || (left.id < right.id ? -1 : 1));
}

/** Put a directly playable source ahead of one already marked mixed-content or proxied. */
export function orderPlaybackUrls(
  primary: { streamUrl: string; playbackCode: string | null },
  rows: { streamUrl: string; playbackCode: string | null; sortOrder: number }[],
): { streamUrl: string; fallbackUrls: string[] } {
  const rest = fallbackStreamUrls(primary.streamUrl, rows);
  const ranked = [{ streamUrl: primary.streamUrl, playbackCode: primary.playbackCode, sortOrder: -1 }, ...rows];
  const byUrl = new Map(ranked.map((row) => [row.streamUrl, row.playbackCode]));
  const ordered = [primary.streamUrl, ...rest].sort((left, right) => playbackRank(byUrl.get(left)) - playbackRank(byUrl.get(right)));
  return { streamUrl: ordered[0] ?? primary.streamUrl, fallbackUrls: ordered.slice(1, 4) };
}

export function fallbackStreamUrls(
  primary: string,
  rows: { streamUrl: string; playbackCode: string | null; sortOrder: number }[],
): string[] {
  const seen = new Set<string>([primary]);
  return [...rows]
    .filter((row) => row.streamUrl && row.playbackCode !== "drm" && row.playbackCode !== "unsupported")
    .sort((left, right) => {
      const rank = playbackRank(left.playbackCode) - playbackRank(right.playbackCode);
      if (rank !== 0) return rank;
      return left.sortOrder - right.sortOrder;
    })
    .map((row) => row.streamUrl)
    .filter((url) => {
      if (seen.has(url)) return false;
      seen.add(url);
      return true;
    })
    .slice(0, 3);
}
