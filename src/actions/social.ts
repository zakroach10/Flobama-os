"use server";

import { revalidatePath } from "next/cache";
import { getStaffContext } from "@/lib/auth/staff";
import { authorizeProgramming } from "@/lib/auth/permissions";
import {
  createSocialPost,
  deleteSocialPost,
  updateSocialPost,
  weekSocialMediaItems,
  type CreateSocialPostInput,
} from "@/lib/ghl/social";
import { cleanSocialLineup, socialLineupForPage, type SocialLineupEdit } from "@/lib/screens/social-lineup";
import { cleanSocialCopy, socialColors, socialTextSize } from "@/lib/screens/social-appearance";
import { DEFAULT_WEEK_SOCIAL_FORMAT, isWeekSocialFormatId, weekSocialHeadline, weekSocialDesignPageCounts, weekSocialFormat, weekSocialPages, weekSocialTemplate, type WeekSocialFormatId } from "@/lib/screens/social";
import type { ActionResult } from "@/actions/records";
import { GhlError } from "@/lib/ghl/client";
import { FLO_BAMA_VENUE_ID } from "@/lib/constants";
import { listPublicWeekEvents } from "@/lib/public/queries";
import { createAnonSupabaseClient } from "@/lib/supabase/anon";
import { buildWeekSlidePayload } from "@/lib/screens/week";
import { issueSocialClosureToken, readSocialClosureToken } from "@/lib/screens/social-closure-token";
import {
  parseSocialClosureSpec,
  socialClosureConflict,
  socialClosureWeekInstant,
  socialClosureWeekStart,
  withSocialArtworkEntries,
  type SocialClosureSpec,
} from "@/lib/screens/social-closures";

async function staffForSocial() {
  const context = await getStaffContext();
  if (context.status !== "ok") {
    return { ok: false as const, message: "Sign in required." };
  }
  const allowed = authorizeProgramming(context.role);
  if (!allowed.allowed) return { ok: false as const, message: allowed.reason };
  if (context.venue.id !== FLO_BAMA_VENUE_ID || !context.menus.includes("social")) {
    return { ok: false as const, message: "You don’t have access to FloBama’s Social tools." };
  }
  return { ok: true as const };
}

function ghlMessage(error: unknown, fallback: string) {
  if (error instanceof GhlError || error instanceof Error) return error.message;
  return fallback;
}

async function loadClosurePages(spec: SocialClosureSpec) {
  const instant = socialClosureWeekInstant(spec.weekStart);
  const client = createAnonSupabaseClient();
  if (!instant || !client) return { ok: false as const, message: "Could not load the show schedule." };
  const schedule = await listPublicWeekEvents(client, FLO_BAMA_VENUE_ID, instant);
  if (schedule.error) return { ok: false as const, message: "Could not load the show schedule. Try again." };
  const conflict = socialClosureConflict(spec, schedule.events);
  if (conflict) return { ok: false as const, message: `${conflict.label} still has a published show. Update that show before marking the date closed.` };
  const week = buildWeekSlidePayload(schedule.events, instant);
  const days = withSocialArtworkEntries(week.days, spec);
  return { ok: true as const, designPageCounts: weekSocialDesignPageCounts(days), days };
}

export async function prepareWeekSocialClosuresAction(input: {
  weekStart: string;
  closures: { dateKey: string; label: string }[];
  additions?: unknown;
  formatId: string;
}) {
  const access = await staffForSocial();
  if (!access.ok) return access;
  const spec = parseSocialClosureSpec(input);
  if (!spec) return { ok: false as const, message: "Select dates in this week and use short, distinct labels. Don’t add an event to a closed date." };
  if (spec.weekStart !== socialClosureWeekStart()) {
    return { ok: false as const, message: "A new week has started. Refresh the composer to select its dates." };
  }
  const formatId = isWeekSocialFormatId(input.formatId) ? input.formatId : DEFAULT_WEEK_SOCIAL_FORMAT;
  const prepared = await loadClosurePages(spec);
  if (!prepared.ok) return prepared;
  const token = issueSocialClosureToken(spec);
  if (!token) return { ok: false as const, message: "Graphic additions aren’t available right now. Ask an administrator to check the Social settings." };
  return { ok: true as const, token, spec, pageCount: prepared.designPageCounts.standard[formatId], pageCountByFormat: prepared.designPageCounts.standard, designPageCounts: prepared.designPageCounts };
}

export async function createWeekSocialPostAction(input: {
  accountIds: string[];
  summary: string;
  status: "draft" | "scheduled" | "published";
  scheduleDate?: string | null;
  formatId?: string;
  templateId?: string;
  headlineId?: string;
  textSize?: string;
  colors?: unknown;
  copy?: unknown;
  lineupEdits?: unknown;
  lineupWeek?: string;
  pageCount?: number;
  closureToken?: string;
}): Promise<ActionResult & { id?: string }> {
  const access = await staffForSocial();
  if (!access.ok) return access;

  const formatId: WeekSocialFormatId = isWeekSocialFormatId(input.formatId) ? input.formatId : DEFAULT_WEEK_SOCIAL_FORMAT;
  if (formatId === "story") return { ok: false, message: "Download the Story image or pick Portrait or Square for a regular post." };
  const templateId = weekSocialTemplate(input.templateId).id;
  const headlineId = weekSocialHeadline(input.headlineId).id;
  const textSize = socialTextSize(input.textSize).id;
  const colors = socialColors(input.colors);
  const copy = cleanSocialCopy(input.copy);
  const summary = input.summary.trim() || "Live music this week at FloBama.";
  const accountIds = Array.isArray(input.accountIds) ? input.accountIds.filter(Boolean) : [];
  const status =
    input.status === "published" ? "published" : input.status === "scheduled" ? "scheduled" : "draft";

  if (status === "scheduled") {
    if (!input.scheduleDate?.trim()) {
      return { ok: false, message: "Pick a schedule date and time." };
    }
  }
  if (status !== "draft" && accountIds.length === 0) {
    return { ok: false, message: "Select at least one social account." };
  }

  let pageCount = typeof input.pageCount === "number" && Number.isInteger(input.pageCount)
    ? Math.min(17, Math.max(1, input.pageCount)) : 1;
  const lineupEdits = cleanSocialLineup(input.lineupEdits);
  let lineupEditsByPage: SocialLineupEdit[][] | undefined;
  let lineupWeek: string | undefined;
  const closureSpec = input.closureToken === undefined ? null : readSocialClosureToken(input.closureToken);
  if (input.closureToken !== undefined && !closureSpec) {
    return { ok: false, message: "Save your graphic entries again before sending." };
  }
  if (lineupEdits.length) {
    lineupWeek = input.lineupWeek;
    if (!lineupWeek || !socialClosureWeekInstant(lineupWeek) || lineupWeek !== socialClosureWeekStart() ||
      (closureSpec && closureSpec.weekStart !== lineupWeek)) {
      return { ok: false, message: "The lineup week changed. Refresh the composer before sending." };
    }
    const prepared = await loadClosurePages(closureSpec ?? { weekStart: lineupWeek, closures: [] });
    if (!prepared.ok) return prepared;
    const pages = weekSocialPages(prepared.days, weekSocialFormat(formatId), textSize);
    lineupEditsByPage = pages.map((page) => socialLineupForPage(page, lineupEdits));
    if (lineupEditsByPage.flat().length !== lineupEdits.length) {
      return { ok: false, message: "An edited show is no longer on this schedule. Refresh the composer before sending." };
    }
    pageCount = pages.length;
  } else if (closureSpec) {
    const prepared = await loadClosurePages(closureSpec);
    if (!prepared.ok) return prepared;
    pageCount = prepared.designPageCounts[textSize === "large" ? "large" : "standard"][formatId];
  }

  const payload: CreateSocialPostInput = {
    accountIds,
    summary,
    status,
    scheduleDate: status === "scheduled" ? input.scheduleDate : null,
    media: weekSocialMediaItems({
      formatId,
      templateId,
      headlineId,
      textSize,
      colors,
      copy,
      lineupEditsByPage,
      lineupWeek,
      pageCount,
      closureToken: input.closureToken,
      altText: summary,
    }),
    type: "post",
  };

  try {
    const post = await createSocialPost(payload);
    revalidatePath("/social");
    revalidatePath(`/social/posts/${post.id}`);
    const message =
      status === "published"
        ? "Posted in GoHighLevel."
        : status === "scheduled"
          ? "Post scheduled in GoHighLevel."
          : "Draft saved in GoHighLevel.";
    return { ok: true, message, id: post.id };
  } catch (error) {
    return { ok: false, message: ghlMessage(error, "Could not create social post.") };
  }
}

export async function updateSocialPostAction(
  postId: string,
  patch: { summary?: string; status?: "draft" | "scheduled" | "published"; scheduleDate?: string | null; accountIds?: string[] },
): Promise<ActionResult> {
  const access = await staffForSocial();
  if (!access.ok) return access;
  if (!postId.trim()) return { ok: false, message: "Missing post id." };

  try {
    await updateSocialPost(postId, patch);
    revalidatePath("/social");
    revalidatePath(`/social/posts/${postId}`);
    return { ok: true, message: "Post updated in GoHighLevel." };
  } catch (error) {
    return { ok: false, message: ghlMessage(error, "Could not update social post.") };
  }
}

export async function deleteSocialPostAction(postId: string): Promise<ActionResult> {
  const access = await staffForSocial();
  if (!access.ok) return access;
  if (!postId.trim()) return { ok: false, message: "Missing post id." };

  try {
    await deleteSocialPost(postId);
    revalidatePath("/social");
    return { ok: true, message: "Post deleted in GoHighLevel." };
  } catch (error) {
    return { ok: false, message: ghlMessage(error, "Could not delete social post.") };
  }
}
