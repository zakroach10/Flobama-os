import { describe, expect, it, vi } from "vitest";
import { ledScheduleBounds, ledScheduleLayout, splitLedScheduleTitle } from "@/lib/screens/led-event-schedule";
import { canCreateLedEventSchedule, ledScheduleSceneId, loadLedEventSchedule } from "@/lib/screens/led-event-schedule-data";
import { renderLedEventScheduleImage } from "@/lib/screens/led-event-schedule-image";
import type { StaffContext } from "@/lib/auth/staff";

vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ anon: vi.fn() }));
vi.mock("@/lib/supabase/anon", () => ({ createAnonSupabaseClient: mocks.anon }));

const instant = new Date("2026-12-21T06:50:00Z");
const zone = "America/Chicago";
const event = (id: string, startsAt = "2026-12-24T00:30:00Z") => ({ id, name: `Show ${id}`, startsAt });
const staff = {
  status: "ok", userId: "admin", email: "manager@example.com", role: "admin", menus: ["dashboard", "screens"],
  venue: { id: "venue", name: "Test", timezone: zone }, profile: null,
} as Extract<StaffContext, { status: "ok" }>;

describe("LED Event Schedule", () => {
  it("uses the venue week and prints local date and time, with exclusive boundaries", () => {
    expect(ledScheduleBounds("this", instant, zone).start.toISO()).toBe("2026-12-20T00:00:00.000-06:00");
    const rows = [
      event("b"), event("c", "2026-12-27T06:00:00Z"), event("d", "2026-12-20T05:59:59Z"),
      event("a", "2026-12-20T06:00:00Z"),
    ];
    const layout = ledScheduleLayout("this", instant, zone, rows);
    expect(layout.rangeLabel).toBe("Dec 20–26, 2026");
    expect(layout.pages[0].map((row) => row.id)).toEqual(["a", "b"]);
    expect(layout.pages[0][1].when).toBe("Wed, Dec 23 · 6:30 PM");
    expect(ledScheduleLayout("next", instant, zone, rows).pages[0][0].id).toBe("c");
  });

  it("spreads busy weeks across readings without dropping events", () => {
    const rows = Array.from({ length: 19 }, (_, index) => event(String(index).padStart(2, "0")));
    expect(ledScheduleLayout("this", instant, zone, rows).pages.map((page) => page.length)).toEqual([8, 8, 3]);
    expect(ledScheduleLayout("this", instant, zone, []).pages).toEqual([]);
  });

  it("bounds long titles and retains whitespace breaks", () => {
    expect(splitLedScheduleTitle("Victoria")).toEqual(["Victoria"]);
    expect(splitLedScheduleTitle("One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve")[0]).not.toMatch(/\s$/u);
    expect(splitLedScheduleTitle("W".repeat(100))[1]).toMatch(/…$/u);
    expect(splitLedScheduleTitle("🦊".repeat(70))[0]).not.toMatch(/[\ud800-\udbff]$/u);
  });

  it("authorizes only Screens admins, not staff without that menu", () => {
    expect(canCreateLedEventSchedule(staff)).toBe(true);
    expect(canCreateLedEventSchedule({ ...staff, role: "manager" })).toBe(false);
    expect(canCreateLedEventSchedule({ ...staff, menus: ["programming"] })).toBe(false);
    expect(canCreateLedEventSchedule({ ...staff, menus: ["screens"] })).toBe(false);
    expect(canCreateLedEventSchedule({ status: "unauthenticated" })).toBe(false);
  });

  it("reads only narrow public fields scoped to venue and week and changes fingerprint when shows change", async () => {
    const query = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), gte: vi.fn().mockReturnThis(),
      lt: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), limit: vi.fn(),
    };
    query.limit.mockResolvedValue({ data: [{ id: "a", title: "Victoria", starts_at: "2026-12-24T00:30:00Z" }], error: null });
    const from = vi.fn().mockReturnValue(query);
    mocks.anon.mockReturnValue({ from });
    const first = await loadLedEventSchedule(staff, "this", instant);
    expect(from).toHaveBeenCalledWith("event_listings");
    expect(query.select).toHaveBeenCalledWith("id, title, starts_at");
    expect(query.eq).toHaveBeenCalledWith("venue_id", "venue");
    expect(query.gte).toHaveBeenCalledWith("starts_at", "2026-12-20T06:00:00.000Z");
    expect(query.lt).toHaveBeenCalledWith("starts_at", "2026-12-27T06:00:00.000Z");
    expect((await loadLedEventSchedule(staff, "this", instant)).revision).toBe(first.revision);
    query.limit.mockResolvedValue({ data: [{ id: "a", title: "Different show", starts_at: "2026-12-24T00:30:00Z" }], error: null });
    expect((await loadLedEventSchedule(staff, "this", instant)).revision).not.toBe(first.revision);
    expect(ledScheduleSceneId(first.revision, 1)).toBe(ledScheduleSceneId(first.revision, 1));
    expect(ledScheduleSceneId(first.revision, 1)).not.toBe(ledScheduleSceneId(first.revision, 2));
    expect(ledScheduleSceneId(first.revision, 1)).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-8[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  });

  it("renders a real 1920×1080 PNG, even for dense multi-page lineups", async () => {
    const rows = Array.from({ length: 9 }, (_, index) => ({
      ...event(String(index)), name: "The Flobama Nightly Showcase Presents A Wonderfully Long Artist Name That Has Many Words",
    }));
    const image = await renderLedEventScheduleImage(ledScheduleLayout("this", instant, zone, rows), 0);
    const bytes = Buffer.from(await image.arrayBuffer());
    expect(bytes.length).toBeGreaterThan(20_000);
    expect(bytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(bytes.readUInt32BE(16)).toBe(1920);
    expect(bytes.readUInt32BE(20)).toBe(1080);
    expect(image.headers.get("Cache-Control")).toBe("private, no-store");
  }, 30_000);
});
