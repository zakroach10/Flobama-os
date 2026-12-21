import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/public/v1/screens/week/social/route";
import { DEMO_WEEK_SLIDE } from "@/lib/screens/demo";
import { weekSocialMediaUrls } from "@/lib/ghl/social";
import { cleanSocialLineup, readSocialPageLineup, socialLineupForPage } from "@/lib/screens/social-lineup";
import { WEEK_SOCIAL_TEMPLATES, weekSocialExportPath, weekSocialFormat, weekSocialPages } from "@/lib/screens/social";
import { WeekSocialOgGraphic } from "@/lib/screens/week-social-image";

vi.mock("server-only", () => ({}));

const edits = [
  { id: "demo-slaw", name: "Slaw Dogs Acoustic", info: "Doors 6 PM • Music 7 PM" },
  { id: "demo-karaoke", name: "Karaoke Singalong", hideDetails: true as const },
];

describe("Social Graphic lineup edits", () => {
  it("validates editable fields, trims duplicates and never edits a closure", () => {
    const rows = cleanSocialLineup([
      { id: "closed-2026-12-25", name: "Hide closure" }, { id: "__proto__", info: "reserved object key" },
      { id: "my-id", name: "  Show\n Name\u0000  ", info: " ", hideDetails: false },
      { id: "my-id", name: "Duplicate" }, { id: "long", name: "☃".repeat(100) },
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ id: "my-id", name: "Show Name" });
    expect(rows[1].name?.length).toBe(26);
  });

  it("keeps customized text only on its own page and passes the exact preview URLs to HighLevel", () => {
    const formatId = "ig-square";
    const pages = weekSocialPages(DEMO_WEEK_SLIDE.days, { maxEvents: 1 });
    const lineupEditsByPage = pages.map((page) => socialLineupForPage(page, edits));
    const args = { formatId, lineupWeek: "2026-12-20" } as const;
    const paths = pages.map((_, index) => weekSocialExportPath({ ...args, page: index + 1, lineupEdits: lineupEditsByPage[index] }));
    const media = weekSocialMediaUrls({ ...args, origin: "https://example.com", pageCount: pages.length, lineupEditsByPage });
    expect(media).toEqual(paths.map((path) => `https://example.com${path}`));
    expect(readSocialPageLineup(new URL(media[0]).searchParams.get("lineup"))).toEqual([{ ...edits[0], hideDetails: undefined }]);
    expect(readSocialPageLineup(new URL(media[1]).searchParams.get("lineup"))[0]).toMatchObject({ id: "demo-karaoke", hideDetails: true });
    expect(new URL(media[2]).searchParams.get("lineup")).toBeNull();
    expect(new URL(media[2]).searchParams.get("lineupWeek")).toBe("2026-12-20");
  });

  it("shows the custom casing and notes in every style and leaves the original schedule data alone", () => {
    for (const template of WEEK_SOCIAL_TEMPLATES) {
      const markup = renderToStaticMarkup(createElement(WeekSocialOgGraphic, {
        format: weekSocialFormat("ig-square"), days: DEMO_WEEK_SLIDE.days, pageLabel: null,
        paperSrc: null, tearSrc: null, stickerSrc: null, templateId: template.id, lineupEdits: edits,
      }));
      expect(markup).toContain("Slaw Dogs Acoustic");
      expect(markup).toContain("Doors 6 PM • Music 7 PM");
      expect(markup).toContain("Karaoke Singalong");
      const hidden = renderToStaticMarkup(createElement(WeekSocialOgGraphic, {
        format: weekSocialFormat("ig-square"), days: [DEMO_WEEK_SLIDE.days[1]],
        pageLabel: null, paperSrc: null, tearSrc: null, stickerSrc: null, templateId: template.id,
        lineupEdits: [{ id: DEMO_WEEK_SLIDE.days[1].events[0].id, info: "Hidden note", hideDetails: true }],
      }));
      expect(hidden).not.toContain("Hidden note");
    }
    expect(DEMO_WEEK_SLIDE.days.flatMap((day) => day.events).find((event) => event.id === "demo-slaw")?.name)
      .toBe("Slaw Dogs");
  });

  it("renders a real edited PNG and refuses a stale event match", async () => {
    const url = (lineupEdits: typeof edits) =>
      new Request(`https://example.com${weekSocialExportPath({ formatId: "ig-square", demo: true, lineupEdits })}`);
    const stale = await GET(url([{ id: "different-show", name: "Old edit" }]));
    expect(stale.status).toBe(409);
    const result = await GET(url(edits));
    expect(result.headers.get("content-disposition")).toContain("-edited-lineup.png");
    const png = new DataView(await result.arrayBuffer());
    expect(png.getUint32(0)).toBe(0x89504e47);
    expect(png.getUint32(16)).toBe(1080);
  }, 20000);
});
