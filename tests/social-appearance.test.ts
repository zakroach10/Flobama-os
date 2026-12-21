import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/public/v1/screens/week/social/route";
import { weekSocialMediaUrls } from "@/lib/ghl/social";
import { DEMO_WEEK_SLIDE } from "@/lib/screens/demo";
import { readSocialAppearance, SOCIAL_PALETTES, socialColor, type SocialAppearance } from "@/lib/screens/social-appearance";
import { WEEK_SOCIAL_TEMPLATES, weekSocialComposePath, weekSocialDesignPageCounts, weekSocialExportPath, weekSocialFormat, weekSocialPages } from "@/lib/screens/social";
import { WeekSocialOgGraphic } from "@/lib/screens/week-social-image";

vi.mock("server-only", () => ({}));

const appearance: SocialAppearance = {
  textSize: "large",
  colors: SOCIAL_PALETTES[1].colors,
  copy: { headlineText: "Holiday lineup", footerText: "Come early for dinner" },
};

describe("Social Graphic typography and palettes", () => {
  it("keeps sizes, chosen colors and custom words identical across studio, preview and HighLevel", () => {
    const config = { formatId: "ig-square", templateId: "ticket", ...appearance } as const;
    const exportUrl = new URL(weekSocialExportPath({ ...config, page: 2 }), "https://example.com");
    const compose = new URL(weekSocialComposePath(config), "https://example.com");
    expect(readSocialAppearance(exportUrl.searchParams)).toEqual(appearance);
    expect(readSocialAppearance(compose.searchParams)).toEqual(appearance);
    expect(weekSocialMediaUrls({ ...config, pageCount: 2, origin: "https://example.com" })[1]).toBe(exportUrl.toString());
  });

  it("accepts only hex colors and caps/cleans custom copy", () => {
    expect(socialColor("#aB0122")).toBe("#ab0122");
    expect(socialColor("red;background:blue")).toBeUndefined();
    const parsed = readSocialAppearance(new URLSearchParams({
      textSize: "99", background: "bad", headlineText: " ".repeat(20) + "x".repeat(100),
      footerText: "  Food\n   and music\u0000  ",
    }));
    expect(parsed.textSize).toBe("standard");
    expect(parsed.colors).toEqual({});
    expect(parsed.copy).toEqual({ headlineText: "x".repeat(46), footerText: "Food and music" });
  });

  it("gives larger type more room without removing any shows", () => {
    const [day] = DEMO_WEEK_SLIDE.days;
    const busy = [{ ...day, events: Array.from({ length: 6 }, (_, i) => ({ ...day.events[0], id: String(i) })) }];
    expect(weekSocialDesignPageCounts(busy).standard["ig-square"]).toBe(1);
    expect(weekSocialDesignPageCounts(busy).large["ig-square"]).toBe(2);
    expect(weekSocialPages(busy, weekSocialFormat("ig-square"), "large").flat(1).flatMap(item => item.events.map(e => e.id)))
      .toEqual(busy[0].events.map(e => e.id));
  });

  it("renders edited typography, colors and copy in every built-in style", () => {
    for (const template of WEEK_SOCIAL_TEMPLATES) {
      const props = { format: weekSocialFormat("ig-square"), days: DEMO_WEEK_SLIDE.days,
        pageLabel: null, paperSrc: null, tearSrc: null, stickerSrc: null, templateId: template.id };
      const markup = renderToStaticMarkup(createElement(WeekSocialOgGraphic, { ...props, appearance }));
      const small = renderToStaticMarkup(createElement(WeekSocialOgGraphic, { ...props, appearance: { ...appearance, textSize: "small" } }));
      const font = (html: string) => Number(html.match(/font-size:([\d.]+)px[^>]*>HOLIDAY LINEUP/)?.[1]);
      expect(font(markup)).toBeGreaterThan(font(small));
      expect(markup).toContain("Come early for dinner");
      expect(markup).toContain("SLAW DOGS");
      for (const color of Object.values(appearance.colors)) expect(markup).toContain(color);
    }
  });

  it("exports a real customized PNG in the chosen format", async () => {
    const path = weekSocialExportPath({ formatId: "ig-square", templateId: "ticket", ...appearance, demo: true });
    const response = await GET(new Request(`https://example.com${path}`));
    expect(response.headers.get("content-disposition")).toContain("-text-large-custom-colors-custom-text");
    const bytes = new DataView(await response.arrayBuffer());
    expect(bytes.getUint32(0)).toBe(0x89504e47);
    expect([bytes.getUint32(16), bytes.getUint32(20)]).toEqual([1080, 1080]);
  }, 20000);
});
