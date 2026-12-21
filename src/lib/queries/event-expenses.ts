import "server-only";
import { canViewBandCosts } from "@/lib/auth/band-costs";
import type { StaffContext } from "@/lib/auth/staff";
import { EVENT_EXPENSE_COLUMNS, type EventExpense } from "@/lib/events/event-expenses";
import { createServiceRoleClient } from "@/lib/supabase/admin";

const PAGE_SIZE = 200;
export async function getEventExpenses(context: StaffContext, eventId: string): Promise<
  { available: true; rows: EventExpense[] } | { available: false } | null
> {
  if (!canViewBandCosts(context)) return null;
  const db = createServiceRoleClient();
  if (!db) return { available: false };
  const rows: EventExpense[] = [];
  let lastId: string | undefined;
  for (;;) {
    let query = db.from("event_expenses").select(EVENT_EXPENSE_COLUMNS)
      .eq("event_id", eventId).eq("venue_id", context.venue.id).is("removed_at", null)
      .order("id").limit(PAGE_SIZE);
    if (lastId) query = query.gt("id", lastId);
    const { data, error } = await query;
    if (error || !data) return { available: false };
    rows.push(...data);
    if (data.length < PAGE_SIZE) return { available: true, rows: rows.sort((a, b) =>
      a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)) };
    lastId = data[data.length - 1].id;
  }
}
