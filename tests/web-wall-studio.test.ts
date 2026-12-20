import { describe, expect, it } from "vitest";
import { wallMonitorPlayback, webWallCue } from "@/lib/screens/web-wall-studio";

const venue = "venue-id";
const storage_path = `${venue}/led/cue.mp4`;
const canonical = (path: string) => `https://example.invalid/storage/v1/object/public/screen-ads/${path}`;
const scene = {
  id: "scene-id", title: "Venue graphic", artist_id: null, kind: "media", media_kind: "video",
  storage_path, public_url: canonical(storage_path), obs_scene_name: null,
};

describe("Web Wall Studio data boundaries", () => {
  it("uses the native bins without making OBS or external YouTube a fake preview", () => {
    expect(webWallCue(scene, venue, canonical)).toMatchObject({ bin: "uploads", visual: { kind: "video", url: scene.public_url, posterUrl:canonical(`${venue}/led/cue.poster.jpg`) } });
    expect(webWallCue({ ...scene, artist_id: "artist" }, venue, canonical).bin).toBe("artists");
    expect(webWallCue({ ...scene, kind: "obs", obs_scene_name: "Stage" }, venue, canonical)).toMatchObject({ bin: "obs", note: "Stage", visual: null });
    expect(webWallCue({ ...scene, kind: "trivia" }, venue, canonical)).toMatchObject({ bin: "tools", visual: null });
    expect(webWallCue({ ...scene, media_kind: "youtube" }, venue, canonical).visual).toBeNull();
    expect(webWallCue({ ...scene, public_url: "https://attacker.invalid/tracking" }, venue, canonical).visual).toBeNull();
    expect(webWallCue(scene, "other-venue", canonical).visual).toBeNull();
    const suspicious = `${venue}/led/../secret.mp4`;
    expect(webWallCue({ ...scene, storage_path: suspicious, public_url: canonical(suspicious) }, venue, canonical).visual).toBeNull();
  });

  it("reads only the published id and mode, and preserves the hosted-disabled state", () => {
    expect(wallMonitorPlayback({ mode: "playlist", active: { id: "scene-id", url: "https://attacker.invalid/" } }))
      .toEqual({ state: "configured", mode: "playlist", id: "scene-id" });
    expect(wallMonitorPlayback({ disabled: true, mode: "scene", active: { id: "scene-id" } })).toEqual({ state: "disabled" });
    expect(wallMonitorPlayback({ mode: "scene" })).toEqual({ state: "configured", mode: "scene", id: null });
    expect(wallMonitorPlayback({ mode: "idle" })).toEqual({ state: "idle" });
    expect(wallMonitorPlayback({ mode: "scene", error: "broken" })).toBeNull();
    expect(wallMonitorPlayback({})).toBeNull();
  });
});
