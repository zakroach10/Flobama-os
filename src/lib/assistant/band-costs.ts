import "server-only";
import { DateTime } from "luxon";
import { canViewBandCosts } from "@/lib/auth/band-costs";
import type { StaffContext } from "@/lib/auth/staff";
import { artistCostKey, artistCostTotals, type ArtistCostFact } from "@/lib/events/calendar-history";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { BAND_COST_REPLY_PREFIX, type AssistantBandCostLookup } from "@/lib/assistant/plan";

const ZONE = "America/Chicago";
const PAGE_SIZE = 500;
const MAX_ROWS_PER_TABLE = 10_000;
const MAX_ARTISTS = 5;
const MONEY = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

type HistoryRow = {
  artist_name: string | null; title: string; local_day: string; linked_event_id: string | null;
  calendar_fee_cents: number | null; paid_cents: number | null;
};
type PaidShow = {
  event_id: string; paid_cents: number | null; events: { title: string; starts_at: string } | null;
};

type DayRange = { from: string | null; to: string | null; label: string };
type Answer = { ok: boolean; reply: string; href?: string; hrefLabel?: string; changed?: false };
const failure = (reply: string): Answer => ({ ok: false, reply, changed: false });
const cost = (cents: number) => MONEY.format(cents / 100);

export function bandCostRange(lookup: AssistantBandCostLookup, now = new Date()): DayRange | null {
  const today = DateTime.fromJSDate(now, { zone: ZONE });
  if (lookup.range === "all") return { from: null, to: null, label: "all recorded dates" };
  if (lookup.range === "ytd") {
    return { from: today.startOf("year").toISODate(), to: today.toISODate(), label: "year to date" };
  }
  const valid = (day: string | null): day is string => Boolean(day && /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    DateTime.fromISO(day, { zone: ZONE }).isValid);
  if (!valid(lookup.from) || !valid(lookup.to) || lookup.from > lookup.to) return null;
  return { from: lookup.from, to: lookup.to, label: `${lookup.from} to ${lookup.to}` };
}

function inRange(day: string, { from, to }: DayRange) {
  return (!from || day >= from) && (!to || day <= to);
}

/** Match Artist Costs: a linked show gets its private payment once; calendar fees are separate. */
export function assistantBandCostFacts(history: HistoryRow[], payments: PaidShow[], range: DayRange): ArtistCostFact[] {
  const linkedIds = new Set(history.flatMap((row) => row.linked_event_id ? [row.linked_event_id] : []));
  const paidByEvent = new Map(payments.map((row) => [row.event_id, row.paid_cents]));
  const facts: ArtistCostFact[] = [];
  const countedLinked = new Set<string>();
  for (const row of history) {
    if (!inRange(row.local_day, range)) continue;
    const linked = row.linked_event_id;
    if (linked && countedLinked.has(linked)) continue;
    if (linked) countedLinked.add(linked);
    const paidCents = linked ? paidByEvent.get(linked) ?? null : row.paid_cents;
    if (!row.artist_name && paidCents === null && row.calendar_fee_cents === null) continue;
    facts.push({ artist: row.artist_name ?? row.title, calendarFeeCents: row.calendar_fee_cents, paidCents });
  }
  for (const row of payments) {
    if (linkedIds.has(row.event_id) || row.paid_cents === null || !row.events) continue;
    const day = DateTime.fromISO(row.events.starts_at, { zone: ZONE }).toISODate();
    if (!day || !inRange(day, range)) continue;
    facts.push({ artist: row.events.title, calendarFeeCents: null, paidCents: row.paid_cents });
  }
  return facts;
}

function answerFromFacts(lookup: AssistantBandCostLookup, range: DayRange, facts: ArtistCostFact[]): Answer {
  const groups = artistCostTotals(facts);
  const needle = artistCostKey(lookup.artist ?? "");
  const query = new URLSearchParams({ range: lookup.range });
  if (lookup.range === "custom" && range.from && range.to) {
    query.set("from", range.from);
    query.set("to", range.to);
  }
  if (needle && lookup.artist) query.set("q", lookup.artist);
  const linkedReply = (reply: string): Answer => ({
    ok: true, reply: `${BAND_COST_REPLY_PREFIX}${range.label} (Central time):\n${reply}`,
    href: `/programming/history?${query}`, hrefLabel: "Open Artist Costs", changed: false,
  });

  const exact = needle && groups.find(({ artist }) => artistCostKey(artist) === needle);
  const matches = exact ? [exact] : needle ? groups.filter(({ artist }) => artistCostKey(artist).includes(needle)) : groups;
  if (needle && !exact && matches.length > 1) {
    return linkedReply(`Which artist did you mean? ${matches.slice(0, MAX_ARTISTS).map(({ artist }) => artist.slice(0, 110)).join(", ")}${matches.length > MAX_ARTISTS ? ", and others" : ""}.`);
  }
  if (!matches.length) return linkedReply("No artist cost records matched. This does not mean there were no payments.");
  const describe = (artist: (typeof matches)[number]) => `${artist.artist.slice(0, 110)}: ${artist.confirmedCount
    ? `${cost(artist.confirmedPaid)} confirmed paid` : "no verified payment"}; ${artist.feeCount
    ? `${cost(artist.calendarFees)} listed in the calendar` : "no fee listed in the calendar"}.`;
  if (needle) return linkedReply(describe(matches[0]));
  const paidCount = matches.reduce((total, row) => total + row.confirmedCount, 0);
  const feeCount = matches.reduce((total, row) => total + row.feeCount, 0);
  const totalPaid = matches.reduce((sum, row) => sum + row.confirmedPaid, 0);
  const totalFees = matches.reduce((sum, row) => sum + row.calendarFees, 0);
  const total = `${paidCount ? cost(totalPaid) + " confirmed paid" : "No verified payments"}; ${feeCount
    ? cost(totalFees) + " listed in the calendar" : "no fees listed in the calendar"}.`;
  const preview = matches.slice(0, MAX_ARTISTS).map(describe).join("\n");
  return linkedReply(`${total}\n${preview}${matches.length > MAX_ARTISTS ? "\nOpen Artist Costs for all artists." : ""}`);
}

async function readPages<T>(load: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>) {
  const rows: T[] = [];
  for (let offset = 0; offset <= MAX_ROWS_PER_TABLE; offset += PAGE_SIZE) {
    const page = await load(offset, offset + PAGE_SIZE - 1);
    if (page.error || !page.data) return { status: "error" } as const;
    if (rows.length + page.data.length > MAX_ROWS_PER_TABLE) return { status: "too-large" } as const;
    rows.push(...page.data);
    if (page.data.length < PAGE_SIZE) return { status: "ok", rows } as const;
  }
  return { status: "too-large" } as const;
}

export async function answerAssistantBandCosts(context: StaffContext | undefined, lookup: AssistantBandCostLookup): Promise<Answer> {
  if (!context || !canViewBandCosts(context)) return failure("Artist Costs are only available to authorized venue administrators.");
  if (lookup.artist && !artistCostKey(lookup.artist)) return failure("Tell me which artist you want to check.");
  const range = bandCostRange(lookup);
  if (!range) return failure("Give me a valid start and end date for that cost report.");
  const db = createServiceRoleClient();
  if (!db) return failure("Artist Costs are not available right now.");
  const venueId = context.venue.id;

  // Read the same private sources as Artist Costs. Keep all link IDs to avoid double-counting a
  // linked payment if a calendar show date and the internal event date fall in different ranges.
  const [history, payments] = await Promise.all([
    readPages<HistoryRow>((from, to) => db.from("calendar_show_history")
      .select("artist_name,title,local_day,linked_event_id,calendar_fee_cents,paid_cents")
      .eq("venue_id", venueId).order("local_day", { ascending: false }).order("id").range(from, to)),
    readPages<PaidShow>((from, to) => db.from("event_band_costs")
      .select("event_id,paid_cents,events!inner(title,starts_at)")
      .eq("venue_id", venueId).eq("events.venue_id", venueId).not("paid_cents", "is", null)
      .order("event_id").range(from, to)),
  ]);
  if (history.status === "too-large" || payments.status === "too-large") {
    return { ...failure("There are too many records to total here without dropping some. Open Artist Costs for the full report."),
      href: "/programming/history", hrefLabel: "Open Artist Costs" };
  }
  if (history.status !== "ok" || payments.status !== "ok") return failure("Could not read Artist Costs. No total was calculated.");
  return answerFromFacts(lookup, range, assistantBandCostFacts(history.rows, payments.rows, range));
}
