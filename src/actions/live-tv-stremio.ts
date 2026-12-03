"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { authorizeLiveTv } from "@/lib/auth/permissions";
import { getStaffContext } from "@/lib/auth/staff";
import { getCronSecret, getServiceRoleKey } from "@/lib/env";
import { isMissingLiveTvRelation, liveTvMigrationMessage } from "@/lib/live-tv/admin-data";
import { LIVE_TV_STREMIO_SQL } from "@/lib/constants";
import { assessUrl } from "@/lib/live-tv/ssrf";
import { browseTargets, releaseYearLabel, toBrowseHit, type BrowseCatalog } from "@/lib/live-tv/stremio-browse";
import {
  addonResourceUrl,
  catalogRequestPath,
  readCatalogBehavior,
  readResources,
  resourceMatches,
  type AddonResource,
} from "@/lib/live-tv/stremio-protocol";
import {
  catalogPageSize,
  classifyStremioStream,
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

function revalidate() {
  revalidatePath("/audience");
  revalidatePath("/audience/tv");
  revalidatePath("/server/tv");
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

type PreparedAddon = {
  id: string;
  name: string;
  transport: string;
  resources: AddonResource[];
  catalogs: {
    type: string;
    id: string;
    name: string;
    genres: string[];
    searchRequired: boolean;
    searchSupported: boolean;
    genreSupported: boolean;
    skipSupported: boolean;
  }[];
};

async function mapPool<T>(items: T[], limit: number, task: (item: T) => Promise<void>) {
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      const item = items[index];
      if (item !== undefined) await task(item);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
}

async function prepareAddons(
  supabase: NonNullable<Awaited<ReturnType<typeof createServerSupabaseClient>>>,
  venueId: string,
  authKey: string,
  options: { refresh?: boolean } = {},
): Promise<PreparedAddon[]> {
  const payload = await stremioRequest("addonCollectionGet", stremioAddonCollectionBody(authKey));
  const { summaries, transports } = summarizeAddons(payload);
  const result = payload && typeof payload === "object" ? (payload as { result?: { addons?: unknown[] }; addons?: unknown[] }) : {};
  const rawAddons = result.result?.addons ?? result.addons ?? [];
  const embedded = new Map<string, Record<string, unknown>>();
  if (Array.isArray(rawAddons)) {
    for (const addon of rawAddons) {
      if (!addon || typeof addon !== "object") continue;
      const manifest = (addon as { manifest?: Record<string, unknown> }).manifest;
      const id = typeof manifest?.id === "string" ? manifest.id : "";
      if (id && manifest) embedded.set(id, manifest);
    }
  }
  const cached = await supabase
    .from("live_tv_stremio_manifests" as never)
    .select("addon_id, manifest, fetched_at")
    .eq("venue_id", venueId);
  const cache = new Map<string, Record<string, unknown>>();
  if (!options.refresh && !cached.error) {
    for (const row of (cached.data ?? []) as Array<{ addon_id: string; manifest: Record<string, unknown>; fetched_at: string }>) {
      if (Date.now() - Date.parse(row.fetched_at) < 6 * 60 * 60 * 1000) cache.set(row.addon_id, row.manifest);
    }
  }
  const manifests = new Map<string, Record<string, unknown>>(options.refresh ? [] : cache);
  await mapPool(summaries, 4, async (addon) => {
    if (!options.refresh && manifests.has(addon.id)) return;
    const transport = transports.get(addon.id);
    if (!transport || !assessUrl(transport).ok) return;
    try {
      const json = await fetchAddonJson(addonResourceUrl(transport, "/manifest.json"));
      const manifest = json && typeof json === "object" ? (json as Record<string, unknown>) : null;
      if (!manifest) return;
      manifests.set(addon.id, manifest);
      await supabase.from("live_tv_stremio_manifests" as never).upsert(
        { venue_id: venueId, addon_id: addon.id, manifest, fetched_at: new Date().toISOString() } as never,
        { onConflict: "venue_id,addon_id" },
      );
    } catch {
      const fallback = embedded.get(addon.id);
      if (fallback) manifests.set(addon.id, fallback);
    }
  });
  if (options.refresh) {
    const ids = summaries.map((addon) => addon.id).filter((id) => !id.includes(","));
    const stale = supabase.from("live_tv_stremio_manifests" as never).delete().eq("venue_id", venueId);
    if (ids.length > 0) await stale.not("addon_id", "in", `(${ids.map((id) => `"${id.replaceAll('"', "")}"`).join(",")})`);
    else await stale;
  }
  return summaries.flatMap((addon) => {
    const transport = transports.get(addon.id);
    const manifest = manifests.get(addon.id) ?? embedded.get(addon.id);
    if (!transport || !manifest) return [];
    const catalogs = (Array.isArray(manifest.catalogs) ? manifest.catalogs : [])
      .flatMap((catalog) => {
        if (!catalog || typeof catalog !== "object") return [];
        const row = catalog as { type?: unknown; id?: unknown; name?: unknown; extra?: unknown; extraRequired?: unknown; extraSupported?: unknown };
        const type = typeof row.type === "string" ? row.type : "";
        const id = typeof row.id === "string" ? row.id : "";
        if (!type || !id) return [];
        const behavior = readCatalogBehavior(row);
        const genre = behavior.extras.find((extra) => extra.name === "genre");
        return [{
          type,
          id,
          name: typeof row.name === "string" && row.name ? row.name : id,
          genres: genre?.options ?? [],
          searchRequired: behavior.extraRequired.includes("search"),
          searchSupported: behavior.extraSupported.includes("search"),
          genreSupported: behavior.extraSupported.includes("genre"),
          skipSupported: behavior.extraSupported.includes("skip") || behavior.extraSupported.length === 0,
        }];
      });
    return [{
      id: addon.id,
      name: typeof manifest.name === "string" && manifest.name ? manifest.name : addon.name,
      transport,
      resources: readResources(manifest.resources),
      catalogs,
    }];
  });
}

function publicAddon(addon: PreparedAddon) {
  return { id: addon.id, name: addon.name, catalogs: addon.catalogs };
}

export async function refreshStremioManifestsAction(): Promise<Result> {
  const gateResult = await gate();
  if (!gateResult.ok) return gateResult;
  const sealed = await readSealed(gateResult.supabase, gateResult.context.venue.id);
  if (!sealed.ok) return sealed;
  try {
    const addons = await prepareAddons(gateResult.supabase, gateResult.context.venue.id, sealed.authKey, { refresh: true });
    const catalogs = addons.reduce((count, addon) => count + addon.catalogs.length, 0);
    revalidate();
    return { ok: true, message: `Addon manifest refreshed. ${catalogs} catalogs replaced.` };
  } catch (error) {
    return { ok: false, message: publicStremioError(error, sealed.authKey) };
  }
}

export async function listStremioAddonsAction(): Promise<
  { ok: true; addons: ReturnType<typeof publicAddon>[] } | { ok: false; message: string }
> {
  const gateResult = await gate();
  if (!gateResult.ok) return gateResult;
  const sealed = await readSealed(gateResult.supabase, gateResult.context.venue.id);
  if (!sealed.ok) return sealed;
  try {
    const addons = await prepareAddons(gateResult.supabase, gateResult.context.venue.id, sealed.authKey);
    return { ok: true, addons: addons.map(publicAddon) };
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
      catalogType: z.string().trim().min(1).max(40),
      catalogId: z.string().trim().min(1).max(80),
      search: z.string().max(80).optional(),
      genre: z.string().max(80).optional(),
      skip: z.number().int().min(0).max(5000).optional(),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, message: "Pick a catalog first." };
  const sealed = await readSealed(gateResult.supabase, gateResult.context.venue.id);
  if (!sealed.ok) return sealed;
  try {
    const addons = await prepareAddons(gateResult.supabase, gateResult.context.venue.id, sealed.authKey);
    const addon = addons.find((item) => item.id === parsed.data.addonId);
    const catalog = addon?.catalogs.find((item) => item.type === parsed.data.catalogType && item.id === parsed.data.catalogId);
    if (!addon || !catalog || !assessUrl(addon.transport).ok) return { ok: false, message: "That catalog isn't on this account." };
    const path = catalogRequestPath(catalog.type, catalog.id, readCatalogBehavior({
      extraRequired: [
        ...(catalog.searchRequired ? ["search"] : []),
      ],
      extraSupported: [
        ...(catalog.searchSupported ? ["search"] : []),
        ...(catalog.genreSupported ? ["genre"] : []),
        ...(catalog.skipSupported ? ["skip"] : []),
      ],
    }), parsed.data);
    if (!path) return { ok: false, message: "This catalog needs a search before it can load." };
    const payload = await fetchAddonJson(addonResourceUrl(addon.transport, path));
    return { ok: true, items: readCatalogItems(payload) };
  } catch (error) {
    return { ok: false, message: publicStremioError(error, sealed.authKey) };
  }
}

const browseFiltersSchema = z.object({
  query: z.string().max(80).optional(),
  type: z.enum(["movie", "series", "tv", "events", ""]).optional(),
  addonId: z.string().max(120).optional(),
  catalogKey: z.string().max(130).optional(),
  genre: z.string().max(80).optional(),
  skip: z.number().int().min(0).max(5000).optional(),
});

function catalogsFrom(addons: PreparedAddon[]): BrowseCatalog[] {
  return addons.flatMap((addon) =>
    addon.catalogs.map((catalog) => ({
      addonId: addon.id,
      addonName: addon.name,
      type: catalog.type,
      id: catalog.id,
      name: catalog.name,
      genres: catalog.genres,
      searchRequired: catalog.searchRequired,
      searchSupported: catalog.searchSupported,
      genreSupported: catalog.genreSupported,
      skipSupported: catalog.skipSupported,
    })),
  );
}

async function mapPoolResults<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>) {
  const results = new Array<R>(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      const item = items[index];
      if (item !== undefined) results[index] = await task(item);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

export async function searchStremioTitlesAction(input: unknown): Promise<
  | { ok: true; items: ReturnType<typeof toBrowseHit>[]; canLoadMore: boolean; nextSkip: number }
  | { ok: false; message: string }
> {
  const gateResult = await gate();
  if (!gateResult.ok) return gateResult;
  const parsed = browseFiltersSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: "That search isn't valid." };
  const sealed = await readSealed(gateResult.supabase, gateResult.context.venue.id);
  if (!sealed.ok) return sealed;
  const filters = {
    query: parsed.data.query?.trim() ?? "",
    type: parsed.data.type ?? "",
    addonId: parsed.data.addonId ?? "",
    catalogKey: parsed.data.catalogKey ?? "",
    genre: parsed.data.genre?.trim() ?? "",
  };
  const skip = parsed.data.skip ?? 0;
  try {
    const addons = await prepareAddons(gateResult.supabase, gateResult.context.venue.id, sealed.authKey);
    const targets = browseTargets(catalogsFrom(addons), filters).slice(0, 12);
    if (targets.length === 0) return { ok: true, items: [], canLoadMore: false, nextSkip: skip };
    const deadline = Date.now() + 8000;
    const pages = await mapPoolResults(targets, 4, async (catalog) => {
      if (Date.now() > deadline) return { items: [], rawCount: 0, skipSupported: false, failed: false };
      const addon = addons.find((item) => item.id === catalog.addonId);
      if (!addon || !assessUrl(addon.transport).ok) return { items: [], rawCount: 0, skipSupported: false, failed: true };
      const path = catalogRequestPath(catalog.type, catalog.id, readCatalogBehavior({
        extraRequired: catalog.searchRequired ? ["search"] : [],
        extraSupported: [
          ...(catalog.searchSupported ? ["search"] : []),
          ...(catalog.genreSupported ? ["genre"] : []),
          ...(catalog.skipSupported ? ["skip"] : []),
        ],
      }), { search: filters.query, genre: filters.genre, skip });
      if (!path) return { items: [], rawCount: 0, skipSupported: false, failed: false };
      try {
        const payload = await fetchAddonJson(addonResourceUrl(addon.transport, path));
        const items = readCatalogItems(payload).map((item) =>
          toBrowseHit(item, {
            addonId: addon.id,
            addonName: addon.name,
            catalogId: catalog.id,
            catalogName: catalog.name,
          }),
        );
        return { items, rawCount: catalogPageSize(payload), skipSupported: catalog.skipSupported, failed: false };
      } catch {
        return { items: [], rawCount: 0, skipSupported: false, failed: true };
      }
    });
    const seen = new Set<string>();
    const items = pages.flatMap((page) => page?.items ?? []).filter((item) => {
      const key = `${item.type}:${item.id}`;
      if (!item.id || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (pages.length > 0 && pages.every((page) => page?.failed)) {
      return { ok: false, message: "Those catalogs didn't respond." };
    }
    const rawCount = pages.reduce((max, page) => Math.max(max, page?.rawCount ?? 0), 0);
    const canLoadMore = pages.some((page) => page?.skipSupported && page.rawCount > 0);
    return { ok: true, items, canLoadMore, nextSkip: skip + rawCount };
  } catch (error) {
    return { ok: false, message: publicStremioError(error, sealed.authKey) };
  }
}

export async function getStremioMetaAction(input: unknown) {
  const gateResult = await gate();
  if (!gateResult.ok) return gateResult;
  const parsed = z.object({
    addonId: z.string().trim().min(1).max(120),
    videoType: z.string().trim().min(1).max(40),
    videoId: z.string().trim().min(1).max(180),
  }).safeParse(input);
  if (!parsed.success) return { ok: false as const, message: "Pick a title first." };
  const sealed = await readSealed(gateResult.supabase, gateResult.context.venue.id);
  if (!sealed.ok) return sealed;
  try {
    const addons = await prepareAddons(gateResult.supabase, gateResult.context.venue.id, sealed.authKey);
    const addon = addons.find((item) => item.id === parsed.data.addonId && resourceMatches(item.resources, "meta", parsed.data.videoType, parsed.data.videoId));
    const target = addon ?? addons.find((item) => item.id === parsed.data.addonId);
    if (!target || !assessUrl(target.transport).ok) return { ok: false as const, message: "That title isn't available." };
    const payload = await fetchAddonJson(addonResourceUrl(target.transport, `/meta/${encodeURIComponent(parsed.data.videoType)}/${encodeURIComponent(parsed.data.videoId)}.json`));
    const meta = payload && typeof payload === "object" ? (payload as { meta?: Record<string, unknown> }).meta : null;
    if (!meta) return { ok: false as const, message: "That title has no details." };
    const videos = Array.isArray(meta.videos) ? meta.videos : [];
    return {
      ok: true as const,
      meta: {
        id: parsed.data.videoId,
        type: parsed.data.videoType,
        name: typeof meta.name === "string" ? meta.name : "Title",
        description: typeof meta.description === "string" ? meta.description.slice(0, 600) : null,
        year: releaseYearLabel(meta),
        posterUrl: typeof meta.poster === "string" && meta.poster.startsWith("https://") ? meta.poster : null,
        backgroundUrl: typeof meta.background === "string" && meta.background.startsWith("https://") ? meta.background : null,
        videos: videos.slice(0, 80).flatMap((video) => {
          if (!video || typeof video !== "object") return [];
          const row = video as { id?: unknown; title?: unknown; name?: unknown; season?: unknown; episode?: unknown; thumbnail?: unknown };
          const id = typeof row.id === "string" ? row.id : "";
          if (!id) return [];
          return [{
            id,
            title: typeof row.title === "string" ? row.title : typeof row.name === "string" ? row.name : id,
            season: typeof row.season === "number" ? row.season : null,
            episode: typeof row.episode === "number" ? row.episode : null,
            thumbnailUrl: typeof row.thumbnail === "string" && row.thumbnail.startsWith("https://") ? row.thumbnail : null,
          }];
        }),
      },
    };
  } catch (error) {
    return { ok: false as const, message: publicStremioError(error, sealed.authKey) };
  }
}

export async function stremioStreamsAction(input: unknown): Promise<
  { ok: true; streams: Array<StremioStreamChoice & { addonName: string; addonId: string; description: string }> } | { ok: false; message: string }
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
    const addons = await prepareAddons(gateResult.supabase, gateResult.context.venue.id, sealed.authKey);
    const settings = await gateResult.supabase
      .from("live_tv_settings" as never)
      .select("proxy_enabled")
      .eq("venue_id", gateResult.context.venue.id)
      .maybeSingle();
    const allowProxyHeaders = (settings.data as { proxy_enabled?: boolean } | null)?.proxy_enabled === true;
    const streams: Array<StremioStreamChoice & { addonName: string; addonId: string; description: string }> = [];
    const deadline = Date.now() + 8000;
    for (const addon of addons) {
      if (Date.now() > deadline) break;
      if (!resourceMatches(addon.resources, "stream", parsed.data.videoType, parsed.data.videoId)) continue;
      if (!assessUrl(addon.transport).ok) continue;
      try {
        const url = addonResourceUrl(addon.transport, `/stream/${encodeURIComponent(parsed.data.videoType)}/${encodeURIComponent(parsed.data.videoId)}.json`);
        const payload = await fetchAddonJson(url);
        const result = payload && typeof payload === "object" ? (payload as { streams?: unknown }).streams : undefined;
        const raw = Array.isArray(result) ? result : [];
        raw.forEach((stream) => {
          const choice = classifyStremioStream((stream ?? {}) as never, { allowProxyHeaders });
          const description = stream && typeof stream === "object" && typeof (stream as { description?: unknown }).description === "string"
            ? (stream as { description: string }).description.slice(0, 180)
            : "";
          streams.push({ ...choice, addonName: addon.name, addonId: addon.id, description });
        });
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
    const addons = await prepareAddons(gateResult.supabase, gateResult.context.venue.id, sealed.authKey);
    const addon = addons.find((item) => item.id === parsed.data.addonId);
    if (!addon || !assessUrl(addon.transport).ok) return { ok: false, message: "That add-on isn't available." };
    const settings = await gateResult.supabase
      .from("live_tv_settings" as never)
      .select("proxy_enabled")
      .eq("venue_id", gateResult.context.venue.id)
      .maybeSingle();
    const allowProxyHeaders = (settings.data as { proxy_enabled?: boolean } | null)?.proxy_enabled === true;
    const payload = await fetchAddonJson(addonResourceUrl(addon.transport, `/stream/${encodeURIComponent(parsed.data.videoType)}/${encodeURIComponent(parsed.data.videoId)}.json`));
    const raw = payload && typeof payload === "object" ? (payload as { streams?: unknown }).streams : [];
    const streams = Array.isArray(raw) ? raw : [];
    let match: { url: string | null; youtubeId: string | null; kind: "hls" | "file" | "youtube"; headers: Record<string, string> } | null = null;
    for (const stream of streams) {
      const row = (stream ?? {}) as { url?: unknown; ytId?: unknown; behaviorHints?: { proxyHeaders?: { request?: Record<string, unknown> } } };
      const choice = classifyStremioStream(row, { allowProxyHeaders });
      if (!choice.playable || choice.fingerprint !== parsed.data.fingerprint || !choice.kind) continue;
      const headers: Record<string, string> = {};
      const requestHeaders = row.behaviorHints?.proxyHeaders?.request ?? {};
      for (const [key, value] of Object.entries(requestHeaders)) {
        if (typeof value === "string") headers[key] = value;
      }
      match = {
        url: choice.kind === "youtube" ? null : typeof row.url === "string" ? new URL(row.url).toString() : null,
        youtubeId: choice.kind === "youtube" && typeof row.ytId === "string" ? row.ytId : null,
        kind: choice.kind,
        headers,
      };
      break;
    }
    if (!match || (match.kind !== "youtube" && !match.url)) return { ok: false, message: "That stream isn't web-playable." };
    const subtitles: { url: string; lang: string; label: string }[] = [];
    for (const source of addons) {
      if (subtitles.length >= 6) break;
      if (!resourceMatches(source.resources, "subtitles", parsed.data.videoType, parsed.data.videoId)) continue;
      if (!assessUrl(source.transport).ok) continue;
      try {
        const subsPayload = await fetchAddonJson(addonResourceUrl(source.transport, `/subtitles/${encodeURIComponent(parsed.data.videoType)}/${encodeURIComponent(parsed.data.videoId)}.json`));
        const list = subsPayload && typeof subsPayload === "object" ? (subsPayload as { subtitles?: unknown }).subtitles : [];
        if (!Array.isArray(list)) continue;
        for (const cue of list) {
          if (!cue || typeof cue !== "object" || subtitles.length >= 6) continue;
          const row = cue as { url?: unknown; lang?: unknown; id?: unknown };
          if (typeof row.url !== "string" || !row.url.startsWith("https://")) continue;
          subtitles.push({
            url: row.url,
            lang: typeof row.lang === "string" ? row.lang.slice(0, 12) : "en",
            label: typeof row.id === "string" ? row.id.slice(0, 40) : typeof row.lang === "string" ? row.lang : "Subtitles",
          });
        }
      } catch {
        // Subtitles are optional.
      }
    }
    const { error } = await gateResult.supabase.from("live_tv_settings" as never).upsert(
      {
        venue_id: gateResult.context.venue.id,
        playing: true,
        selected_channel_id: null,
        external_title: parsed.data.title,
        external_stream_url: match.url,
        external_kind: match.kind,
        external_youtube_id: match.youtubeId,
        external_headers: Object.keys(match.headers).length ? match.headers : null,
        external_subtitles: subtitles,
      } as never,
      { onConflict: "venue_id" },
    );
    if (error) return { ok: false, message: migrationMessage(error.message) };
    revalidate();
    return { ok: true, message: `Playing ${parsed.data.title} on the wall.` };
  } catch (error) {
    return { ok: false, message: publicStremioError(error, sealed.authKey) };
  }
}
