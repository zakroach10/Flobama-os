"use server";

import { getStaffContext } from "@/lib/auth/staff";
import { hasMenu } from "@/lib/auth/menus";
import { generatePublicCopy } from "@/lib/events/public-copy-ai";
import type { FacebookCopyInput } from "@/lib/events/facebook-copy";
import { listArtistVisualizers, type ArtistVisualizerRow } from "@/lib/queries/artist-led";
import { createServerSupabaseClient } from "@/lib/supabase/server";

async function programmingStaff() {
  const context = await getStaffContext();
  if (context.status !== "ok") {
    return { ok: false as const, message: "Sign in required." };
  }
  if (!hasMenu(context.menus, "programming")) {
    return { ok: false as const, message: "Programming access is required." };
  }
  const supabase = await createServerSupabaseClient();
  if (!supabase) return { ok: false as const, message: "Supabase is not configured." };
  return { ok: true as const, context, supabase };
}

function textField(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, max);
}

/** Drop anything that is not a public paste field, including internal notes. */
function publicCopyInputFromUnknown(value: unknown): FacebookCopyInput {
  if (!value || typeof value !== "object") return {};
  const record = value as Record<string, unknown>;
  const hosts = Array.isArray(record.hosts)
    ? record.hosts.filter((item): item is string => typeof item === "string").map((item) => item.slice(0, 160)).slice(0, 12)
    : null;
  return {
    title: textField(record.title, 200),
    publicDescription: textField(record.publicDescription, 8000),
    startsAt: textField(record.startsAt, 80),
    endsAt: textField(record.endsAt, 80),
    startDate: textField(record.startDate, 40),
    startTime: textField(record.startTime, 20),
    endDate: textField(record.endDate, 40),
    endTime: textField(record.endTime, 20),
    timeZone: textField(record.timeZone, 80),
    locationLabel: textField(record.locationLabel, 160),
    venueName: textField(record.venueName, 160),
    hosts,
    ticketUrl: textField(record.ticketUrl, 500),
    coverLabel: textField(record.coverLabel, 80),
    isTicketed: record.isTicketed === true,
    eventType: textField(record.eventType, 40),
  };
}

export async function generatePublicCopyAction(input: unknown): Promise<
  | { ok: true; title: string; description: string }
  | { ok: false; configured: boolean; message: string }
> {
  const access = await programmingStaff();
  if (!access.ok) return { ok: false, configured: true, message: access.message };
  const source = publicCopyInputFromUnknown(input);
  return generatePublicCopy(source);
}

export async function listEventVisualizersAction(artistIds: string[]): Promise<
  | { ok: true; scenes: ArtistVisualizerRow[] }
  | { ok: false; message: string }
> {
  const access = await programmingStaff();
  if (!access.ok) return access;
  const ids = Array.isArray(artistIds) ? artistIds : [];
  const listed = await listArtistVisualizers(access.supabase, access.context.venue.id, ids);
  if (listed.error && !listed.missingColumn) return { ok: false, message: listed.error };
  return { ok: true, scenes: listed.scenes };
}
