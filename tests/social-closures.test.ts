import { describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/public/v1/screens/week/social/route";
import { weekSocialMediaItems } from "@/lib/ghl/social";
import type { PublicEventJson } from "@/lib/public/listings";
import { issueSocialClosureToken, readSocialClosureToken } from "@/lib/screens/social-closure-token";
import {
  parseSocialClosureSpec,
  socialClosureConflict,
  socialClosureDates,
  socialClosureWeekStart,
  withSocialClosures,
  withSocialArtworkEntries,
  type SocialArtworkAddition,
} from "@/lib/screens/social-closures";
import { weekSocialExportPath, weekSocialFormat, weekSocialPages } from "@/lib/screens/social";
import { socialPosterRows } from "@/lib/screens/social-poster";
import type { WeekSlideDay } from "@/lib/screens/week";

vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("@/lib/supabase/anon", () => ({ createAnonSupabaseClient: () => ({ fixture: true }) }));
vi.mock("@/lib/public/queries", () => ({ listPublicWeekEvents: mocks.list }));

const CLOSED = { dateKey: "2026-12-25", label: "Christmas Day" };
const SPEC = { weekStart: "2026-12-20", closures: [CLOSED] };
const FORMAT = weekSocialFormat("ig-portrait");

function show(instant: string): PublicEventJson {
  return { startsAt: instant, endsAt: new Date(Date.parse(instant) + 90 * 60_000).toISOString() } as PublicEventJson;
}

describe("weekly graphic closure rows", () => {
  it("uses the venue’s Sunday week and sorts valid closures", () => {
    expect(socialClosureWeekStart(new Date("2026-12-20T05:59:59Z"))).toBe("2026-12-13");
    expect(socialClosureWeekStart(new Date("2026-12-20T06:00:00Z"))).toBe("2026-12-20");
    expect(socialClosureDates(SPEC.weekStart, []).map((day) => day.dateKey)).toEqual(
      ["20", "21", "22", "23", "24", "25", "26"].map((day) => `2026-12-${day}`),
    );
    expect(parseSocialClosureSpec({ ...SPEC, closures: [CLOSED, { dateKey: "2026-12-24", label: " " }] })).toEqual({
      ...SPEC, closures: [{ dateKey: "2026-12-24", label: "" }, CLOSED],
    });
    for (const input of [
      { ...SPEC, weekStart: "2026-12-21" },
      { ...SPEC, closures: [] },
      { ...SPEC, closures: [CLOSED, CLOSED] },
      { ...SPEC, closures: [{ ...CLOSED, dateKey: "2026-12-27" }] },
      { ...SPEC, closures: [{ ...CLOSED, label: "a".repeat(33) }] },
      { ...SPEC, closures: [{ ...CLOSED, label: "hidden\ncaption" }] },
    ]) expect(parseSocialClosureSpec(input)).toBeNull();
  });

  it("blocks a December 25 venue-time show but not a late show on the prior business date", () => {
    const priorNight = show("2026-12-25T05:59:00Z");
    const friday = show("2026-12-26T05:59:00Z");
    expect(socialClosureConflict(SPEC, [priorNight])).toBeNull();
    expect(socialClosureConflict(SPEC, [friday])?.dateKey).toBe(CLOSED.dateKey);
  });

  it("paginates closures with real shows and does not mutate the original schedule", () => {
    const day: WeekSlideDay = { dateKey: "2026-12-24", weekday: "Thursday", dateLabel: "Dec 24",
      events: Array.from({ length: 8 }, (_, index) => ({
        id: String(index), name: `Show ${index}`, time: "8:00 PM", artists: [],
        ticketed: false, coverCharge: null, featured: false,
      })),
    };
    const original = [day];
    const pages = weekSocialPages(withSocialClosures(original, [CLOSED]), FORMAT);
    expect(original).toEqual([day]);
    expect(pages).toHaveLength(2);
    expect(socialPosterRows(pages[1])[0]).toMatchObject({
      name: "CLOSED · CHRISTMAS DAY", lead: "FRIDAY DECEMBER 25", closure: true, time: "",
    });
  });

  it("passes the same signed closure selection to every HighLevel media page", () => {
    const token = issueSocialClosureToken(SPEC, "example-signing-key")!;
    expect(readSocialClosureToken(token, "example-signing-key")).toEqual(SPEC);
    expect(readSocialClosureToken(token, "other-key")).toBeNull();
    expect(readSocialClosureToken("x" + token, "example-signing-key")).toBeNull();
    expect(readSocialClosureToken(token + "x", "example-signing-key")).toBeNull();
    const urls = weekSocialMediaItems({ closureToken: token, pageCount: 2, templateId: "night", origin: "https://example.org" });
    for (const [index, item] of urls.entries()) {
      expect(item.url).toBe("https://example.org" + weekSocialExportPath({
        formatId: FORMAT.id, templateId: "night", page: index + 1, closureToken: token,
      }));
    }
  });

  it("keeps an added holiday, closure and timed event on the signed graphic and not on the original schedule", async () => {
    const additions: SocialArtworkAddition[] = [
      { kind: "holiday", dateKey: "2026-12-25", label: "Christmas Day" },
      { kind: "event", dateKey: "2026-12-26", label: "Maker Pop-up", time: "17:30" },
    ];
    const spec = { ...SPEC, additions };
    vi.stubEnv("SOCIAL_GRAPHIC_SIGNING_SECRET", "local-test-key");
    try {
      const token = issueSocialClosureToken(spec)!;
      expect(readSocialClosureToken(token)).toEqual(spec);
      const day: WeekSlideDay = { dateKey: "2026-12-26", weekday: "Saturday", dateLabel: "Dec 26",
        events: [{ id: "scheduled-band", name: "Band from Show Schedule", time: "7:00 PM", artists: [],
          ticketed: false, coverCharge: null, featured: false }],
      };
      const rows = socialPosterRows(withSocialArtworkEntries([day], spec));
      expect(rows.map(({ name, time }) => [name, time])).toEqual([
        ["CHRISTMAS DAY", ""], ["CLOSED · CHRISTMAS DAY", ""],
        ["BAND FROM SHOW SCHEDULE", "7:00 PM"], ["MAKER POP-UP", "5:30 PM"],
      ]);
      expect(day.events).toHaveLength(1);
      mocks.list.mockResolvedValue({ events: [], error: null });
      const base = "https://example.org" + weekSocialExportPath({ formatId: FORMAT.id, closureToken: token });
      const response = await GET(new Request(base));
      expect(response.headers.get("Content-Type")).toBe("image/png");
      const png = Buffer.from(await response.arrayBuffer());
      expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      expect(mocks.list.mock.lastCall?.[2].toISOString()).toBe("2026-12-20T06:00:00.000Z");
    } finally {
      vi.unstubAllEnvs();
    }
  }, 20_000);

  it("rejects unknown entry types, oversized or repeated text, out-of-week dates, invalid times and events on closures", () => {
    const extra: SocialArtworkAddition = { kind: "event", dateKey: "2026-12-26", label: "Maker Pop-up", time: "17:30" };
    expect(parseSocialClosureSpec({ ...SPEC, closures: [], additions: [extra] })).toMatchObject({ additions: [extra] });
    for (const additions of [
      [{ ...extra, dateKey: CLOSED.dateKey }],
      [{ ...extra, kind: "unknown" }],
      [{ ...extra, dateKey: "2026-12-28" }],
      [{ ...extra, kind: "holiday" }],
      [{ ...extra, time: "25:00" }],
      [{ ...extra, label: "A".repeat(57) }],
      [{ ...extra, label: "本".repeat(40) }],
      [{ ...extra, label: "hidden\u202emark" }],
      [extra, { ...extra, label: " maker pop-up " }],
      Array.from({ length: 7 }, (_, index) => ({ ...extra, label: `Show ${index}` })),
    ]) expect(parseSocialClosureSpec({ ...SPEC, additions })).toBeNull();
  });

  it("renders the signed graphic as a real PNG for the anchored week", async () => {
    vi.stubEnv("SOCIAL_GRAPHIC_SIGNING_SECRET", "local-test-key");
    try {
      mocks.list.mockResolvedValue({ events: [], error: null });
      const token = issueSocialClosureToken(SPEC)!;
      const url = "https://example.org" + weekSocialExportPath({ formatId: FORMAT.id, closureToken: token });
      const response = await GET(new Request(url));
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toBe("image/png");
      const png = Buffer.from(await response.arrayBuffer());
      expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      expect(png.readUInt32BE(16)).toBe(1080);
      expect(png.readUInt32BE(20)).toBe(1350);
      expect(mocks.list.mock.lastCall?.[2].toISOString()).toBe("2026-12-20T06:00:00.000Z");
      mocks.list.mockResolvedValue({ events: [show("2026-12-25T22:30:00Z")], error: null });
      expect((await GET(new Request(url))).status).toBe(409);
      expect((await GET(new Request(url + "invalid"))).status).toBe(400);
    } finally {
      vi.unstubAllEnvs();
    }
  }, 20_000);
});
