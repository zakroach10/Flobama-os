import { DateTime } from "luxon";
import type { PublicEventJson } from "@/lib/public/listings";
import { venueWeekBounds } from "@/lib/timezone";
import { formatWeekRangeLabel } from "@/lib/screens/week";

export const LED_SCHEDULE_WIDTH = 1920;
export const LED_SCHEDULE_HEIGHT = 1080;
export const LED_SCHEDULE_PAGE_SIZE = 8;
export const LED_SCHEDULE_IMAGE_ROUTE = "/api/staff/led-event-schedule";

export type LedScheduleWeek = "this" | "next";

export function isLedScheduleWeek(value: unknown): value is LedScheduleWeek {
  return value === "this" || value === "next";
}

export type LedScheduleEvent = { id: string; title: string; when: string };
export type LedScheduleLayout = { rangeLabel: string; pages: LedScheduleEvent[][]; eventCount: number };

export function ledScheduleBounds(week: LedScheduleWeek, instant: Date, timeZone: string) {
  const { start } = venueWeekBounds(instant, timeZone);
  const weekStart = week === "next" ? start.plus({ weeks: 1 }) : start;
  return { start: weekStart, end: weekStart.plus({ weeks: 1 }) };
}

export function ledScheduleLayout(
  week: LedScheduleWeek,
  instant: Date,
  timeZone: string,
  events: Pick<PublicEventJson, "id" | "name" | "startsAt">[],
): LedScheduleLayout {
  const { start, end } = ledScheduleBounds(week, instant, timeZone);
  const rows = events
    .map((event) => ({ ...event, local: DateTime.fromISO(event.startsAt, { zone: "utc" }).setZone(timeZone) }))
    .filter((event) => event.local.isValid && +event.local >= +start && +event.local < +end)
    .sort((a, b) => +a.local - +b.local || a.id.localeCompare(b.id))
    .map(({ id, name, local }) => ({
      id,
      title: name.trim().replace(/\s+/gu, " "),
      when: local.toFormat("ccc, LLL d · h:mm a"),
    }));
  const pages: LedScheduleEvent[][] = [];
  for (let index = 0; index < rows.length; index += LED_SCHEDULE_PAGE_SIZE) {
    pages.push(rows.slice(index, index + LED_SCHEDULE_PAGE_SIZE));
  }
  return { rangeLabel: formatWeekRangeLabel(start, end), eventCount: rows.length, pages };
}

export function splitLedScheduleTitle(title: string) {
  // Two large lines remain legible from across the venue. Break unusually long
  // words by character and replace overflow with a visible ellipsis.
  const chars = Array.from(title);
  const lineBudget = 750;
  const estimatedWidth = (char: string) =>
    /[MW@%&]/u.test(char) ? 38 :
    /[A-Z0-9]/u.test(char) ? 27 :
    /[ilI.,'!| ]/u.test(char) ? 13 :
    /[^\u0020-\u024f]/u.test(char) ? 40 :
    24;
  const capacity = (line: string[], available: number) => {
    let used = 0;
    return line.findIndex((char) => (used += estimatedWidth(char)) > available);
  };
  const max = capacity(chars, lineBudget);
  if (max < 0) return [title];
  const splitAt = chars.slice(0, max + 1).lastIndexOf(" ");
  const firstEnd = splitAt >= max * 0.6 ? splitAt : max;
  const first = chars.slice(0, firstEnd).join("").trimEnd();
  const rest = Array.from(chars.slice(firstEnd).join("").trimStart());
  const clipped = capacity(rest, lineBudget) >= 0;
  const second = clipped ? rest.slice(0, capacity(rest, lineBudget - 40)).join("").trimEnd() + "…" : rest.join("");
  return [first, second];
}
