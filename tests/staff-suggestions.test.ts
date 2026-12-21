import { beforeEach, describe, expect, it, vi } from "vitest";
import { canReviewSuggestions, canSubmitSuggestions } from "@/lib/auth/suggestions";
import type { StaffContext } from "@/lib/auth/staff";
import { MASTER_ADMIN_EMAIL } from "@/lib/constants";
import { parseSuggestion } from "@/lib/suggestions";
import { reviewStaffSuggestion, submitStaffSuggestion } from "@/actions/staff-suggestions";

const mocks = vi.hoisted(() => ({ staff: vi.fn(), db: vi.fn(), revalidate: vi.fn() }));
vi.mock("@/lib/auth/staff", () => ({ requireStaff: mocks.staff }));
vi.mock("@/lib/supabase/admin", () => ({ createServiceRoleClient: mocks.db }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));

const admin = {
  status: "ok", role: "admin", menus: ["dashboard", "settings"], email: MASTER_ADMIN_EMAIL,
  userId: "staff", venue: { id: "venue" }, profile: null,
} as Extract<StaffContext, { status: "ok" }>;
const validId = "debde4d6-1504-42fa-aad4-8980d2191491";
const initial = { kind: "idle", message: "" } as const;
function form(input: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(input)) data.set(key, value);
  return data;
}

describe("Staff Suggestions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.staff.mockResolvedValue(admin);
    mocks.db.mockReturnValue(null);
  });

  it("opens staff submission but limits review to Zak's admin session", () => {
    expect(canSubmitSuggestions({ ...admin, email: "another@example.com", role: "viewer" })).toBe(true);
    expect(canReviewSuggestions({ ...admin, email: "another@example.com" })).toBe(false);
    expect(canReviewSuggestions({ ...admin, role: "manager" })).toBe(false);
    expect(canReviewSuggestions(admin)).toBe(true);
    expect(canSubmitSuggestions({ ...admin, role: "interactor", menus: ["audience"] })).toBe(false);
    expect(canSubmitSuggestions({ ...admin, role: "server", menus: ["server"] })).toBe(false);
    expect(canSubmitSuggestions({ status: "unauthenticated" })).toBe(false);
  });

  it("trims and validates suggestion text", () => {
    expect(parseSuggestion(form({ title: "  Better schedule ", details: " See changes earlier " })))
      .toEqual({ title: "Better schedule", details: "See changes earlier" });
    expect(parseSuggestion(form({ title: "  ", details: "No title" }))).toBeNull();
    expect(parseSuggestion(form({ title: "a".repeat(101), details: "No" }))).toBeNull();
    expect(parseSuggestion(form({ title: "Good", details: "a\0b" }))).toBeNull();
  });

  it("binds submission to the signed-in member and venue", async () => {
    const insert = vi.fn().mockResolvedValue({ error: null });
    const from = vi.fn(() => ({ insert }));
    mocks.db.mockReturnValue({ from });
    expect(await submitStaffSuggestion(initial, form({
      id: validId, title: "Test idea", details: "Description", venue_id: "other", status: "approved",
    }))).toMatchObject({ kind: "success" });
    expect(from).toHaveBeenCalledWith("staff_suggestions");
    expect(insert).toHaveBeenCalledWith({ id: validId, venue_id: "venue", submitted_by: "staff", title: "Test idea", details: "Description" });
  });

  it("rejects unauthorized or unsupported decisions before accessing storage", async () => {
    mocks.staff.mockResolvedValueOnce({ ...admin, email: "another@example.com" });
    expect(await reviewStaffSuggestion(initial, form({ id: validId, previous: "pending", decision: "approved" }))).toMatchObject({ kind: "error" });
    expect(await reviewStaffSuggestion(initial, form({ id: validId, previous: "declined", decision: "roadmap" }))).toMatchObject({ kind: "error" });
    expect(mocks.db).not.toHaveBeenCalled();
  });

  it("updates only the expected suggestion in the current venue and allows approved to move onto the roadmap", async () => {
    const chain = { update: vi.fn(), eq: vi.fn(), select: vi.fn(), maybeSingle: vi.fn() };
    chain.update.mockReturnValue(chain);
    chain.eq.mockReturnValue(chain);
    chain.select.mockReturnValue(chain);
    chain.maybeSingle.mockResolvedValue({ data: { id: validId }, error: null });
    mocks.db.mockReturnValue({ from: () => chain });
    expect(await reviewStaffSuggestion(initial, form({ id: validId, previous: "approved", decision: "roadmap" })))
      .toMatchObject({ kind: "success", message: "Added to the roadmap." });
    expect(chain.eq.mock.calls).toEqual([["id", validId], ["venue_id", "venue"], ["status", "approved"]]);
    expect(chain.update).toHaveBeenCalledWith({ status: "roadmap", reviewed_by: "staff", reviewed_at: expect.any(String) });
    chain.maybeSingle.mockResolvedValue({ data: null, error: null });
    expect(await reviewStaffSuggestion(initial, form({ id: validId, previous: "pending", decision: "declined" })))
      .toMatchObject({ kind: "error" });
  });
});
