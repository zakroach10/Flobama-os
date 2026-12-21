import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/public/v1/screens/week/social/route";
import { weekSocialMediaUrls } from "@/lib/ghl/social";
import { DEMO_WEEK_SLIDE } from "@/lib/screens/demo";
import {
  WEEK_SOCIAL_FORMATS, WEEK_SOCIAL_TEMPLATES, weekSocialComposePath,
  weekSocialExportPath, weekSocialFormat, weekSocialPageCounts, weekSocialPages,
} from "@/lib/screens/social";
import { WeekSocialOgGraphic } from "@/lib/screens/week-social-image";

vi.mock("server-only", () => ({}));

describe("weekly Social Graphic design editor", () => {
  it("keeps the same design and page in the preview, download, and HighLevel media", () => {
    const options = { formatId: "ig-square", templateId: "ticket", headlineId: "lineup", page: 2 } as const;
    expect(weekSocialComposePath(options)).toBe("/social/compose?size=ig-square&template=ticket&headline=lineup&page=2");
    const preview = weekSocialExportPath(options);
    expect(preview).toBe("/api/public/v1/screens/week/social?size=ig-square&template=ticket&headline=lineup&page=2");
    expect(weekSocialMediaUrls({ ...options, origin: "https://example.com", pageCount: 2 })[1])
      .toBe(`https://example.com${preview}`);
  });

  it("paginates the square layout without omitting shows", () => {
    const [day] = DEMO_WEEK_SLIDE.days;
    const busy = [{ ...day, events: Array.from({ length: 8 }, (_, i) => ({ ...day.events[0], id: String(i) })) }];
    expect(weekSocialPageCounts(busy)).toEqual({ "ig-portrait": 1, "ig-square": 2, story: 1 });
    expect(weekSocialPages(busy, weekSocialFormat("ig-square")).flat(1).flatMap(item => item.events.map(event => event.id)))
      .toEqual(busy[0].events.map(event => event.id));
  });

  it("renders the selected headline for every style without dropping the show's name", () => {
    for (const template of WEEK_SOCIAL_TEMPLATES) {
      const markup = renderToStaticMarkup(createElement(WeekSocialOgGraphic, {
        format: weekSocialFormat("story"),
        days: DEMO_WEEK_SLIDE.days,
        pageLabel: null,
        paperSrc: null,
        tearSrc: null,
        stickerSrc: null,
        templateId: template.id,
        headlineId: "lineup",
      }));
      expect(markup).toContain("WEEKLY LINEUP");
      expect(markup).toContain("SLAW DOGS");
    }
  });

  it.each(WEEK_SOCIAL_FORMATS)("exports a real $width×$height PNG for every $id style", async (format) => {
    for (const template of WEEK_SOCIAL_TEMPLATES) {
      const path = weekSocialExportPath({ formatId: format.id, templateId: template.id, headlineId: "this-week", demo: true });
      const response = await GET(new Request(`https://example.com${path}`));
      expect(response.headers.get("Content-Type")).toBe("image/png");
      expect(response.headers.get("Content-Disposition")).toContain(`${format.id}${template.id === "paper" ? "" : `-${template.id}`}-this-week.png`);
      const bytes = new DataView(await response.arrayBuffer());
      expect(bytes.getUint32(0)).toBe(0x89504e47);
      expect(bytes.getUint32(16)).toBe(format.width);
      expect(bytes.getUint32(20)).toBe(format.height);
    }
  }, 45_000);
});
