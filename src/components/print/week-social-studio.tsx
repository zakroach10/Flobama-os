import { SocialAppearanceControls } from "@/components/social/social-appearance-controls";
import type { SocialAppearance } from "@/lib/screens/social-appearance";
import { buttonVariants } from "@/components/ui/button";
import {
  socialGraphicFileName,
  WEEK_SOCIAL_FORMATS,
  WEEK_SOCIAL_GRAPHIC_LABEL,
  WEEK_SOCIAL_HEADLINES,
  WEEK_SOCIAL_TEMPLATES,
  weekSocialComposePath,
  weekSocialExportPath,
  weekSocialFormat,
  weekSocialFormatOptionLabel,
  weekSocialHeadline,
  weekSocialPages,
  weekSocialStudioPath,
  weekSocialTemplate,
  type WeekSocialFormatId,
} from "@/lib/screens/social";
import type { WeekSlideDay } from "@/lib/screens/week";
import { cn } from "@/lib/utils";

export function WeekSocialStudio({
  rangeLabel,
  days,
  formatId,
  templateId,
  headlineId,
  appearance,
  page = 1,
  demo = false,
}: {
  rangeLabel: string;
  days: WeekSlideDay[];
  formatId: WeekSocialFormatId;
  templateId?: string | null;
  headlineId?: string | null;
  appearance: SocialAppearance;
  page?: number;
  demo?: boolean;
}) {
  const format = weekSocialFormat(formatId);
  const template = weekSocialTemplate(templateId);
  const pages = weekSocialPages(days, format, appearance.textSize);
  const currentPage = Math.min(Math.max(page, 1), Math.max(pages.length, 1));
  const headline = weekSocialHeadline(headlineId);
  const pageLabel = pages.length > 1 ? `${currentPage} / ${pages.length}` : null;
  const link = { formatId: format.id, templateId: template.id, headlineId: headline.id, ...appearance, demo };
  const filename = socialGraphicFileName(rangeLabel, format.id, currentPage, pages.length, template.id, headline.id, appearance.textSize, appearance.colors, appearance.copy);
  const exportHref = weekSocialExportPath({ ...link, page: currentPage });
  const composeHref = weekSocialComposePath({ ...link, page: currentPage });

  return (
    <div className="mx-auto max-w-6xl space-y-3 px-4 py-3 sm:space-y-4 sm:py-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#111] sm:text-2xl">This week · {WEEK_SOCIAL_GRAPHIC_LABEL}</h1>
          <p className="mt-1 max-w-xl text-xs text-[#444] sm:text-sm">
            {rangeLabel} · {template.label} · {format.width}×{format.height}. Download or share this week’s lineup.
            Busy weeks use more than one page to keep the text readable.
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <a className={cn(buttonVariants({ variant: "default" }), "w-full sm:w-auto")} href={exportHref} download={filename}>
            Download PNG
          </a>
          {!demo ? (
            <a className={cn(buttonVariants({ variant: "outline" }), "w-full sm:w-auto")} href={`${composeHref}#edit-lineup`}>
              Edit lineup / Prepare post
            </a>
          ) : null}
          {pages.length > 1 ? (
            <>
              {currentPage > 1 ? (
                <a
                  className={cn(buttonVariants({ variant: "outline" }), "w-full sm:w-auto")}
                  href={weekSocialStudioPath({ ...link, page: currentPage - 1 })}
                >
                  Previous page
                </a>
              ) : (
                <span className={cn(buttonVariants({ variant: "outline" }), "pointer-events-none w-full opacity-50 sm:w-auto")}>
                  Previous page
                </span>
              )}
              {currentPage < pages.length ? (
                <a
                  className={cn(buttonVariants({ variant: "outline" }), "w-full sm:w-auto")}
                  href={weekSocialStudioPath({ ...link, page: currentPage + 1 })}
                >
                  Next page
                </a>
              ) : (
                <span className={cn(buttonVariants({ variant: "outline" }), "pointer-events-none w-full opacity-50 sm:w-auto")}>
                  Next page
                </span>
              )}
            </>
          ) : null}
        </div>
      </div>

      <form action="/print/week/social" method="get" className="grid items-end gap-3 rounded-xl border bg-white p-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_auto]">
        {demo ? <input type="hidden" name="demo" value="1" /> : null}
        <label className="grid gap-1.5 text-sm font-medium">
          Image format
          <select name="size" defaultValue={format.id} className="h-11 w-full rounded-lg border bg-white px-3">
            {WEEK_SOCIAL_FORMATS.map((item) => <option key={item.id} value={item.id}>{weekSocialFormatOptionLabel(item)}</option>)}
          </select>
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          Style
          <select name="template" defaultValue={template.id} className="h-11 w-full rounded-lg border bg-white px-3">
            {WEEK_SOCIAL_TEMPLATES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          Headline
          <select name="headline" defaultValue={headline.id} className="h-11 w-full rounded-lg border bg-white px-3">
            {WEEK_SOCIAL_HEADLINES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
        <div className="sm:col-span-2 lg:col-span-4"><SocialAppearanceControls initial={appearance} /></div>
        <button type="submit" className={buttonVariants({ variant: "outline" })}>Update preview</button>
      </form>

      <figure className="overflow-hidden rounded-xl border bg-[#e4e2dd] p-2 sm:p-3">
        {/* eslint-disable-next-line @next/next/no-img-element -- Show the exact PNG the download button saves. */}
        <img src={exportHref} alt={`Weekly lineup for ${rangeLabel}${pageLabel ? `, page ${pageLabel}` : ""}`}
          width={format.width} height={format.height}
          className="mx-auto h-auto w-full max-w-[36rem] rounded-lg shadow-md" />
        <figcaption className="mt-2 text-center text-xs text-[#5c534c]">
          On-screen preview · {template.label} · {format.width}×{format.height}
          {pageLabel ? ` · page ${pageLabel}` : ""}
        </figcaption>
      </figure>
    </div>
  );
}
