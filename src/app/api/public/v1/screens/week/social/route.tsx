import { readSocialPageLineup, socialLineupForPage } from "@/lib/screens/social-lineup";
import { readSocialAppearance } from "@/lib/screens/social-appearance";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { FLO_BAMA_VENUE_ID } from "@/lib/constants";
import { PUBLIC_NO_STORE, publicJson, publicOptions } from "@/lib/public/http";
import { listPublicWeekEvents } from "@/lib/public/queries";
import { DEMO_WEEK_SLIDE } from "@/lib/screens/demo";
import {
  socialGraphicFileName,
  weekSocialFormat,
  weekSocialHeadline,
  weekSocialPages,
  weekSocialTemplate,
} from "@/lib/screens/social";
import { readSocialClosureToken } from "@/lib/screens/social-closure-token";
import { socialClosureConflict, socialClosureWeekInstant, withSocialArtworkEntries, type SocialClosureSpec } from "@/lib/screens/social-closures";
import { WeekSocialOgGraphic } from "@/lib/screens/week-social-image";
import { buildWeekSlidePayload } from "@/lib/screens/week";
import { createAnonSupabaseClient } from "@/lib/supabase/anon";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function OPTIONS() {
  return publicOptions();
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const format = weekSocialFormat(url.searchParams.get("size"));
  const template = weekSocialTemplate(url.searchParams.get("template"));
  const appearance = readSocialAppearance(url.searchParams);
  const headline = weekSocialHeadline(url.searchParams.get("headline"));
  const pageNumber = Math.max(1, Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1);
  const lineupEdits = readSocialPageLineup(url.searchParams.get("lineup"));
  const lineupWeek = url.searchParams.get("lineupWeek");
  const demo = process.env.NODE_ENV !== "production" && url.searchParams.get("demo") === "1";

  const closureToken = url.searchParams.get("closures");
  const closureSpec = closureToken === null ? null : readSocialClosureToken(closureToken);
  if (closureToken !== null && (!closureSpec || demo)) return publicJson({ error: "Invalid graphic link." }, 400);

  if (lineupWeek && (!socialClosureWeekInstant(lineupWeek) || (closureSpec && lineupWeek !== closureSpec.weekStart))) {
    return publicJson({ error: "Invalid lineup week." }, 400);
  }
  if (lineupEdits.length && !demo && !lineupWeek) return publicJson({ error: "Select a lineup week first." }, 400);
  const week = demo ? DEMO_WEEK_SLIDE : await loadLiveWeek(closureSpec, lineupWeek);
  if ("error" in week) return publicJson({ error: week.error }, week.status);

  const pages = weekSocialPages(week.days, format, appearance.textSize);
  const pageIndex = Math.min(pageNumber, pages.length) - 1;
  const days = pages[pageIndex] ?? [];
  if (socialLineupForPage(days, lineupEdits).length !== lineupEdits.length) {
    return publicJson({ error: "The lineup changed. Refresh and update the graphic before downloading." }, 409);
  }
  const pageLabel = pages.length > 1 ? `${pageIndex + 1} / ${pages.length}` : null;
  const filename = socialGraphicFileName(week.rangeLabel, format.id, pageIndex + 1, pages.length, template.id, headline.id, appearance.textSize, appearance.colors, appearance.copy).replace(/\.png$/, lineupEdits.length ? "-edited-lineup.png" : ".png");
  // Keep path strings literal in each readFile call so Next file tracing does not
  // include the whole repo (Local Runner DMGs / clients) and fail the Vercel build.
  const [paperSrc, tearSrc, stickerSrc, logoSrc, regular, bold] = await Promise.all([
    readAsDataUri(join(process.cwd(), "public/social/paper-orange.jpg"), "image/jpeg"),
    readAsDataUri(join(process.cwd(), "public/social/paper-tear.png"), "image/png"),
    readAsDataUri(join(process.cwd(), "public/social/flobama-sticker.png"), "image/png"),
    readAsDataUri(join(process.cwd(), "public/flobama-logo.png"), "image/png"),
    readFile(join(process.cwd(), "public/fonts/Roboto-Regular.ttf")),
    readFile(join(process.cwd(), "public/fonts/Roboto-Bold.ttf")),
  ]);

  return new ImageResponse(
    (
      <div style={{ display: "flex", width: "100%", height: "100%" }}>
        <WeekSocialOgGraphic
          format={format}
          rangeLabel={week.rangeLabel}
          days={days}
          pageLabel={pageLabel}
          templateId={template.id}
          headlineId={headline.id}
          appearance={appearance}
          lineupEdits={lineupEdits}
          paperSrc={paperSrc}
          tearSrc={tearSrc}
          stickerSrc={stickerSrc}
          logoSrc={logoSrc}
        />
      </div>
    ),
    {
      width: format.width,
      height: format.height,
      fonts: [
        { name: "Roboto", data: regular, weight: 400, style: "normal" },
        { name: "Roboto", data: bold, weight: 700, style: "normal" },
      ],
      headers: {
        "Content-Type": "image/png",
        "Content-Disposition": `inline; filename="${filename}"`,
        "Cache-Control": PUBLIC_NO_STORE,
        "Access-Control-Allow-Origin": "*",
      },
    },
  );
}

async function loadLiveWeek(closureSpec: SocialClosureSpec | null, lineupWeek: string | null) {
  const client = createAnonSupabaseClient();
  if (!client) return { error: "Public listings are not configured.", status: 503 as const };
  // Keep scheduled media anchored to the week selected in the composer.
  const selectedWeek = closureSpec?.weekStart ?? lineupWeek;
  const instant = selectedWeek ? socialClosureWeekInstant(selectedWeek) : new Date();
  if (!instant) return { error: "Invalid graphic week.", status: 400 as const };
  const result = await listPublicWeekEvents(client, FLO_BAMA_VENUE_ID, instant);
  if (result.error) return { error: result.error, status: 500 as const };
  const week = buildWeekSlidePayload(result.events, instant);
  if (!closureSpec) return week;
  const conflict = socialClosureConflict(closureSpec, result.events);
  if (conflict) return { error: `The schedule changed for ${conflict.label}. Prepare the graphic again.`, status: 409 as const };
  return { ...week, days: withSocialArtworkEntries(week.days, closureSpec) };
}

async function readAsDataUri(absolutePath: string, mime: string) {
  try {
    const bytes = await readFile(absolutePath);
    return `data:${mime};base64,${bytes.toString("base64")}`;
  } catch {
    return null;
  }
}
