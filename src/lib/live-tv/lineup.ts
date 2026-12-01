export type PlaybackCode = "mixed-content" | "drm" | "unsupported" | "codec";

export function channelNameKey(name: string): string {
  const stripped = name
    .toLowerCase()
    .replace(/\[[^\]]*\]|\([^)]*\)/g, " ")
    .replace(/\b(hd|sd|fhd|uhd|4k|8k|hevc|h265|h264|1080p|720p|2160p|fullhd|high definition)\b/g, " ")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return stripped.slice(0, 120);
}

/** Names shorter than three characters stay on their own row so a leftover "HD" cannot collapse the list. */
export function channelDedupeKey(name: string, id: string): string {
  const key = channelNameKey(name);
  return key.length >= 3 ? key : `row:${id}`;
}

/** Lower is a better browser source. Null means the URL looks playable. */
export function playbackRank(code: string | null | undefined): number {
  if (!code) return 0;
  if (code === "codec") return 1;
  if (code === "mixed-content") return 2;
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
