import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { formatSocialStartLabel } from "@/lib/events/facebook-copy";
import {
  decodeFrameJpeg,
  facebookCoverSafeArea,
  isSupabaseStorageUrl,
  pickSocialVisualizer,
  sniffImageMime,
  SOCIAL_IMAGE_SIZES,
  socialImageFileName,
  socialImageLayout,
  wrapSocialLines,
} from "@/lib/events/social-image";

const SUPABASE = "https://abcd.supabase.co";

describe("social image start time", () => {
  it("formats an absolute start in America/Chicago even when another zone is passed", () => {
    expect(
      formatSocialStartLabel({
        startsAt: "2026-12-19T02:00:00.000Z",
        timeZone: "America/New_York",
      }),
    ).toBe("Fri, Dec 18 · 8:00 PM");
  });

  it("converts a venue-local clock into America/Chicago", () => {
    expect(
      formatSocialStartLabel({
        startDate: "2026-12-18",
        startTime: "20:00",
        timeZone: "America/New_York",
      }),
    ).toBe("Fri, Dec 18 · 7:00 PM");
  });

  it("formats venue-local date and time after converting to Chicago", () => {
    expect(
      formatSocialStartLabel({
        startDate: "2026-12-18",
        startTime: "20:00",
        timeZone: "America/Chicago",
      }),
    ).toBe("Fri, Dec 18 · 8:00 PM");
  });

  it("keeps a date-only value and does not invent a time", () => {
    expect(formatSocialStartLabel({ startDate: "2026-12-18", timeZone: "America/Chicago" })).toBe("Fri, Dec 18");
  });

  it("keeps a time-only value and does not invent a date", () => {
    expect(formatSocialStartLabel({ startTime: "20:00" })).toBe("8:00 PM");
  });

  it("omits the line when the schedule is missing", () => {
    expect(formatSocialStartLabel({})).toBeNull();
    expect(formatSocialStartLabel({ startDate: "not-a-date", startTime: "99:99" })).toBeNull();
  });
});

describe("social image layout helpers", () => {
  it("uses the two common social sizes", () => {
    expect(socialImageLayout("square")).toMatchObject({ width: 1080, height: 1080 });
    expect(socialImageLayout("story")).toMatchObject({ width: 1080, height: 1920 });
    expect(socialImageLayout("square").heroHeight).toBeGreaterThan(500);
    expect(socialImageLayout("story").heroHeight).toBeGreaterThan(1000);
  });

  it("wraps titles without dropping the first words", () => {
    expect(wrapSocialLines("River Night Downtown", 12, 2)).toEqual(["River Night", "Downtown"]);
  });

  it("names the download from the title", () => {
    expect(socialImageFileName("River Night!", "square")).toBe("flobama-river-night-square.png");
    expect(socialImageFileName("   ", "story")).toBe("flobama-event-story.png");
  });

  it("uses Facebook's 1920×1005 event cover and keeps the still in a centered safe area", () => {
    expect(SOCIAL_IMAGE_SIZES.cover).toMatchObject({ width: 1920, height: 1005 });
    expect(1920 / 1005).toBeCloseTo(1.91, 2);
    const safe = facebookCoverSafeArea();
    expect(safe.width).toBeLessThan(1920);
    expect(safe.height).toBeLessThan(1005);
    expect(safe.x).toBe(1920 - (safe.x + safe.width));
    expect(safe.insetBottom).toBeGreaterThanOrEqual(safe.insetTop);
    expect(safe.y + safe.height + safe.insetBottom).toBe(1005);
    const layout = socialImageLayout("cover");
    expect(layout.heroHeight + layout.footer + layout.bar).toBe(safe.height);
    expect(layout.heroHeight).toBeGreaterThan(300);
    expect(socialImageFileName("River Night", "cover")).toBe("flobama-river-night-cover.png");
  });

  it("picks the headliner's default image visualizer", () => {
    const picked = pickSocialVisualizer(
      ["headliner", "opener"],
      [
        { sceneId: "opener-image", artistId: "opener", isDefault: true, mediaKind: "image" },
        { sceneId: "headliner-video", artistId: "headliner", isDefault: true, mediaKind: "video" },
        { sceneId: "headliner-image", artistId: "headliner", isDefault: false, mediaKind: "image" },
      ],
    );
    expect(picked?.sceneId).toBe("headliner-video");
  });
});

describe("visualizer file checks", () => {
  it("only accepts this project's storage URLs", () => {
    expect(
      isSupabaseStorageUrl(`${SUPABASE}/storage/v1/object/public/screen-ads/logo.png`, SUPABASE),
    ).toBe(true);
    expect(isSupabaseStorageUrl("http://abcd.supabase.co/storage/v1/object/public/screen-ads/logo.png", SUPABASE)).toBe(
      false,
    );
    expect(isSupabaseStorageUrl("https://evil.example/storage/v1/object/public/screen-ads/logo.png", SUPABASE)).toBe(
      false,
    );
    expect(isSupabaseStorageUrl(`${SUPABASE}/rest/v1/led_wall_scenes`, SUPABASE)).toBe(false);
  });

  it("accepts a jpeg still and rejects other bytes", () => {
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(40, 7)]);
    expect(decodeFrameJpeg(jpeg.toString("base64"))?.length).toBe(jpeg.length);
    expect(decodeFrameJpeg(Buffer.from("not a jpeg and not long enough!!").toString("base64"))).toBeNull();
    expect(sniffImageMime(jpeg)).toBe("image/jpeg");
    expect(sniffImageMime(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]))).toBe("image/png");
    expect(sniffImageMime(Buffer.from("heic-not-really"))).toBeNull();
  });
});

describe("social image route", () => {
  it("requires a programming staff session and formats the start on the server", () => {
    const source = readFileSync("src/app/api/staff/event-social-image/route.tsx", "utf8");
    expect(source).toContain("getStaffContext");
    expect(source).toContain('hasMenu(context.menus, "programming")');
    expect(source).toContain("formatSocialStartLabel");
    expect(source).toContain("isSupabaseStorageUrl");
    expect(source).toContain("includeDetails");
  });
});
