import { beforeEach, describe, expect, it, vi } from "vitest";
import { addLedEventScheduleAction, prepareLedEventScheduleAction } from "@/actions/led-event-schedule";
import { GET } from "@/app/api/staff/led-event-schedule/route";

const mocks = vi.hoisted(() => ({
  getStaff: vi.fn(), load: vi.fn(), render: vi.fn(), adminDb: vi.fn(),
  revalidate: vi.fn(), hash: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("@/lib/auth/staff", () => ({ getStaffContext: mocks.getStaff }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabaseClient: mocks.adminDb }));
vi.mock("@/lib/display-devices/hashes", () => ({ upsertMediaContentHash: mocks.hash }));
vi.mock("@/lib/screens/led-event-schedule-image", () => ({ renderLedEventScheduleImage: mocks.render }));
vi.mock("@/lib/screens/led-event-schedule-data", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/screens/led-event-schedule-data")>();
  return { ...actual, loadLedEventSchedule: mocks.load };
});

const adminStaff = {
  status: "ok", userId: "staff", email: "admin@example.test", role: "admin",
  menus: ["screens", "dashboard"], venue: { id: "venue", timezone: "America/Chicago" },
};
const revision = "a".repeat(64);
const layout = { rangeLabel: "Dec 20–26, 2026", pages: [[{ id: "a" }], [{ id: "b" }]], eventCount: 2, revision };

function dbMock() {
  const scenes = new Map<string, { id: string; kind: string; media_kind: string; storage_path: string; enabled: boolean }>();
  const uploaded = new Set<string>();
  const storage = {
    upload: vi.fn(async (path: string) => {
      if (uploaded.has(path)) return { error: { statusCode: "409" } };
      uploaded.add(path);
      return { error: null };
    }),
    exists: vi.fn(async (path: string) => ({ data: uploaded.has(path), error: null })),
    getPublicUrl: vi.fn((path: string) => ({ data: { publicUrl: `https://assets.example.test/${path}` } })),
  };
  const found = vi.fn(() => ({ data: { sort_order: 7 }, error: null }));
  const select = {
    eq: vi.fn().mockReturnThis(), in: vi.fn(() => ({ data: [...scenes.values()], error: null })),
    order: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(), maybeSingle: found,
  };
  const upsert = vi.fn((row: { id: string; kind: string; media_kind: string; storage_path: string; enabled: boolean }) => {
    scenes.set(row.id, row);
    return { select: () => ({ maybeSingle: () => ({ data: { id: row.id }, error: null }) }) };
  });
  const from = vi.fn(() => ({ select: vi.fn(() => select), upsert }));
  mocks.adminDb.mockResolvedValue({ from, storage: { from: () => storage } });
  return { scenes, uploaded, storage, select, upsert, from };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getStaff.mockResolvedValue(adminStaff);
  mocks.load.mockResolvedValue(layout);
  mocks.render.mockImplementation(async () => new Response("png"));
});

describe("LED Event Schedule actions", () => {
  it("guards preparation, storage and previews with the same admin + Screens access", async () => {
    mocks.getStaff.mockResolvedValue({ ...adminStaff, role: "manager" });
    expect(await prepareLedEventScheduleAction("this")).toMatchObject({ ok: false });
    expect(await addLedEventScheduleAction("this", revision)).toMatchObject({ ok: false });
    expect((await GET(new Request(`http://local/?week=this&revision=${revision}&page=1`))).status).toBe(403);
    expect(mocks.load).not.toHaveBeenCalled();
    expect(mocks.adminDb).not.toHaveBeenCalled();
  });

  it("rejects a stale revision before rendering or writing", async () => {
    const db = dbMock();
    expect(await addLedEventScheduleAction("this", "b".repeat(64))).toMatchObject({ ok: false, refreshPreview: true });
    expect((await GET(new Request(`http://local/?week=this&revision=${"b".repeat(64)}&page=1`))).status).toBe(409);
    expect(mocks.render).not.toHaveBeenCalled();
    expect(db.from).not.toHaveBeenCalled();
  });

  it("returns exact preview page metadata; invalid pages cannot be rendered", async () => {
    expect(await prepareLedEventScheduleAction("this")).toMatchObject({ ok: true, pageCount: 2, revision });
    expect((await GET(new Request(`http://local/?week=this&revision=${revision}&page=2`))).status).toBe(200);
    expect(mocks.render).toHaveBeenCalledWith(layout, 1);
    expect((await GET(new Request(`http://local/?week=this&revision=${revision}&page=3`))).status).toBe(404);
  });

  it("saves only venue-owned PNG scenes and content metadata, never playback state", async () => {
    const db = dbMock();
    expect(await addLedEventScheduleAction("this", revision)).toMatchObject({ ok: true });
    expect(db.upsert).toHaveBeenCalledTimes(2);
    expect(db.upsert).toHaveBeenNthCalledWith(1, expect.objectContaining({
      venue_id: "venue", title: expect.stringContaining("Event Schedule · Dec 20–26, 2026 · 1/2"),
      storage_path: expect.stringMatching(/^venue\/led\/[\w-]+\.png$/),
      media_kind: "image", kind: "media", enabled: true, sort_order: 8,
    }), { onConflict: "id", ignoreDuplicates: true });
    expect(db.from.mock.calls.every((args) => (args as unknown[])[0] === "led_wall_scenes")).toBe(true);
    expect(mocks.hash).toHaveBeenCalledTimes(2);
    expect(db.storage.upload).toHaveBeenCalledTimes(2);
    expect(await addLedEventScheduleAction("this", revision)).toMatchObject({ ok: true, message: expect.stringContaining("Already saved") });
    expect(db.storage.upload).toHaveBeenCalledTimes(2);
  });

  it("reports partial saves and retries only missing slides", async () => {
    const db = dbMock();
    db.storage.upload.mockImplementationOnce(async (path) => {
      db.uploaded.add(path);
      return { error: null };
    });
    db.storage.upload.mockResolvedValueOnce({ error: { statusCode: "500" } });
    expect(await addLedEventScheduleAction("this", revision)).toEqual({ ok: false, message: "1 of 2 slides saved. Try again to finish without making duplicates." });
    expect(db.scenes.size).toBe(1);
    expect(await addLedEventScheduleAction("this", revision)).toMatchObject({ ok: true });
    expect(db.scenes.size).toBe(2);
    expect(db.storage.upload).toHaveBeenCalledTimes(3);
  });
});
