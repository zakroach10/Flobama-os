import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canViewBandCosts } from "@/lib/auth/band-costs";
import type { StaffContext } from "@/lib/auth/staff";
import { parseUsdCents, editableUsdCents } from "@/lib/events/band-costs";
import { saveBandCostAction } from "@/actions/band-costs";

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
const admin = { status: "ok", role: "admin", menus: ["programming"],
  venue: { id: venueId, wall_ops_user_id: null }, userId: actorId, email: "admin@example.test" } as StaffContext;
const input = {eventId, expectedUpdatedAt: null, booked: "350.50", paid: "", confirmPaidChange: false};
const invoice = {
  booked_cents: 35050, paid_cents: null, paid_confirmed_at: null,
  updated_at: "2026-12-20T06:45:00+00:00",
};

function mockTables(current: typeof invoice | null = null, existingEvent = true) {
  const terminal = () => ({ data: invoice, error: null });
  const eq = vi.fn().mockReturnThis();
  const update = vi.fn().mockReturnThis();
  const insert = vi.fn().mockReturnThis();
  const select = vi.fn().mockReturnThis();
  const bandCosts = {
    select, eq, update, insert, single: vi.fn(terminal),
    maybeSingle: vi.fn().mockResolvedValueOnce({data: current, error:null}).mockImplementation(terminal),
  };
  const events = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: existingEvent ? {id:eventId}:null, error: null }),
  };
  mocks.createClient.mockReturnValue({ from: vi.fn((name: string) => name === "events" ? events : bandCosts) });
  return { bandCosts, events };
}

beforeEach(()=>{
  vi.clearAllMocks();
  vi.stubEnv("WALL_OPS_EMAIL", "");
  mocks.getStaffContext.mockResolvedValue(admin);
});
afterEach(()=>vi.unstubAllEnvs());

describe("internal band costs",()=>{
  it("parses exact USD cents without treating blank as zero",()=>{
    expect(parseUsdCents("")).toBeNull();
    expect(parseUsdCents("0")).toBe(0);
    expect(parseUsdCents("350.5")).toBe(35050);
    expect(parseUsdCents("999999.99")).toBe(99999999);
    for (const bad of ["$350","1,000","-3","1e2","350.555","1000000","350 extra"]) {
      expect(parseUsdCents(bad)).toBeUndefined();
    }
    expect(editableUsdCents(0)).toBe("0.00");
  });
  it("requires venue-admin programming access and excludes the dedicated wall account",async()=>{
    expect(canViewBandCosts(admin)).toBe(true);
    const nonAdmin = {...admin, role:"manager"} as StaffContext;
    expect(canViewBandCosts(nonAdmin)).toBe(false);
    expect(canViewBandCosts({...admin, menus:["screens"]} as StaffContext)).toBe(false);
    vi.stubEnv("WALL_OPS_EMAIL", "admin@example.test");
    expect(canViewBandCosts(admin)).toBe(false);
    mocks.getStaffContext.mockResolvedValue(nonAdmin);
    expect((await saveBandCostAction(input)).ok).toBe(false);
    expect(mocks.createClient).not.toHaveBeenCalled();
  });
  it("stores a booked amount without asserting payment",async()=>{
    const {bandCosts,events} = mockTables();
    expect((await saveBandCostAction(input)).ok).toBe(true);
    expect(events.eq).toHaveBeenCalledWith("venue_id",venueId);
    expect(bandCosts.insert).toHaveBeenCalledWith({
      venue_id:venueId,event_id:eventId,booked_cents:35050,updated_by:actorId,
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith(`/programming/${eventId}`);
  });
  it("rejects a show from another venue and a stale edit",async()=>{
    const denied = mockTables(null,false);
    expect((await saveBandCostAction(input)).ok).toBe(false);
    expect(denied.bandCosts.insert).not.toHaveBeenCalled();
    const stale = mockTables(invoice);
    expect((await saveBandCostAction(input)).ok).toBe(false);
    expect(stale.bandCosts.update).not.toHaveBeenCalled();
  });
  it("does not mark an amount paid without explicit confirmation; stamps the actor on verified updates",async()=>{
    const {bandCosts}=mockTables(invoice);
    const edit = {...input, paid:"350", expectedUpdatedAt:invoice.updated_at};
    expect((await saveBandCostAction(edit)).ok).toBe(false);
    expect(bandCosts.update).not.toHaveBeenCalled();
    // The second save needs the same starting row as the rejected attempt.
    const verified = mockTables(invoice).bandCosts;
    expect((await saveBandCostAction({...edit,confirmPaidChange:true})).ok).toBe(true);
    expect(verified.update).toHaveBeenCalledWith(expect.objectContaining({
      paid_cents:35000,paid_confirmed_by:actorId,paid_confirmed_at:expect.any(String),
    }));
    expect(verified.eq).toHaveBeenCalledWith("updated_at",invoice.updated_at);
  });
});
