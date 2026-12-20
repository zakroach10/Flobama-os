import "server-only";
import type { StaffContext } from "@/lib/auth/staff";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { canViewBandCosts } from "@/lib/auth/band-costs";

export const BAND_COST_COLUMNS = "booked_cents, paid_cents, paid_confirmed_at, updated_at" as const;

export async function getBandCost(context: StaffContext, eventId: string) {
  if (!canViewBandCosts(context)) return null;
  const db = createServiceRoleClient();
  if (!db) return { cost: null, available: false } as const;
  const { data, error } = await db.from("event_band_costs").select(BAND_COST_COLUMNS)
    .eq("event_id", eventId).eq("venue_id", context.venue.id).maybeSingle();
  return { cost: data, available: !error } as const;
}
