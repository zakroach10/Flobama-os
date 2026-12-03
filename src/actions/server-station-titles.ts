"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { wallCatalogs, wallMeta, wallPlay, wallSearch, wallStreams } from "@/lib/live-tv/stremio-wall";
import { getServerStationGate } from "@/lib/server-station/context";
import { createServiceRoleClient } from "@/lib/supabase/admin";

async function gate() {
  const result = await getServerStationGate("access");
  if (!result.ok) return result;
  const client = createServiceRoleClient() ?? result.writeClient;
  return { ok: true as const, client, venueId: result.venueId };
}

export async function stationTitleCatalogsAction(input: unknown) {
  const gateResult = await gate();
  if (!gateResult.ok) return { ok: false as const, message: gateResult.message };
  const parsed = z.object({ type: z.enum(["movie", "series"]) }).safeParse(input);
  if (!parsed.success) return { ok: false as const, message: "Pick movies or shows." };
  return wallCatalogs(gateResult.client, gateResult.venueId, parsed.data.type);
}

export async function stationTitleSearchAction(input: unknown) {
  const gateResult = await gate();
  if (!gateResult.ok) return { ok: false as const, message: gateResult.message };
  const parsed = z.object({
    type: z.enum(["movie", "series"]),
    query: z.string().max(80).optional(),
    addonId: z.string().max(120).optional(),
    catalogKey: z.string().max(200).optional(),
    genre: z.string().max(80).optional(),
  }).safeParse(input);
  if (!parsed.success) return { ok: false as const, message: "That search isn't valid." };
  return wallSearch(gateResult.client, gateResult.venueId, {
    type: parsed.data.type,
    query: parsed.data.query?.trim() ?? "",
    addonId: parsed.data.addonId ?? "",
    catalogKey: parsed.data.catalogKey ?? "",
    genre: parsed.data.genre?.trim() ?? "",
  });
}

export async function stationTitleMetaAction(input: unknown) {
  const gateResult = await gate();
  if (!gateResult.ok) return { ok: false as const, message: gateResult.message };
  const parsed = z.object({
    addonId: z.string().trim().min(1).max(120),
    videoType: z.string().trim().min(1).max(40),
    videoId: z.string().trim().min(1).max(180),
  }).safeParse(input);
  if (!parsed.success) return { ok: false as const, message: "Pick a title first." };
  return wallMeta(gateResult.client, gateResult.venueId, parsed.data.addonId, parsed.data.videoType, parsed.data.videoId);
}

export async function stationTitleStreamsAction(input: unknown) {
  const gateResult = await gate();
  if (!gateResult.ok) return { ok: false as const, message: gateResult.message };
  const parsed = z.object({
    videoType: z.string().trim().min(1).max(40),
    videoId: z.string().trim().min(1).max(180),
  }).safeParse(input);
  if (!parsed.success) return { ok: false as const, message: "Pick a title first." };
  return wallStreams(gateResult.client, gateResult.venueId, parsed.data.videoType, parsed.data.videoId);
}

export async function stationTitlePlayAction(input: unknown) {
  const gateResult = await gate();
  if (!gateResult.ok) return { ok: false as const, message: gateResult.message };
  const parsed = z.object({
    addonId: z.string().trim().min(1).max(120),
    videoType: z.string().trim().min(1).max(40),
    videoId: z.string().trim().min(1).max(180),
    fingerprint: z.string().trim().length(16),
    title: z.string().trim().min(1).max(200),
  }).safeParse(input);
  if (!parsed.success) return { ok: false as const, message: "That title can't be played." };
  const result = await wallPlay(gateResult.client, gateResult.venueId, parsed.data);
  if (result.ok) {
    revalidatePath("/server/tv");
    revalidatePath("/display/tv", "layout");
  }
  return result;
}
