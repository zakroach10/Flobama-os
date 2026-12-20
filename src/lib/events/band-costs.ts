import { z } from "zod";

export type BandCost = {
  booked_cents: number | null;
  paid_cents: number | null;
  paid_confirmed_at: string | null;
  updated_at: string;
};

export function parseUsdCents(value: string): number | null | undefined {
  const input = value.trim();
  if (input === "") return null;
  const parts = /^(\d{1,6})(?:\.(\d{1,2}))?$/.exec(input);
  if (!parts) return undefined;
  return Number(parts[1]) * 100 + Number((parts[2] ?? "").padEnd(2, "0"));
}

export function editableUsdCents(cents: number | null | undefined) {
  return cents == null ? "" : (cents / 100).toFixed(2);
}

export const bandCostInput = z.object({
  eventId: z.string().uuid(),
  expectedUpdatedAt: z.string().datetime({ offset: true }).nullable(),
  booked: z.string().max(16),
  paid: z.string().max(16),
  confirmPaidChange: z.boolean(),
}).strict();
