import { DateTime } from "luxon";
import { DEFAULT_VENUE_TIMEZONE } from "@/lib/constants";
import { venueWeekBounds } from "@/lib/timezone";
import type { PublicEventJson } from "@/lib/public/listings";
import type { WeekSlideDay } from "@/lib/screens/week";

export const SOCIAL_CLOSURE_MAX_LABEL = 32;
export type SocialClosure = { dateKey: string; label: string };
export type SocialClosureDate = { dateKey: string; label: string; hasShows: boolean };
export type SocialClosureSpec = { weekStart: string; closures: SocialClosure[] };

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
    || value.closures.length < 1 || value.closures.length > 7) return null;

  const allowedDates = new Set(socialClosureDates(value.weekStart, []).map((day) => day.dateKey));
  const closures: SocialClosure[] = [];
  for (const item of value.closures) {
    if (!item || typeof item.dateKey !== "string" || typeof item.label !== "string"
      || !allowedDates.delete(item.dateKey) || /[\p{Cc}\p{Cf}]/u.test(item.label)
      || item.label.length > SOCIAL_CLOSURE_MAX_LABEL) return null;
    closures.push({ dateKey: item.dateKey, label: item.label.trim().replace(/\s+/g, " ") });
  }
  return { weekStart: value.weekStart, closures: closures.sort((a, b) => a.dateKey.localeCompare(b.dateKey)) };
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
