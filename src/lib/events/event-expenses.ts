import { z } from "zod";
import { parseUsdCents } from "@/lib/events/band-costs";

export type EventExpense = {
  id: string;
  title: string;
  amount_cents: number;
  created_at: string;
  updated_at: string;
};
export const EVENT_EXPENSE_COLUMNS = "id, title, amount_cents, created_at, updated_at" as const;

const eventId = z.string().uuid();
const id = z.string().uuid();
const expectedUpdatedAt = z.string().datetime({ offset: true });
const fields = {
  eventId,
  title: z.string().trim().min(1).max(120),
  amount: z.string().max(16).transform(parseUsdCents).pipe(z.number().int().min(0).max(99999999)),
};
export const eventExpenseInput = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("add"), id, ...fields }).strict(),
  z.object({ operation: z.literal("edit"), id, expectedUpdatedAt, ...fields }).strict(),
  z.object({ operation: z.literal("remove"), eventId, id, expectedUpdatedAt }).strict(),
]);
