import "server-only";

import { createHash } from "node:crypto";
import type { StaffContext } from "@/lib/auth/staff";
import { authorizeLedWallConfigure } from "@/lib/auth/permissions";
import { isWallOpsShell } from "@/lib/auth/menus";
import { createAnonSupabaseClient } from "@/lib/supabase/anon";
import { ledScheduleBounds, ledScheduleLayout, type LedScheduleWeek } from "./led-event-schedule";

const ARTWORK_VERSION = 1;
type ScreenStaff = Extract<StaffContext, { status: "ok" }>;

export function canCreateLedEventSchedule(context: StaffContext): context is ScreenStaff {
  return context.status === "ok" && context.menus.includes("screens") &&
    !isWallOpsShell(context.menus) && authorizeLedWallConfigure(context.role).allowed;
}

export async function loadLedEventSchedule(context: ScreenStaff, week: LedScheduleWeek, instant = new Date()) {
  const client = createAnonSupabaseClient();
  if (!client) throw new Error("Public schedule is unavailable.");
  const { start, end } = ledScheduleBounds(week, instant, context.venue.timezone);
  // The anonymous public calendar view, never the staff events or expense tables.
  const from = start.toUTC().toISO();
  const to = end.toUTC().toISO();
  if (!from || !to) throw new Error("Invalid calendar date.");
  const result = await client.from("event_listings").select("id, title, starts_at")
    .eq("venue_id", context.venue.id).gte("starts_at", from).lt("starts_at", to)
    .order("starts_at", { ascending: true }).order("id", { ascending: true }).limit(81);
  if (result.error) throw new Error("Could not read the published schedule.");
  if (result.data.length > 80) throw new Error("Too many published events to prepare this schedule.");
  const layout = ledScheduleLayout(week, instant, context.venue.timezone, result.data.map((event) => ({
    id: event.id, name: event.title, startsAt: event.starts_at,
  })));
  const revision = createHash("sha256")
    .update(JSON.stringify([ARTWORK_VERSION, context.venue.id, layout]))
    .digest("hex");
  return { ...layout, revision };
}

// An existing dated snapshot is reused on repeat submissions and network retries.
export function ledScheduleSceneId(revision: string, pageNumber: number) {
  const hash = createHash("sha256").update(`led-event-schedule:${revision}:${pageNumber}`).digest("hex");
  const variant = ((parseInt(hash[16], 16) & 3) | 8).toString(16);
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-${variant}${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}
