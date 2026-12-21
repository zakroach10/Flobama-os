import { serializeSocialPageLineup, type SocialLineupEdit } from "@/lib/screens/social-lineup";
import { appendSocialAppearance, cleanSocialCopy, socialColors, socialTextSize, type SocialColors, type SocialCopy, type SocialTextSize } from "@/lib/screens/social-appearance";
import { liveWeekDays, paginateWeekDays, weekFlyerFileName, type WeekSlideDay } from "@/lib/screens/week";

export const WEEK_SOCIAL_GRAPHIC_LABEL = "Social Graphic";

export const WEEK_SOCIAL_FORMATS = [
  {
    id: "ig-portrait",
    label: WEEK_SOCIAL_GRAPHIC_LABEL,
    hint: "Feed 4:5 · 1080×1350",
    width: 1080,
    height: 1350,
    layout: "stack",
    maxEvents: 8,
  },
  { id: "ig-square", label: "Square", hint: "1:1 · 1080×1080", width: 1080, height: 1080, layout: "stack", maxEvents: 6 },
  { id: "story", label: "Story", hint: "9:16 · 1080×1920", width: 1080, height: 1920, layout: "stack", maxEvents: 8 },
] as const;

export type WeekSocialFormat = (typeof WEEK_SOCIAL_FORMATS)[number];
export type WeekSocialFormatId = WeekSocialFormat["id"];

export const DEFAULT_WEEK_SOCIAL_FORMAT: WeekSocialFormatId = "ig-portrait";

/** Visual treatments for the weekly graphic. Paper stays the default. */
export const WEEK_SOCIAL_TEMPLATES = [
  { id: "paper", label: "Paper poster", hint: "Torn orange header on cream" },
  { id: "night", label: "Night hall", hint: "Cream type on a dark field" },
  { id: "marquee", label: "Marquee", hint: "Blue field with cream type" },
  { id: "ticket", label: "Ticket stub", hint: "A day chip beside each show" },
] as const;

export type WeekSocialTemplate = (typeof WEEK_SOCIAL_TEMPLATES)[number];
export type WeekSocialTemplateId = WeekSocialTemplate["id"];

export const DEFAULT_WEEK_SOCIAL_TEMPLATE: WeekSocialTemplateId = "paper";

export const WEEK_SOCIAL_HEADLINES = [
  { id: "live-music", label: "Live Music This Week" },
  { id: "this-week", label: "This Week at FloBama" },
  { id: "lineup", label: "Weekly Lineup" },
] as const;
export type WeekSocialHeadline = (typeof WEEK_SOCIAL_HEADLINES)[number];
export type WeekSocialHeadlineId = WeekSocialHeadline["id"];
export const DEFAULT_WEEK_SOCIAL_HEADLINE: WeekSocialHeadlineId = "live-music";

export function weekSocialHeadline(id: string | null | undefined): WeekSocialHeadline {
  return WEEK_SOCIAL_HEADLINES.find((headline) => headline.id === id) ?? WEEK_SOCIAL_HEADLINES[0];
}

export function weekSocialFormatOptionLabel(format: WeekSocialFormat) {
  return `${format.id === DEFAULT_WEEK_SOCIAL_FORMAT ? "Portrait" : format.label} · ${format.hint}`;
}

export function isWeekSocialFormatId(value: string | null | undefined): value is WeekSocialFormatId {
  return WEEK_SOCIAL_FORMATS.some((format) => format.id === value);
}

export function isWeekSocialTemplateId(value: string | null | undefined): value is WeekSocialTemplateId {
  return WEEK_SOCIAL_TEMPLATES.some((template) => template.id === value);
}

export function weekSocialTemplate(id: string | null | undefined): WeekSocialTemplate {
  return WEEK_SOCIAL_TEMPLATES.find((template) => template.id === id) ?? WEEK_SOCIAL_TEMPLATES[0];
}

export function weekSocialFormat(id: string | null | undefined): WeekSocialFormat {
  return WEEK_SOCIAL_FORMATS.find((format) => format.id === id) ?? WEEK_SOCIAL_FORMATS[0];
}

export function weekSocialPages(days: WeekSlideDay[], format: Pick<WeekSocialFormat, "maxEvents">, textSize?: SocialTextSize) {
  return paginateWeekDays(liveWeekDays(days), textSize === "large" ? format.maxEvents - 2 : format.maxEvents);
}

export function weekSocialPageCounts(days: WeekSlideDay[], textSize?: SocialTextSize): Record<WeekSocialFormatId, number> {
  return {
    "ig-portrait": weekSocialPages(days, weekSocialFormat("ig-portrait"), textSize).length,
    "ig-square": weekSocialPages(days, weekSocialFormat("ig-square"), textSize).length,
    story: weekSocialPages(days, weekSocialFormat("story"), textSize).length,
  };
}

export function weekSocialDesignPageCounts(days: WeekSlideDay[]) {
  return { standard: weekSocialPageCounts(days), large: weekSocialPageCounts(days, "large") };
}

export function socialGraphicFileName(
  rangeLabel: string,
  formatId: WeekSocialFormatId,
  page = 1,
  pageCount = 1,
  templateId?: string | null,
  headlineId?: string | null,
  textSize?: SocialTextSize,
  colors?: SocialColors,
  copy?: SocialCopy,
) {
  const base = weekFlyerFileName(rangeLabel);
  const template = weekSocialTemplate(templateId);
  const templatePart = template.id === DEFAULT_WEEK_SOCIAL_TEMPLATE ? "" : `-${template.id}`;
  const headline = weekSocialHeadline(headlineId);
  const headlinePart = headline.id === DEFAULT_WEEK_SOCIAL_HEADLINE ? "" : `-${headline.id}`;
  const pagePart = pageCount > 1 ? `-p${page}` : "";
  const typePart = socialTextSize(textSize).id === "standard" ? "" : `-text-${textSize}`;
  const colorPart = Object.keys(socialColors(colors)).length ? "-custom-colors" : "";
  const copyPart = Object.keys(cleanSocialCopy(copy)).length ? "-custom-text" : "";
  return `${base}-${formatId}${templatePart}${headlinePart}${typePart}${colorPart}${copyPart}${pagePart}.png`;
}

export type WeekSocialLinkOptions = {
  formatId: WeekSocialFormatId;
  page?: number;
  demo?: boolean;
  templateId?: string | null;
  closureToken?: string | null;
  headlineId?: string | null;
  textSize?: SocialTextSize;
  colors?: SocialColors;
  copy?: SocialCopy;
  lineupEdits?: readonly SocialLineupEdit[];
  lineupWeek?: string;
};

function appendSocialTemplate(params: URLSearchParams, templateId?: string | null) {
  const template = weekSocialTemplate(templateId);
  if (template.id !== DEFAULT_WEEK_SOCIAL_TEMPLATE) params.set("template", template.id);
}

function socialDesignParams(options: WeekSocialLinkOptions) {
  const params = new URLSearchParams({ size: options.formatId });
  appendSocialTemplate(params, options.templateId);
  const headline = weekSocialHeadline(options.headlineId);
  if (headline.id !== DEFAULT_WEEK_SOCIAL_HEADLINE) params.set("headline", headline.id);
  appendSocialAppearance(params, options);
  return params;
}

export function weekSocialQuery(options: WeekSocialLinkOptions) {
  const params = socialDesignParams(options);
  if (options.page && options.page > 1) params.set("page", String(options.page));
  if (options.demo) params.set("demo", "1");
  if (options.closureToken) params.set("closures", options.closureToken);
  const lineup = serializeSocialPageLineup(options.lineupEdits);
  if (lineup) params.set("lineup", lineup);
  if (options.lineupWeek) params.set("lineupWeek", options.lineupWeek);
  return params.toString();
}

export function weekSocialStudioPath(options: WeekSocialLinkOptions) {
  return `/print/week/social?${weekSocialQuery(options)}`;
}

export function weekSocialExportPath(options: WeekSocialLinkOptions) {
  return `/api/public/v1/screens/week/social?${weekSocialQuery(options)}`;
}

export function weekSocialComposePath(options: WeekSocialLinkOptions) {
  const params = socialDesignParams(options);
  if (options.page && options.page > 1) params.set("page", String(options.page));
  return `/social/compose?${params.toString()}`;
}
