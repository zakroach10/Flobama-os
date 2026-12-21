import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { saveEventExpense } from "@/actions/event-expenses";
import type { StaffContext } from "@/lib/auth/staff";
import { eventExpenseInput } from "@/lib/events/event-expenses";
import { getEventExpenses } from "@/lib/queries/event-expenses";

const mocks = vi.hoisted(() => ({
  getStaffContext: vi.fn(), createClient: vi.fn(), revalidatePath: vi.fn(),
}));
vi.mock("@/lib/auth/staff", () => ({ getStaffContext: mocks.getStaffContext }));
vi.mock("@/lib/supabase/admin", () => ({ createServiceRoleClient: mocks.createClient }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("server-only", () => ({}));

const eventId = "11111111-1111-4111-8111-111111111111";
const venueId = "22222222-2222-4222-8222-222222222222";
const actorId = "33333333-3333-4333-8333-333333333333";
const id = "44444444-4444-4444-8444-444444444444";
const updatedAt = "2026-12-21T05:55:00+00:00";
const admin = { status: "ok", role: "admin", menus: ["programming"], venue: { id: venueId, wall_ops_user_id: null },
  userId: actorId, email: "test@example.com" } as StaffContext;
const row = { id, title: "Stage rental", amount_cents: 9010, created_at: updatedAt, updated_at: updatedAt };
const add = { eventId, id, title: " Stage rental ", amount: "90.10", operation: "add" as const };

function setup(existingEvent = true) {
  const events = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: existingEvent ? { id: eventId } : null, error: null }) };
  const expenses = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(),
    insert: vi.fn().mockReturnThis(), update: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue({ data: [row], error: null }),
    maybeSingle: vi.fn().mockResolvedValue({ data: row, error: null }),
    single: vi.fn().mockResolvedValue({ data: row, error: null }),
  };
  mocks.createClient.mockReturnValue({ from: vi.fn((name: string) => name === "events" ? events : expenses) });
  return { events, expenses };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("WALL_OPS_EMAIL", "");
  mocks.getStaffContext.mockResolvedValue(admin);
});
afterEach(() => vi.unstubAllEnvs());

describe("private event expenses", () => {
  it("stores exact cents, supports explicit zero, and rejects blanks, negatives, excess decimals, and extra fields", () => {
    expect(eventExpenseInput.parse(add)).toMatchObject({ amount: 9010, title: "Stage rental" });
    expect(eventExpenseInput.parse({ ...add, amount: "0" })).toMatchObject({ amount: 0 });
    for (const amount of ["", "-1", "2.345", "1e5", "1000000"]) {
      expect(eventExpenseInput.safeParse({ ...add, amount }).success).toBe(false);
    }
    expect(eventExpenseInput.safeParse({ ...add, title: "   " }).success).toBe(false);
    expect(eventExpenseInput.safeParse({ ...add, venueId }).success).toBe(false);
  });

  it("rejects non-admin, inaccessible menus and dedicated wall accounts before touching the database", async () => {
    for (const context of [
      { ...admin, role: "manager" },
      { ...admin, menus: ["screens"] },
      { ...admin, venue: { id: venueId, wall_ops_user_id: actorId } },
    ] as StaffContext[]) {
      mocks.getStaffContext.mockResolvedValue(context);
      expect((await saveEventExpense(add)).ok).toBe(false);
      expect(await getEventExpenses(context, eventId)).toBeNull();
    }
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("won't write for an event outside the staff venue and scopes the new row", async () => {
    const miss = setup(false);
    expect((await saveEventExpense(add)).ok).toBe(false);
    expect(miss.events.eq).toHaveBeenCalledWith("venue_id", venueId);
    expect(miss.expenses.insert).not.toHaveBeenCalled();
    const { expenses } = setup();
    expect(await saveEventExpense(add)).toEqual({ ok: true, row });
    expect(expenses.insert).toHaveBeenCalledWith({
      id, event_id: eventId, venue_id: venueId, title: row.title, amount_cents: 9010, updated_by: actorId,
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith(`/programming/${eventId}`);
  });

  it("does not duplicate an expense when the same add is retried", async () => {
    const { expenses } = setup();
    expenses.single.mockResolvedValue({ data: null, error: { code: "23505" } });
    expect(await saveEventExpense(add)).toEqual({ ok: true, row });
    expect(expenses.eq).toHaveBeenCalledWith("venue_id", venueId);
    expect(expenses.eq).toHaveBeenCalledWith("event_id", eventId);
    expect(expenses.is).toHaveBeenCalledWith("removed_at", null);
    expect((await saveEventExpense({ ...add, amount: "94" })).ok).toBe(false);
  });

  it("scopes edits and removals by event, venue, ID, and version; a stale item is not reported as saved", async () => {
    const { expenses } = setup();
    const edit = { ...add, operation: "edit", expectedUpdatedAt: updatedAt };
    expect((await saveEventExpense(edit)).ok).toBe(true);
    expect(expenses.update).toHaveBeenCalledWith({ title: row.title, amount_cents: 9010, updated_by: actorId });
    for (const [key, value] of Object.entries({ event_id: eventId, venue_id: venueId, id, updated_at: updatedAt })) {
      expect(expenses.eq).toHaveBeenCalledWith(key, value);
    }
    expect(expenses.is).toHaveBeenCalledWith("removed_at", null);
    expenses.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    expect((await saveEventExpense(edit)).ok).toBe(false);
    expect((await saveEventExpense({ operation: "remove", eventId, id, expectedUpdatedAt: updatedAt })).ok).toBe(true);
    expect(expenses.update).toHaveBeenLastCalledWith({ removed_at: expect.any(String), updated_by: actorId });
  });

  it("does not count removed rows and never reports a failed query as an empty total", async () => {
    const { expenses } = setup();
    expect(await getEventExpenses(admin, eventId)).toEqual({ available: true, rows: [row] });
    expect(expenses.eq).toHaveBeenCalledWith("venue_id", venueId);
    expect(expenses.eq).toHaveBeenCalledWith("event_id", eventId);
    expect(expenses.is).toHaveBeenCalledWith("removed_at", null);
    expenses.limit.mockResolvedValueOnce({ data: null, error: { code: "123" } });
    expect(await getEventExpenses(admin, eventId)).toEqual({ available: false });
  });
});
