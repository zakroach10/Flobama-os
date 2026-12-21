import { DateTime } from "luxon";
import { DEFAULT_VENUE_TIMEZONE } from "@/lib/constants";
import { venueWeekBounds } from "@/lib/timezone";
import type { PublicEventJson } from "@/lib/public/listings";
import type { WeekSlideDay } from "@/lib/screens/week";

export const SOCIAL_CLOSURE_MAX_LABEL = 32;
export const SOCIAL_ARTWORK_MAX_LABEL = 56;
export const SOCIAL_ARTWORK_MAX_ADDITIONS = 6;
const SOCIAL_ARTWORK_MAX_LABEL_BYTES = 80;
const encoder = new TextEncoder();
const invalidText = /[\p{Cc}\p{Cf}\p{Cs}]/u;
export type SocialClosure = { dateKey: string; label: string };
export type SocialClosureDate = { dateKey: string; label: string; hasShows: boolean };
export type SocialArtworkAddition = { kind: "holiday" | "event"; dateKey: string; label: string; time?: string };
/** Additions are optional so older signed closed-date graphics remain valid. */
export type SocialClosureSpec = { weekStart: string; closures: SocialClosure[]; additions?: SocialArtworkAddition[] };

const localDate = (date: string) => DateTime.fromISO(date, { zone: DEFAULT_VENUE_TIMEZONE });
const dateKey = (local: DateTime) => local.toFormat("yyyy-LL-dd");

export function socialClosureWeekStart(instant = new Date()) {
  return dateKey(venueWeekBounds(instant).start);
}

export function socialClosureWeekInstant(weekStart: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart)) return null;
  const day = localDate(weekStart);
  return day.isValid && day.weekday === 7 ? day.toJSDate() : null;
}

export function socialClosureDates(weekStart: string, events: PublicEventJson[]): SocialClosureDate[] {
  if (!socialClosureWeekInstant(weekStart)) return [];
  const sunday = localDate(weekStart);
  return Array.from({ length: 7 }, (_, index) => {
    const local = sunday.plus({ days: index });
    const end = local.plus({ days: 1 }).toMillis();
    const start = local.toMillis();
    const hasShows = events.some((event) => {
      const eventStart = Date.parse(event.startsAt);
      return eventStart >= start && eventStart < end;
    });
    return { dateKey: dateKey(local), label: local.toFormat("cccc, LLL d"), hasShows };
  });
}

export function parseSocialClosureSpec(value: unknown): SocialClosureSpec | null {
  if (!value || typeof value !== "object" || !("weekStart" in value) || !("closures" in value)
    || typeof value.weekStart !== "string" || !Array.isArray(value.closures)
    || value.closures.length > 7) return null;

  const datesInWeek = new Set(socialClosureDates(value.weekStart, []).map((day) => day.dateKey));
  const unusedClosureDates = new Set(datesInWeek);
  const closures: SocialClosure[] = [];
  for (const item of value.closures) {
    if (!item || typeof item.dateKey !== "string" || typeof item.label !== "string"
      || !unusedClosureDates.delete(item.dateKey) || /[\p{Cc}\p{Cf}]/u.test(item.label)
      || item.label.length > SOCIAL_CLOSURE_MAX_LABEL) return null;
    closures.push({ dateKey: item.dateKey, label: item.label.trim().replace(/\s+/g, " ") });
  }
  const rawAdditions = "additions" in value ? value.additions : undefined;
  if (rawAdditions !== undefined && (!Array.isArray(rawAdditions) || rawAdditions.length > SOCIAL_ARTWORK_MAX_ADDITIONS)) return null;
  const additions: SocialArtworkAddition[] = [];
  const distinctAdditions = new Set<string>();
  for (const item of rawAdditions ?? []) {
    if (!item || (item.kind !== "holiday" && item.kind !== "event")
      || typeof item.dateKey !== "string" || !datesInWeek.has(item.dateKey)
      || typeof item.label !== "string" || invalidText.test(item.label)
      || item.label.length > SOCIAL_ARTWORK_MAX_LABEL || encoder.encode(item.label).length > SOCIAL_ARTWORK_MAX_LABEL_BYTES) return null;
    const label = item.label.trim().replace(/\s+/g, " ");
    if (!label) return null;
    if (item.kind === "event" && !unusedClosureDates.has(item.dateKey)) return null;
    const time = item.time;
    if (time !== undefined && time !== "" && (
      item.kind !== "event" || typeof time !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)
    )) return null;
    const fingerprint = JSON.stringify([item.kind, item.dateKey, label.toUpperCase(), time || ""]);
    if (distinctAdditions.has(fingerprint)) return null;
    distinctAdditions.add(fingerprint);
    additions.push({ kind: item.kind, dateKey: item.dateKey, label, ...(time ? { time } : {}) });
  }
  if (!closures.length && !additions.length) return null;
  return {
    weekStart: value.weekStart,
    closures: closures.sort((a, b) => a.dateKey.localeCompare(b.dateKey)),
    ...(additions.length ? { additions } : {}),
  };
}

export function socialClosureConflict(spec: SocialClosureSpec, events: PublicEventJson[]) {
  const dates = socialClosureDates(spec.weekStart, events);
  return dates.find((day) => day.hasShows && spec.closures.some((closure) => closure.dateKey === day.dateKey)) ?? null;
}

export function withSocialClosures(days: WeekSlideDay[], closures: SocialClosure[]): WeekSlideDay[] {
  return [
    ...days,
    ...closures.filter((closure) => !days.some((day) => day.dateKey === closure.dateKey && day.events.length))
      .map((closure) => {
        const local = localDate(closure.dateKey);
        return {
          dateKey: closure.dateKey,
          weekday: local.toFormat("cccc"),
          dateLabel: local.toFormat("LLL d"),
          events: [{
            id: `closed-${closure.dateKey}`,
            name: closure.label ? `Closed · ${closure.label}` : "Closed",
            time: "",
            artists: [],
            ticketed: false,
            coverCharge: null,
            featured: false,
          }],
        };
      }),
  ].sort((a, b) => a.dateKey.localeCompare(b.dateKey));
}


/** Merge artwork-only rows without touching the original public lineup. */
export function withSocialArtworkEntries(days: WeekSlideDay[], spec: Pick<SocialClosureSpec, "closures" | "additions">): WeekSlideDay[] {
  const merged = new Map(withSocialClosures(days, spec.closures).map((day) => [day.dateKey, day]));
  for (const [index, entry] of (spec.additions ?? []).entries()) {
    const local = localDate(entry.dateKey);
    const day = merged.get(entry.dateKey) ?? {
      dateKey: entry.dateKey,
      weekday: local.toFormat("cccc"),
      dateLabel: local.toFormat("LLL d"),
      events: [],
    };
    const [hour, minute] = entry.time?.split(":").map(Number) ?? [];
    const time = entry.time ? `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour >= 12 ? "PM" : "AM"}` : "";
    const row = {
      id: `art-${entry.kind}-${entry.dateKey}-${index}`,
      name: entry.label,
      time,
      artists: [],
      ticketed: false,
      coverCharge: null,
      featured: false,
    };
    const events = entry.kind === "holiday"
      ? [...day.events.filter((event) => event.id.startsWith("art-holiday-")), row, ...day.events.filter((event) => !event.id.startsWith("art-holiday-"))]
      : [...day.events, row];
    merged.set(entry.dateKey, { ...day, events });
  }
  return [...merged.values()].sort((a, b) => a.dateKey.localeCompare(b.dateKey));
}
