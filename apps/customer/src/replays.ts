import type { Recording } from "./api";

export const REPLAYS_HREF = "/recordings";

function replayTimestamp(value: string | null) {
  const time = value ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? time : null;
}

function normalizeSearch(value: string) {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

export function browseReplays(recordings: readonly Recording[], query: string) {
  const terms = normalizeSearch(query).split(/\s+/).filter(Boolean);
  const seen = new Set<string>();
  return recordings.flatMap((recording) => {
    if (!recording.id || seen.has(recording.id) || !recording.playbackUrl) return [];
    seen.add(recording.id);
    const haystack = normalizeSearch([recording.title, recording.artistName, recording.eventTitle].filter(Boolean).join(" "));
    return terms.every((term) => haystack.includes(term)) ? [recording] : [];
  }).sort((a, b) => (replayTimestamp(b.recordedAt) ?? -Infinity) - (replayTimestamp(a.recordedAt) ?? -Infinity) || a.title.localeCompare(b.title));
}

const replayDate = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Chicago", month: "short", day: "numeric", year: "numeric",
});

export function replayDetails(recording: Recording) {
  const date = replayTimestamp(recording.recordedAt);
  const source = [recording.artistName, recording.eventTitle]
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value) && normalizeSearch(value ?? "") !== normalizeSearch(recording.title))
    .filter((value, index, labels) => labels.findIndex((label) => normalizeSearch(label) === normalizeSearch(value)) === index)
    .join(" · ");
  const seconds = recording.durationSeconds;
  let duration: string | null = null;
  if (typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0) {
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    duration = hours ? `${hours} hr${minutes % 60 ? ` ${minutes % 60} min` : ""}` : minutes ? `${minutes} min` : "Under 1 min";
  }
  return { source, date: date === null ? null : replayDate.format(date), duration };
}
