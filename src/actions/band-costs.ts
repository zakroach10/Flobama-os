"use server";

import { revalidatePath } from "next/cache";
import { getStaffContext } from "@/lib/auth/staff";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { canViewBandCosts } from "@/lib/auth/band-costs";
import { bandCostInput, parseUsdCents, type BandCost } from "@/lib/events/band-costs";
import { BAND_COST_COLUMNS } from "@/lib/queries/band-costs";

type Result = { ok: true; value: BandCost } | { ok: false; message: string };
const fail = (message: string): Result => ({ ok: false, message });

export async function saveBandCostAction(input: unknown): Promise<Result> {
  const context = await getStaffContext();
  if (!canViewBandCosts(context)) return fail("Only authorized venue administrators can manage band costs.");
  const db = createServiceRoleClient();
  if (!db) return fail("Band costs are not available yet.");
  const parsed = bandCostInput.safeParse(input);
  if (!parsed.success) return fail("Check the band cost fields and try again.");
  const { eventId, expectedUpdatedAt, confirmPaidChange } = parsed.data;
  const booked = parseUsdCents(parsed.data.booked);
  const paid = parseUsdCents(parsed.data.paid);
  if (booked === undefined || paid === undefined) return fail("Enter USD amounts with no more than two decimal places.");

  const venue = context.venue.id;
  const event = await db.from("events").select("id").eq("id", eventId).eq("venue_id", venue).maybeSingle();
  if (!event.data || event.error) return fail("Show not found in this venue.");

  const current = await db.from("event_band_costs").select(BAND_COST_COLUMNS)
    .eq("event_id", eventId).eq("venue_id", venue).maybeSingle();
  if (current.error) return fail("Band costs are not available yet.");
  if ((current.data?.updated_at ?? null) !== expectedUpdatedAt) {
    return fail("The costs changed since this page loaded. Refresh before saving.");
  }

  const paidChanged = (current.data?.paid_cents ?? null) !== paid;
  if (paidChanged && !confirmPaidChange) return fail("Confirm that you verified the payment change.");
  if (!current.data && booked === null && paid === null) return fail("Enter a booked amount or a verified payment first.");

  const fields = {
    booked_cents: booked,
    updated_by: context.userId,
    ...(paidChanged ? {
      paid_cents: paid,
      paid_confirmed_by: paid === null ? null : context.userId,
      paid_confirmed_at: paid === null ? null : new Date().toISOString(),
    } : {}),
  };

  const result = current.data
    ? await db.from("event_band_costs").update(fields)
      .eq("event_id", eventId).eq("venue_id", venue).eq("updated_at", current.data.updated_at)
      .select(BAND_COST_COLUMNS).maybeSingle()
    : await db.from("event_band_costs").insert({ event_id: eventId, venue_id: venue, ...fields })
      .select(BAND_COST_COLUMNS).single();
  if (!result.data || result.error) {
    return fail(result.error?.code === "23505" || !result.error
      ? "The costs changed while you were editing. Refresh before saving."
      : "Could not save the band costs.");
  }
  revalidatePath(`/programming/${eventId}`);
  return { ok: true, value: result.data };
}
