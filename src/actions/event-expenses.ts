"use server";

import { revalidatePath } from "next/cache";
import { canViewBandCosts } from "@/lib/auth/band-costs";
import { getStaffContext } from "@/lib/auth/staff";
import { EVENT_EXPENSE_COLUMNS, eventExpenseInput, type EventExpense } from "@/lib/events/event-expenses";
import { createServiceRoleClient } from "@/lib/supabase/admin";

type Result = { ok: true; row: EventExpense } | { ok: false; message: string };
const fail = (message: string): Result => ({ ok: false, message });

export async function saveEventExpense(input: unknown): Promise<Result> {
  const context = await getStaffContext();
  if (!canViewBandCosts(context)) return fail("Only venue admins can manage event costs.");
  const parsed = eventExpenseInput.safeParse(input);
  if (!parsed.success) return fail("Enter a title and a USD amount with up to two decimal places.");
  const expense = parsed.data;
  const { eventId, id } = expense;
  const db = createServiceRoleClient();
  if (!db) return fail("Event costs are unavailable right now.");
  const venueId = context.venue.id;
  const event = await db.from("events").select("id").eq("venue_id", venueId).eq("id", eventId).maybeSingle();
  if (event.error) return fail("Could not check this event.");
  if (!event.data) return fail("Event not found in this venue.");

  if (expense.operation === "add") {
    const { data, error } = await db.from("event_expenses").insert({
      id, event_id: eventId, venue_id: venueId, title: expense.title,
      amount_cents: expense.amount, updated_by: context.userId,
    }).select(EVENT_EXPENSE_COLUMNS).single();
    if (error?.code === "23505") {
      // A network retry must not add a second charge item, or read a different event's item.
      const existing = await db.from("event_expenses").select(EVENT_EXPENSE_COLUMNS)
        .eq("id", id).eq("event_id", eventId).eq("venue_id", venueId).is("removed_at", null).maybeSingle();
      if (!existing.error && existing.data?.title === expense.title && existing.data.amount_cents === expense.amount) {
        revalidatePath(`/programming/${eventId}`);
        return { ok: true, row: existing.data };
      }
      return fail("This item changed. Refresh the event before trying again.");
    }
    if (error || !data) return fail("Could not add the expense.");
    revalidatePath(`/programming/${eventId}`);
    return { ok: true, row: data };
  }

  const changes = expense.operation === "remove"
    ? { removed_at: new Date().toISOString(), updated_by: context.userId }
    : { title: expense.title, amount_cents: expense.amount, updated_by: context.userId };
  const { data, error } = await db.from("event_expenses").update(changes)
    .eq("id", id).eq("event_id", eventId).eq("venue_id", venueId)
    .eq("updated_at", expense.expectedUpdatedAt).is("removed_at", null)
    .select(EVENT_EXPENSE_COLUMNS).maybeSingle();
  if (error) return fail("Could not update the expense.");
  if (!data) return fail("This item changed. Refresh the event before trying again.");
  revalidatePath(`/programming/${eventId}`);
  return { ok: true, row: data };
}
