import { describe, expect, it, vi, beforeEach } from "vitest";
import { answerAssistantBandCosts, assistantBandCostFacts, bandCostRange } from "@/lib/assistant/band-costs";
import { assistantContextPayload, parseAssistantPlan, prepareAssistantPlan, type AssistantCatalog } from "@/lib/assistant/plan";
import type { StaffContext } from "@/lib/auth/staff";

const mocks = vi.hoisted(() => ({ from: vi.fn(), range: vi.fn(), eq: vi.fn(), service: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createServiceRoleClient: mocks.service }));

const admin = {
  status: "ok", role: "admin", email: "admin@example.com", userId: "staff",
  menus: ["dashboard", "programming"], venue: { id: "test-venue", wall_ops_user_id: "wall" },
} as Extract<StaffContext, { status: "ok" }>;
const all = { artist: null, range: "all", from: null, to: null } as const;
const linked = {
  artist_name: "Linked Artist", title: "Linked Show", local_day: "2026-12-31",
  linked_event_id: "show", calendar_fee_cents: 15000, paid_cents: 19000,
};
const payments = [{ event_id: "show", paid_cents: 12000, events: { title: "Internal Show", starts_at: "2027-01-01T08:00:00Z" } }];

beforeEach(() => {
  vi.resetAllMocks();
  mocks.service.mockReturnValue({ from: mocks.from });
  mocks.from.mockImplementation((table: string) => {
    const query = {
      select: () => query, order: () => query, not: () => query,
      eq: (key: string, value: string) => { mocks.eq(table, key, value); return query; },
      range: (first: number, last: number) => mocks.range(table, first, last),
    };
    return query;
  });
  mocks.range.mockImplementation(async (table: string) => ({
    data: table === "calendar_show_history" ? [linked] : payments,
    error: null,
  }));
});

describe("Flo AI Artist Cost reads", () => {
  it("does not query for a manager, a wall-ops account, or an admin without Show Schedule access", async () => {
    for (const context of [undefined, { ...admin, role: "manager" as const },
      { ...admin, userId: "wall" }, { ...admin, menus: ["dashboard" as const] }]) {
      expect(await answerAssistantBandCosts(context, all)).toMatchObject({ ok: false });
    }
    expect(mocks.service).not.toHaveBeenCalled();
  });

  it("separates a calendar fee from the verified linked show payment and scopes both reads to the venue", async () => {
    const answer = await answerAssistantBandCosts(admin, all);
    expect(answer).toMatchObject({ ok: true, changed: false, href: "/programming/history?range=all" });
    expect(answer.reply).toContain("$120.00 confirmed paid");
    expect(answer.reply).toContain("$150.00 listed in the calendar");
    expect(answer.reply).not.toContain("$190.00");
    expect(answer.reply).not.toContain("Internal Show");
    expect(mocks.eq).toHaveBeenCalledWith("calendar_show_history", "venue_id", "test-venue");
    expect(mocks.eq).toHaveBeenCalledWith("event_band_costs", "venue_id", "test-venue");
    expect(mocks.eq).toHaveBeenCalledWith("event_band_costs", "events.venue_id", "test-venue");
  });

  it("uses Central show dates for YTD and does not resurrect a linked payment in a different range", () => {
    expect(bandCostRange({ ...all, range: "ytd" }, new Date("2027-01-01T03:00:00Z")))
      .toEqual({ from: "2026-01-01", to: "2026-12-31", label: "year to date" });
    const range = bandCostRange({ ...all, range: "custom", from: "2027-01-01", to: "2027-01-03" })!;
    expect(assistantBandCostFacts([linked], payments, range)).toEqual([]);
    const unlinked = [{ event_id: "other", paid_cents: 500, events: { title: "Other", starts_at: "2027-01-01T03:00:00Z" } }];
    expect(assistantBandCostFacts([], unlinked, range)).toEqual([]);
    expect(bandCostRange({ ...all, range: "custom", from: "2027-02-30", to: "2027-03-01" })).toBeNull();
  });

  it("never treats a calendar-only amount as paid", async () => {
    mocks.range.mockImplementation(async (table: string) => ({
      data: table === "calendar_show_history" ? [{ ...linked, linked_event_id: null, paid_cents: null }] : [], error: null,
    }));
    const answer = await answerAssistantBandCosts(admin, { ...all, artist: "Linked Artist" });
    expect(answer.reply).toContain("no verified payment; $150.00 listed in the calendar");
    expect(answer.reply).not.toContain("confirmed paid");
  });

  it("returns no partial total if a subsequent page cannot be read", async () => {
    mocks.range.mockImplementation(async (table: string, from: number) => {
      if (table !== "calendar_show_history") return { data: payments, error: null };
      if (from > 0) return { data: null, error: { message: "private backend detail" } };
      return { data: Array.from({ length: 500 }, () => linked), error: null };
    });
    const result = await answerAssistantBandCosts(admin, all);
    expect(mocks.range).toHaveBeenCalledWith("calendar_show_history", 500, 999);
    expect(result).toMatchObject({ ok: false, reply: "Could not read Artist Costs. No total was calculated." });
  });

  it("keeps private results out of model context on subsequent turns", async () => {
    const result = await answerAssistantBandCosts(admin, all);
    const catalog: AssistantCatalog = {
      canProgram: true, canChangeWall: true, canPlayYoutube: true, canViewArtistCosts: true,
      timeZone: "America/Chicago", nowLabel: "Friday", wall: { scene: null, playlist: null },
      artists: [], events: [], scenes: [], playlists: [], notes: [],
    };
    const payload = assistantContextPayload(catalog, [{ role: "assistant", text: result.reply },
      { role: "user", text: "What about last month?" }]);
    expect(JSON.stringify(payload)).not.toContain("$120.00");
    expect(payload.conversation[0].text).toBe("The private Artist Costs report was shown in FloBama OS.");
  });

  it("treats a band cost question as a read, not a change; invalid tool input is rejected", () => {
    const raw = { action: "lookup_band_costs", reply: "", artist: null, event: null, listing: null,
      wallName: null, youtubeUrl: null, bandCosts: { ...all, artist: "Linked Artist" } };
    const plan = parseAssistantPlan(raw)!;
    expect(prepareAssistantPlan(plan, "How much did we pay Linked Artist?").action).toBe("lookup_band_costs");
    expect(parseAssistantPlan({ ...raw, bandCosts: { ...raw.bandCosts, venueId: "another-venue" } })).toBeNull();
  });
});
