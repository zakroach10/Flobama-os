import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWeekSocialPostAction, prepareWeekSocialClosuresAction } from "@/actions/social";
import { FLO_BAMA_VENUE_ID } from "@/lib/constants";
import { readSocialClosureToken } from "@/lib/screens/social-closure-token";

const mocks = vi.hoisted(() => ({ context: vi.fn(), list: vi.fn(), post: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/staff", () => ({ getStaffContext: mocks.context }));
vi.mock("@/lib/supabase/anon", () => ({ createAnonSupabaseClient: () => ({ fixture: true }) }));
vi.mock("@/lib/public/queries", () => ({ listPublicWeekEvents: mocks.list }));
vi.mock("@/lib/ghl/social", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/ghl/social")>(), createSocialPost: mocks.post,
}));

const input = {
  weekStart: "2026-12-20",
  closures: [{ dateKey: "2026-12-25", label: "Christmas Day" }],
  formatId: "ig-portrait",
};
const editor = { status: "ok", role: "manager", venue: { id: FLO_BAMA_VENUE_ID }, menus: ["social"] };
const draft = { accountIds: [], summary: "Happy holidays", status: "draft" as const, templateId: "night" };

describe("authorized closure graphic preparation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-24T20:00:00Z"));
    vi.stubEnv("SOCIAL_GRAPHIC_SIGNING_SECRET", "fixture-closure-signing-key");
    mocks.context.mockResolvedValue(editor);
    mocks.list.mockResolvedValue({ events: [], error: null });
    mocks.post.mockResolvedValue({ id: "mock-draft" });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("refuses viewers, staff without the Social menu, and other venues before the listing is queried", async () => {
    for (const context of [
      { ...editor, role: "viewer" }, { ...editor, menus: ["programming"] }, { ...editor, venue: { id: "other" } },
    ]) {
      mocks.context.mockResolvedValue(context);
      expect((await prepareWeekSocialClosuresAction(input)).ok).toBe(false);
    }
    expect(mocks.list).not.toHaveBeenCalled();
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("does not send a Story download as a regular HighLevel post", async () => {
    expect(await createWeekSocialPostAction({ ...draft, formatId: "story" })).toMatchObject({ ok: false });
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("binds edited lineup text to the current published show and the verified week", async () => {
    const edit = { id: "band-1", name: "The Acoustic Set", info: "Music at seven" };
    mocks.list.mockResolvedValue({ events: [{
      id: "band-1", name: "House Band", startsAt: "2026-12-23T01:00:00Z", time: "7 PM", artists: [],
    }], error: null });
    expect(await createWeekSocialPostAction({ ...draft, lineupEdits: [edit], lineupWeek: input.weekStart })).toMatchObject({ ok: true });
    const media = mocks.post.mock.lastCall![0].media;
    expect(media).toHaveLength(1);
    const path = new URL(media[0].url);
    expect(path.searchParams.get("lineupWeek")).toBe(input.weekStart);
    expect(JSON.parse(path.searchParams.get("lineup")!)).toEqual([edit]);
    expect(await createWeekSocialPostAction({ ...draft, lineupEdits: [{ ...edit, id: "no-longer-published" }], lineupWeek: input.weekStart }))
      .toMatchObject({ ok: false });
    expect(await createWeekSocialPostAction({ ...draft, lineupEdits: [edit], lineupWeek: "2026-12-13" })).toMatchObject({ ok: false });
    expect(mocks.post).toHaveBeenCalledTimes(1);
  });
  it("preserves extra artwork entries when scheduling, without using HighLevel during preparation", async () => {
    const additions = [{ kind: "event", dateKey: "2026-12-26", label: "Holiday Karaoke", time: "20:00" }];
    const prepared = await prepareWeekSocialClosuresAction({ ...input, closures: [], additions });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) throw new Error(prepared.message);
    expect(prepared.spec.additions).toEqual(additions);
    expect(mocks.post).not.toHaveBeenCalled();
    expect(await createWeekSocialPostAction({ ...draft, status: "scheduled", accountIds: ["account-1"],
      scheduleDate: "2026-12-25T17:00:00Z", closureToken: prepared.token })).toMatchObject({ ok: true });
    const media = mocks.post.mock.lastCall![0].media;
    expect(readSocialClosureToken(new URL(media[0].url).searchParams.get("closures"))?.additions).toEqual(additions);
  });

  it("only prepares the graphic; HighLevel is contacted only by explicit draft/send and the token is checked again", async () => {
    const prepared = await prepareWeekSocialClosuresAction(input);
    expect(prepared.ok).toBe(true);
    expect(mocks.post).not.toHaveBeenCalled();
    if (!prepared.ok) throw new Error(prepared.message);
    expect(prepared.pageCountByFormat).toMatchObject({ "ig-portrait": 1, "ig-square": 1, story: 1 });
    expect(readSocialClosureToken(prepared.token)?.closures).toEqual(input.closures);
    expect((await createWeekSocialPostAction({ ...draft, closureToken: prepared.token + "invalid" })).ok).toBe(false);
    expect(mocks.post).not.toHaveBeenCalled();
    expect((await createWeekSocialPostAction({ ...draft, formatId: "ig-square", headlineId: "lineup", closureToken: prepared.token })).ok).toBe(true);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    const payload = mocks.post.mock.lastCall![0];
    expect(payload.status).toBe("draft");
    const url = new URL(payload.media[0].url);
    expect(url.searchParams.get("closures")).toBe(prepared.token);
    expect(url.searchParams.get("size")).toBe("ig-square");
    expect(url.searchParams.get("template")).toBe("night");
    expect(url.searchParams.get("headline")).toBe("lineup");
  });
});
