import { describe, expect, it } from "vitest";
import { browseReplays, replayDetails, REPLAYS_HREF } from "../apps/customer/src/replays";
import type { Recording } from "../apps/customer/src/api";

const recording = (id: string, info: Partial<Recording> = {}): Recording => ({
  id, title: `Set ${id}`, playbackUrl: `https://stream.mux.com/${id}.m3u8`, thumbnailUrl: null,
  eventId: null, eventTitle: null, artistId: null, artistName: null,
  recordedAt: null, description: null, durationSeconds: null, ...info,
});

describe("customer replay archive", () => {
  it("uses one stable library destination", () => {
    expect(REPLAYS_HREF).toBe("/recordings");
  });
  it("sorts newest performances first and keeps undated recordings last", () => {
    const recs = [
      recording("c"), recording("a", { recordedAt: "2026-11-22T01:15:00Z" }),
      recording("b", { recordedAt: "2026-12-03T01:15:00Z" }),
    ];
    expect(browseReplays(recs, "").map(({ id }) => id)).toEqual(["b", "a", "c"]);
    expect(recs.map(({ id }) => id)).toEqual(["c", "a", "b"]);
  });
  it("finds titles, artists, and shows with case/diacritics insensitive search", () => {
    const recs = [
      recording("a", { artistName: "Béa Strings", eventTitle: "Holiday Special" }),
      recording("b", { title: "Headline Band" }),
    ];
    expect(browseReplays(recs, "holiday bea").map(({ id }) => id)).toEqual(["a"]);
    expect(browseReplays(recs, "HEADLINE").map(({ id }) => id)).toEqual(["b"]);
    expect(browseReplays(recs, "entirely absent")).toEqual([]);
  });
  it("never creates entries for duplicates or recordings without playback URLs", () => {
    expect(browseReplays([
      recording("a"), recording("a"), recording("b", { playbackUrl: "" }),
    ], "").map(({ id }) => id)).toEqual(["a"]);
  });
  it("uses Florence date and a clear duration without repeated labels", () => {
    expect(replayDetails(recording("a", {
      title: "Holiday set", artistName: "Acoustic Band", eventTitle: "Acoustic Band",
      durationSeconds: 4380, recordedAt: "2026-12-21T02:00:00Z",
    }))).toEqual({ source: "Acoustic Band", duration: "1 hr 13 min", date: "Dec 20, 2026" });
    expect(replayDetails(recording("b", {
      title: "Tylar Jones", artistName: "tylar jones", eventTitle: "Tylar Jones",
      durationSeconds: 45, recordedAt: "unknown",
    }))).toEqual({ source: "", duration: "Under 1 min", date: null });
  });
});
