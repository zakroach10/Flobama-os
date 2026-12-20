import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { StaffContext } from "@/lib/auth/staff";
import type { Database } from "@/lib/database.types";
import { getFloNavigationReply, handleFloAttachGraphic, parseFloAttachGraphic, runFloAttachGraphic } from "@/lib/assistant/staff-tools";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

type Staff = Extract<StaffContext, { status: "ok" }>;
const venue = "venue-one";
const staff = (values: Partial<Staff> = {}): Staff => ({
  status: "ok", role: "admin", menus: ["artists", "screens", "programming", "settings", "cameras"],
  profile: null, venue: { id: venue, wall_ops_user_id: null } as Staff["venue"],
  userId: "test-user", email: "local-test@example.invalid", ...values,
});

const artist = { id: "artist-one", name: "Victoria", archived_at: null, venue_id: venue };
const graphic = {
  id: "scene-one", title: "Saturday Loop", artist_id: null, venue_id: venue, enabled: true,
  kind: "media" as const, media_kind: "video" as const,
  storage_path: `${venue}/led/saturday.mp4`,
  public_url: `https://file.example.invalid/storage/v1/object/public/screen-ads/${venue}/led/saturday.mp4`,
};
const command = 'Attach graphic "Saturday Loop" to artist "Victoria".';

const store = () => ({
  findArtists: vi.fn<Parameters<typeof handleFloAttachGraphic>[2]["findArtists"]>()
    .mockResolvedValue({ rows: [artist] }),
  findGraphics: vi.fn<Parameters<typeof handleFloAttachGraphic>[2]["findGraphics"]>()
    .mockResolvedValue({ rows: [graphic] }),
  link: vi.fn().mockResolvedValue(true),
  isManagedLedFile: vi.fn().mockReturnValue(true),
});

describe("Flo staff navigation", () => {
  it.each([
    ["Where can I find the media library?", "/screens/media"],
    ["How do I add a new event?", "/programming?addEvent=1"],
    ["Where do I save a PTZ preset?", "/settings?section=cameras"],
    ["Where can I see band costs?", "/programming/history"],
    ["Take me to Room Cam.", "/cameras"],
    ["How do I attach a graphic to an artist?", "/artists"],
  ])("routes %s to an allowlisted path", (message, href) => {
    expect(getFloNavigationReply(message, staff())).toMatchObject({ ok: true, href });
  });

  it("honors menu and finer route security, and doesn't answer a different kind of request", () => {
    expect(getFloNavigationReply("Open Room Cam", staff({ menus: ["artists"] }))).toEqual({
      ok: false, reply: "That page isn’t available to your account.",
    });
    expect(getFloNavigationReply("Take me to band costs.", staff({ role: "manager" }))).toMatchObject({ ok: false });
    expect(getFloNavigationReply("Where is Media Library?", staff({ role: "manager" }))).toMatchObject({ ok: false });
    expect(getFloNavigationReply("Where is SpotOn?", staff())).toBeNull();
    expect(getFloNavigationReply("How much did we pay Victoria?", staff())).toBeNull();
    expect(getFloNavigationReply("Open //foreign.example.invalid/players", staff())).toBeNull();
    expect(getFloNavigationReply("Open LED Wall and then start an ad", staff())).toBeNull();
  });
});

describe("Flo LED graphic attachment", () => {
  it("parses quoted names including 'to' and avoids treating questions as commands", () => {
    expect(parseFloAttachGraphic('Please attach “Back to Earth” to artist “A to B”.')).toEqual({
      graphic: "Back to Earth", artist: "A to B",
    });
    expect(parseFloAttachGraphic("How do I attach a graphic to an artist?")).toBeNull();
    expect(parseFloAttachGraphic("Attach graphic https://example.invalid/loop to artist Victoria")).toBe("clarify");
    expect(parseFloAttachGraphic("Attach graphic Saturday Loop to artist Victoria?")).toBe("clarify");
  });

  it("does not query or mutate when it sees a question or a disallowed account", async () => {
    const deps = store();
    expect(await handleFloAttachGraphic("How do I attach the graphic to Victoria?", staff(), deps)).toBeNull();
    expect(await handleFloAttachGraphic(command, staff({ role: "manager" }), deps)).toMatchObject({ ok: false });
    expect(await handleFloAttachGraphic(command, staff({ menus: ["screens"] }), deps)).toMatchObject({ ok: false });
    expect(await handleFloAttachGraphic(command, staff({ userId: "wall",
      venue: { ...staff().venue, wall_ops_user_id: "wall" } }), deps)).toMatchObject({ ok: false });
    expect(deps.findArtists).not.toHaveBeenCalled();
    expect(deps.findGraphics).not.toHaveBeenCalled();
    expect(deps.link).not.toHaveBeenCalled();
  });

  it("links one exact, active same-venue match", async () => {
    const deps = store();
    expect(await handleFloAttachGraphic(command, staff(), deps)).toMatchObject({
      ok: true, changed: true, href: "/artists/artist-one",
    });
    expect(deps.findArtists).toHaveBeenCalledWith(venue, "Victoria");
    expect(deps.findGraphics).toHaveBeenCalledWith(venue, "Saturday Loop");
    expect(deps.link).toHaveBeenCalledOnce();
    expect(deps.link).toHaveBeenCalledWith(venue, artist, graphic);
  });

  it("rejects duplicate exact matches instead of picking one", async () => {
    const deps = store();
    deps.findGraphics.mockResolvedValueOnce({ rows: [graphic, { ...graphic, id: "dupe", title: "SATURDAY LOOP" }] });
    expect(await handleFloAttachGraphic(command, staff(), deps)).toMatchObject({ ok: false, reply: /More than one enabled/ });
    deps.findArtists.mockResolvedValueOnce({ rows: [artist, { ...artist, id: "other", name: "VICTORIA" }] });
    expect(await handleFloAttachGraphic(command, staff(), deps)).toMatchObject({ ok: false, reply: /More than one active/ });
    expect(deps.link).not.toHaveBeenCalled();
  });

  it("rejects cross-venue and archived or disabled matches even after querying", async () => {
    const deps = store();
    deps.findArtists.mockResolvedValueOnce({ rows: [{ ...artist, venue_id: "other" }, { ...artist, archived_at: "yes" }] });
    expect(await handleFloAttachGraphic(command, staff(), deps)).toMatchObject({ ok: false, reply: /find an active artist/ });
    deps.findGraphics.mockResolvedValueOnce({ rows: [{ ...graphic, venue_id: "other" }, { ...graphic, enabled: false }] });
    expect(await handleFloAttachGraphic(command, staff(), deps)).toMatchObject({ ok: false, reply: /find an enabled LED graphic/ });
    expect(deps.link).not.toHaveBeenCalled();
  });

  it("won't take someone else's graphic, or re-link the same artist", async () => {
    const deps = store();
    deps.findGraphics.mockResolvedValueOnce({ rows: [{ ...graphic, artist_id: "another-artist" }] });
    expect(await handleFloAttachGraphic(command, staff(), deps)).toMatchObject({ ok: false, reply: /another artist/ });
    deps.findGraphics.mockResolvedValueOnce({ rows: [{ ...graphic, artist_id: artist.id }] });
    expect(await handleFloAttachGraphic(command, staff(), deps)).toMatchObject({ ok: true, reply: /already attached/ });
    expect(deps.link).not.toHaveBeenCalled();
  });

  it("won't link unmanaged URLs or report a lost comparison as success", async () => {
    const deps = store();
    deps.isManagedLedFile.mockReturnValueOnce(false);
    expect(await handleFloAttachGraphic(command, staff(), deps)).toMatchObject({ ok: false });
    expect(deps.link).not.toHaveBeenCalled();
    deps.link.mockResolvedValueOnce(false);
    expect(await handleFloAttachGraphic(command, staff(), deps)).toMatchObject({ ok: false, reply: /couldn’t attach/ });
  });

  it("updates only artist_id on an unchanged, unassigned row, without touching playback", async () => {
    const calls: unknown[][] = [];
    const db = {
      from(table: string) {
        calls.push(["from", table]);
        const query = {
          select(...args: unknown[]) { calls.push(["select", ...args]); return query; },
          eq(...args: unknown[]) { calls.push(["eq", ...args]); return query; },
          is(...args: unknown[]) { calls.push(["is", ...args]); return query; },
          in(...args: unknown[]) { calls.push(["in", ...args]); return query; },
          ilike(...args: unknown[]) { calls.push(["ilike", ...args]); return query; },
          limit: async () => ({ data: table === "artists" ? [artist] : [graphic], error: null }),
          update(...args: unknown[]) { calls.push(["update", ...args]); return query; },
          maybeSingle: async () => ({ data: { id: graphic.id }, error: null }),
        };
        return query;
      },
      storage: { from(bucket: string) {
        calls.push(["storage", bucket]);
        return { getPublicUrl: () => ({ data: { publicUrl: graphic.public_url } }) };
      } },
    } as unknown as SupabaseClient<Database>;
    expect(await runFloAttachGraphic(command, staff(), db)).toMatchObject({ ok: true, changed: true });
    expect(calls.filter(([kind]) => kind === "from")).toEqual([
      ["from", "artists"], ["from", "led_wall_scenes"], ["from", "led_wall_scenes"],
    ]);
    const offset = calls.findIndex(([kind]) => kind === "update");
    expect(calls.slice(offset)).toContainEqual(["update", { artist_id: artist.id }]);
    expect(calls.slice(offset)).toContainEqual(["eq", "venue_id", venue]);
    expect(calls.slice(offset)).toContainEqual(["is", "artist_id", null]);
    expect(calls.slice(offset)).toContainEqual(["eq", "storage_path", graphic.storage_path]);
  });
});
