"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { authorizeLiveTv } from "@/lib/auth/permissions";
import { getStaffContext } from "@/lib/auth/staff";
import { getCronSecret, getServiceRoleKey } from "@/lib/env";
import { isMissingLiveTvRelation, liveTvMigrationMessage } from "@/lib/live-tv/admin-data";
import { LIVE_TV_STREMIO_SQL } from "@/lib/constants";
import { assessUrl } from "@/lib/live-tv/ssrf";
import {
  addonRequestUrl,
  classifyStremioStreams,
  disconnectStremioAccount,
  fetchAddonJson,
  openSecret,
  publicStremioError,
  readAuthKey,
  readCatalogItems,
  stremioAccountRecord,
  stremioAddonCollectionBody,
  stremioLoginBody,
  stremioLogoutBody,
  stremioRequest,
  summarizeAddons,
  type StremioStreamChoice,
} from "@/lib/live-tv/stremio";
import { createServerSupabaseClient } from "@/lib/supabase/server";

type Result = { ok: true; message: string } | { ok: false; message: string };

function sealingSecret() {
  return getCronSecret() || getServiceRoleKey();
}

function migrationMessage(message: string) {
  if (isMissingLiveTvRelation(message) && /stremio|external_/i.test(message)) {
    return `Apply ${LIVE_TV_STREMIO_SQL} in the Supabase SQL editor, then try Stremio again.`;
  }
  if (isMissingLiveTvRelation(message)) return liveTvMigrationMessage();
  return message;
}

async function gate() {
  const context = await getStaffContext();
  if (context.status !== "ok") return { ok: false as const, message: "Sign in required." };
  const allowed = authorizeLiveTv(context.role);
  if (!allowed.allowed) return { ok: false as const, message: allowed.reason };
  const supabase = await createServerSupabaseClient();
  if (!supabase) return { ok: false as const, message: "Supabase is not configured." };
  return { ok: true as const, context, supabase };
}

async function readSealed(supabase: NonNullable<Awaited<ReturnType<typeof createServerSupabaseClient>>>, venueId: string) {
  const { data, error } = await supabase
    .from("live_tv_stremio" as never)
    .select("auth_key_sealed")
    .eq("venue_id", venueId)
    .maybeSingle();
  if (error) return { ok: false as const, message: migrationMessage(error.message) };
  const sealed = (data as { auth_key_sealed?: string } | null)?.auth_key_sealed ?? "";
  if (!sealed) return { ok: false as const, message: "Stremio isn't connected." };
  const secret = sealingSecret();
  if (!secret) return { ok: false as const, message: "Set CRON_SECRET, or the service role key, before using Stremio." };
  const authKey = openSecret(sealed, secret);
  if (!authKey) return { ok: false as const, message: "The saved Stremio session can't be read. Disconnect and sign in again." };
  return { ok: true as const, authKey };
}

async function addonMap(authKey: string) {
  const payload = await stremioRequest("addonCollectionGet", stremioAddonCollectionBody(authKey));
  return summarizeAddons(payload);
}

function revalidate() {
  revalidatePath("/audience");
  revalidatePath("/audience/tv");
  revalidatePath("/display/tv", "layout");
}

export async function connectStremioAction(input: unknown): Promise<Result> {
  const gateResult = await gate();
  if (!gateResult.ok) return gateResult;
  const parsed = z
    .object({
      email: z.string().trim().email().max(200),
      password: z.string().min(1).max(200),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, message: "Enter the Stremio email and password." };
  const secret = sealingSecret();
  if (!secret) return { ok: false, message: "Set CRON_SECRET, or the service role key, before connecting Stremio." };
  try {
    const payload = await stremioRequest("login", stremioLoginBody(parsed.data.email, parsed.data.password));
    const session = readAuthKey(payload);
    const record = stremioAccountRecord(session.email || parsed.data.email, session.authKey, secret);
    const { error } = await gateResult.supabase.from("live_tv_stremio" as never).upsert(
      {
        venue_id: gateResult.context.venue.id,
        auth_key_sealed: record.authKeySealed,
        email_hint: record.emailHint,
      } as never,
      { onConflict: "venue_id" },
    );
    if (error) return { ok: false, message: migrationMessage(error.message) };
    revalidate();
    return { ok: true, message: `Stremio connected for ${record.emailHint}.` };
  } catch (error) {
    return { ok: false, message: publicStremioError(error, parsed.data.password) };
  }
}

export async function disconnectStremioAction(): Promise<Result> {
  const gateResult = await gate();
  if (!gateResult.ok) return gateResult;
  const sealed = await readSealed(gateResult.supabase, gateResult.context.venue.id);
  if (sealed.ok) {
    try {
      await stremioRequest("logout", stremioLogoutBody(sealed.authKey));
    } catch {
      // The local key is still removed. Stremio's logout call is best-effort.
    }
  }
  void disconnectStremioAccount();
  const { error } = await gateResult.supabase
    .from("live_tv_stremio" as never)
    .delete()
    .eq("venue_id", gateResult.context.venue.id);
  if (error && !isMissingLiveTvRelation(error.message)) return { ok: false, message: migrationMessage(error.message) };
  await gateResult.supabase
    .from("live_tv_settings" as never)
    .update({ playing: false, external_title: null, external_stream_url: null } as never)
    .eq("venue_id", gateResult.context.venue.id);
  revalidate();
  return { ok: true, message: "Stremio disconnected." };
}

export async function listStremioAddonsAction(): Promise<
  { ok: true; addons: ReturnType<typeof summarizeAddons>["summaries"] } | { ok: false; message: string }
> {
  const gateResult = await gate();
  if (!gateResult.ok) return gateResult;
  const sealed = await readSealed(gateResult.supabase, gateResult.context.venue.id);
  if (!sealed.ok) return sealed;
  try {
    const { summaries } = await addonMap(sealed.authKey);
    return { ok: true, addons: summaries };
  } catch (error) {
    return { ok: false, message: publicStremioError(error, sealed.authKey) };
  }
}

export async function browseStremioCatalogAction(input: unknown): Promise<
  { ok: true; items: ReturnType<typeof readCatalogItems> } | { ok: false; message: string }
> {
  const gateResult = await gate();
  if (!gateResult.ok) return gateResult;
  const parsed = z
    .object({
      addonId: z.string().trim().min(1).max(120),
      catalogType: z.enum(["tv", "channel", "movie", "series"]),
      catalogId: z.string().trim().min(1).max(80),
      search: z.string().max(80).optional(),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, message: "Pick a catalog first." };
  const sealed = await readSealed(gateResult.supabase, gateResult.context.venue.id);
  if (!sealed.ok) return sealed;
  try {
    const { transports } = await addonMap(sealed.authKey);
    const transport = transports.get(parsed.data.addonId);
    if (!transport) return { ok: false, message: "That add-on isn't on this account." };
    const assessed = assessUrl(transport);
    if (!assessed.ok) return { ok: false, message: assessed.reason };
    const url = addonRequestUrl(transport, "catalog", parsed.data.catalogType, parsed.data.catalogId, parsed.data.search ?? "");
    const payload = await fetchAddonJson(url);
    return { ok: true, items: readCatalogItems(payload) };
  } catch (error) {
    return { ok: false, message: publicStremioError(error, sealed.authKey) };
  }
}

export async function stremioStreamsAction(input: unknown): Promise<
  { ok: true; streams: Array<StremioStreamChoice & { addonName: string; addonId: string }> } | { ok: false; message: string }
> {
  const gateResult = await gate();
  if (!gateResult.ok) return gateResult;
  const parsed = z
    .object({
      videoType: z.string().trim().min(1).max(40),
      videoId: z.string().trim().min(1).max(180),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, message: "Pick a title first." };
  const sealed = await readSealed(gateResult.supabase, gateResult.context.venue.id);
  if (!sealed.ok) return sealed;
  try {
    const { summaries, transports } = await addonMap(sealed.authKey);
    const streams: Array<StremioStreamChoice & { addonName: string; addonId: string }> = [];
    const deadline = Date.now() + 7000;
    for (const addon of summaries) {
      if (Date.now() > deadline) break;
      const transport = transports.get(addon.id);
      if (!transport) continue;
      if (!assessUrl(transport).ok) continue;
      try {
        const url = addonRequestUrl(transport, "stream", parsed.data.videoType, parsed.data.videoId);
        const payload = await fetchAddonJson(url);
        const result = payload && typeof payload === "object" ? (payload as { streams?: unknown }).streams : undefined;
        for (const choice of classifyStremioStreams(result)) {
          streams.push({ ...choice, addonName: addon.name, addonId: addon.id });
        }
      } catch {
        // One add-on failing doesn't hide streams from the others.
      }
    }
    return { ok: true, streams };
  } catch (error) {
    return { ok: false, message: publicStremioError(error, sealed.authKey) };
  }
}

export async function playStremioStreamAction(input: unknown): Promise<Result> {
  const gateResult = await gate();
  if (!gateResult.ok) return gateResult;
  const parsed = z
    .object({
      addonId: z.string().trim().min(1).max(120),
      videoType: z.string().trim().min(1).max(40),
      videoId: z.string().trim().min(1).max(180),
      fingerprint: z.string().trim().length(16),
      title: z.string().trim().min(1).max(200),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, message: "That stream can't be played." };
  const sealed = await readSealed(gateResult.supabase, gateResult.context.venue.id);
  if (!sealed.ok) return sealed;
  try {
    const { transports } = await addonMap(sealed.authKey);
    const transport = transports.get(parsed.data.addonId);
    if (!transport || !assessUrl(transport).ok) return { ok: false, message: "That add-on isn't available." };
    const url = addonRequestUrl(transport, "stream", parsed.data.videoType, parsed.data.videoId);
    const payload = await fetchAddonJson(url);
    const raw = payload && typeof payload === "object" ? (payload as { streams?: unknown }).streams : [];
    const streams = Array.isArray(raw) ? raw : [];
    let match: string | null = null;
    for (const stream of streams) {
      const choice = classifyStremioStreams([stream])[0];
      const direct = typeof (stream as { url?: unknown }).url === "string" ? (stream as { url: string }).url : "";
      if (!choice?.playable || choice.fingerprint !== parsed.data.fingerprint || !direct) continue;
      match = new URL(direct).toString();
      break;
    }
    if (!match) return { ok: false, message: "That stream isn't web-playable." };
    const { error } = await gateResult.supabase.from("live_tv_settings" as never).upsert(
      {
        venue_id: gateResult.context.venue.id,
        playing: true,
        selected_channel_id: null,
        external_title: parsed.data.title,
        external_stream_url: match,
      } as never,
      { onConflict: "venue_id" },
    );
    if (error) return { ok: false, message: migrationMessage(error.message) };
    revalidate();
    return { ok: true, message: `Playing ${parsed.data.title}.` };
  } catch (error) {
    return { ok: false, message: publicStremioError(error, sealed.authKey) };
  }
}
