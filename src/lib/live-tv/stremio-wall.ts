import type { SupabaseClient } from "@supabase/supabase-js";
import { getCronSecret, getServiceRoleKey } from "@/lib/env";
import { assessUrl } from "@/lib/live-tv/ssrf";
import {
  browseTargets,
  catalogTypeLabel,
  releaseYearLabel,
  toBrowseHit,
  type BrowseCatalog,
  type BrowseType,
} from "@/lib/live-tv/stremio-browse";
import {
  addonResourceUrl,
  catalogRequestPath,
  readCatalogBehavior,
  readResources,
  resourceMatches,
} from "@/lib/live-tv/stremio-protocol";
import {
  classifyStremioStream,
  fetchAddonJson,
  openSecret,
  publicStremioError,
  readCatalogItems,
  stremioAddonCollectionBody,
  stremioRequest,
  summarizeAddons,
} from "@/lib/live-tv/stremio";

type Client = SupabaseClient;

type Prepared = {
  id: string;
  name: string;
  transport: string;
  resources: ReturnType<typeof readResources>;
  catalogs: BrowseCatalog[];
};

export type WallStreamChoice = {
  fingerprint: string;
  playable: boolean;
  label: string;
  kind: "hls" | "file" | "youtube" | null;
  reason: string | null;
  addonId: string;
  addonName: string;
  description: string;
};

const SECRET_FIELDS = ["url", "transport", "authKey", "password", "sourceUrl", "external_stream_url"];

export function wallStreamChoice(choice: WallStreamChoice): WallStreamChoice {
  const copy = { ...choice };
  for (const field of SECRET_FIELDS) {
    if (field in (copy as unknown as Record<string, unknown>)) {
      delete (copy as unknown as Record<string, unknown>)[field];
    }
  }
  return copy;
}

async function venueAuthKey(client: Client, venueId: string) {
  const { data, error } = await client
    .from("live_tv_stremio" as never)
    .select("auth_key_sealed")
    .eq("venue_id", venueId)
    .maybeSingle();
  if (error) return { ok: false as const, message: "Movies and shows are not available yet." };
  const sealed = (data as { auth_key_sealed?: string } | null)?.auth_key_sealed ?? "";
  if (!sealed) return { ok: false as const, message: "Movies and shows need the owner to connect Stremio once. Live channels still work." };
  const secret = getCronSecret() || getServiceRoleKey();
  if (!secret) return { ok: false as const, message: "Movies and shows are not available yet." };
  const authKey = openSecret(sealed, secret);
  if (!authKey) return { ok: false as const, message: "Movies and shows are not available yet." };
  return { ok: true as const, authKey };
}

async function prepare(client: Client, venueId: string, authKey: string): Promise<Prepared[]> {
  const payload = await stremioRequest("addonCollectionGet", stremioAddonCollectionBody(authKey));
  const { summaries, transports } = summarizeAddons(payload);
  const cached = await client
    .from("live_tv_stremio_manifests" as never)
    .select("addon_id, manifest, fetched_at")
    .eq("venue_id", venueId);
  const manifests = new Map<string, Record<string, unknown>>();
  if (!cached.error) {
    for (const row of (cached.data ?? []) as Array<{ addon_id: string; manifest: Record<string, unknown>; fetched_at: string }>) {
      if (Date.now() - Date.parse(row.fetched_at) < 6 * 60 * 60 * 1000) manifests.set(row.addon_id, row.manifest);
    }
  }
  for (const addon of summaries) {
    if (manifests.has(addon.id)) continue;
    const transport = transports.get(addon.id);
    if (!transport || !assessUrl(transport).ok) continue;
    try {
      const json = await fetchAddonJson(addonResourceUrl(transport, "/manifest.json"));
      const manifest = json && typeof json === "object" ? (json as Record<string, unknown>) : null;
      if (!manifest) continue;
      manifests.set(addon.id, manifest);
      await client.from("live_tv_stremio_manifests" as never).upsert(
        { venue_id: venueId, addon_id: addon.id, manifest, fetched_at: new Date().toISOString() } as never,
        { onConflict: "venue_id,addon_id" },
      );
    } catch {
      // A missing manifest hides that add-on. The others still load.
    }
  }
  return summaries.flatMap((addon) => {
    const transport = transports.get(addon.id);
    const manifest = manifests.get(addon.id);
    if (!transport || !manifest) return [];
    const catalogs = (Array.isArray(manifest.catalogs) ? manifest.catalogs : []).flatMap((catalog) => {
      if (!catalog || typeof catalog !== "object") return [];
      const row = catalog as { type?: unknown; id?: unknown; name?: unknown; extra?: unknown; extraRequired?: unknown; extraSupported?: unknown };
      const type = typeof row.type === "string" ? row.type : "";
      const id = typeof row.id === "string" ? row.id : "";
      if (!type || !id) return [];
      const behavior = readCatalogBehavior(row);
      const genre = behavior.extras.find((extra) => extra.name === "genre");
      return [{
        addonId: addon.id,
        addonName: typeof manifest.name === "string" && manifest.name ? manifest.name : addon.name,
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

export async function wallCatalogs(client: Client, venueId: string, type: "movie" | "series") {
  const auth = await venueAuthKey(client, venueId);
  if (!auth.ok) return auth;
  try {
    const addons = await prepare(client, venueId, auth.authKey);
    const catalogs = addons.flatMap((addon) => addon.catalogs).filter((catalog) => catalog.type === type);
    return {
      ok: true as const,
      catalogs: catalogs.map((catalog) => ({
        addonId: catalog.addonId,
        addonName: catalog.addonName,
        type: catalog.type,
        id: catalog.id,
        name: catalog.name,
        genres: catalog.genres,
        searchRequired: catalog.searchRequired,
        searchSupported: catalog.searchSupported,
        genreSupported: catalog.genreSupported,
        skipSupported: catalog.skipSupported,
      })),
    };
  } catch (error) {
    return { ok: false as const, message: publicStremioError(error, auth.authKey) };
  }
}

export async function wallSearch(
  client: Client,
  venueId: string,
  filters: { type: BrowseType; query: string; addonId: string; catalogKey: string; genre: string },
) {
  const auth = await venueAuthKey(client, venueId);
  if (!auth.ok) return auth;
  try {
    const addons = await prepare(client, venueId, auth.authKey);
    const catalogs = addons.flatMap((addon) => addon.catalogs);
    const targets = browseTargets(catalogs, { ...filters, type: filters.type }).slice(0, 8);
    const items = [];
    for (const catalog of targets) {
      const addon = addons.find((item) => item.id === catalog.addonId);
      if (!addon || !assessUrl(addon.transport).ok) continue;
      const path = catalogRequestPath(catalog.type, catalog.id, readCatalogBehavior({
        extraRequired: catalog.searchRequired ? ["search"] : [],
        extraSupported: [
          ...(catalog.searchSupported ? ["search"] : []),
          ...(catalog.genreSupported ? ["genre"] : []),
          ...(catalog.skipSupported ? ["skip"] : []),
        ],
      }), { search: filters.query, genre: filters.genre });
      if (!path) continue;
      try {
        const payload = await fetchAddonJson(addonResourceUrl(addon.transport, path));
        items.push(...readCatalogItems(payload).map((item) => toBrowseHit(item, {
          addonId: addon.id,
          addonName: addon.name,
          catalogId: catalog.id,
          catalogName: catalog.name,
        })));
      } catch {
        // One catalog failing leaves the others.
      }
    }
    return { ok: true as const, items, typeLabel: catalogTypeLabel(filters.type) };
  } catch (error) {
    return { ok: false as const, message: publicStremioError(error, auth.authKey) };
  }
}

export async function wallMeta(client: Client, venueId: string, addonId: string, videoType: string, videoId: string) {
  const auth = await venueAuthKey(client, venueId);
  if (!auth.ok) return auth;
  try {
    const addons = await prepare(client, venueId, auth.authKey);
    const addon = addons.find((item) => item.id === addonId);
    if (!addon || !assessUrl(addon.transport).ok) return { ok: false as const, message: "That title isn't available." };
    const payload = await fetchAddonJson(addonResourceUrl(addon.transport, `/meta/${encodeURIComponent(videoType)}/${encodeURIComponent(videoId)}.json`));
    const meta = payload && typeof payload === "object" ? (payload as { meta?: Record<string, unknown> }).meta : null;
    if (!meta) return { ok: false as const, message: "That title has no details." };
    const videos = Array.isArray(meta.videos) ? meta.videos : [];
    return {
      ok: true as const,
      meta: {
        name: typeof meta.name === "string" ? meta.name : "Title",
        description: typeof meta.description === "string" ? meta.description.slice(0, 400) : null,
        year: releaseYearLabel(meta),
        posterUrl: typeof meta.poster === "string" && meta.poster.startsWith("https://") ? meta.poster : null,
        videos: videos.slice(0, 80).flatMap((video) => {
          if (!video || typeof video !== "object") return [];
          const row = video as { id?: unknown; title?: unknown; name?: unknown; season?: unknown; episode?: unknown };
          const id = typeof row.id === "string" ? row.id : "";
          if (!id) return [];
          return [{
            id,
            title: typeof row.title === "string" ? row.title : typeof row.name === "string" ? row.name : id,
            season: typeof row.season === "number" ? row.season : null,
            episode: typeof row.episode === "number" ? row.episode : null,
          }];
        }),
      },
    };
  } catch (error) {
    return { ok: false as const, message: publicStremioError(error, auth.authKey) };
  }
}

export async function wallStreams(client: Client, venueId: string, videoType: string, videoId: string) {
  const auth = await venueAuthKey(client, venueId);
  if (!auth.ok) return auth;
  try {
    const addons = await prepare(client, venueId, auth.authKey);
    const settings = await client.from("live_tv_settings" as never).select("proxy_enabled").eq("venue_id", venueId).maybeSingle();
    const allowProxyHeaders = (settings.data as { proxy_enabled?: boolean } | null)?.proxy_enabled === true;
    const streams: WallStreamChoice[] = [];
    for (const addon of addons) {
      if (!resourceMatches(addon.resources, "stream", videoType, videoId)) continue;
      if (!assessUrl(addon.transport).ok) continue;
      try {
        const payload = await fetchAddonJson(addonResourceUrl(addon.transport, `/stream/${encodeURIComponent(videoType)}/${encodeURIComponent(videoId)}.json`));
        const raw = payload && typeof payload === "object" && Array.isArray((payload as { streams?: unknown }).streams)
          ? (payload as { streams: unknown[] }).streams
          : [];
        for (const stream of raw) {
          const choice = classifyStremioStream((stream ?? {}) as never, { allowProxyHeaders });
          const description = stream && typeof stream === "object" && typeof (stream as { description?: unknown }).description === "string"
            ? (stream as { description: string }).description.slice(0, 160)
            : "";
          streams.push(wallStreamChoice({
            fingerprint: choice.fingerprint,
            playable: choice.playable,
            label: choice.label,
            kind: choice.kind,
            reason: choice.reason,
            addonId: addon.id,
            addonName: addon.name,
            description,
          }));
        }
      } catch {
        // One add-on failing leaves the others.
      }
    }
    return { ok: true as const, streams };
  } catch (error) {
    return { ok: false as const, message: publicStremioError(error, auth.authKey) };
  }
}

export async function wallPlay(
  client: Client,
  venueId: string,
  input: { addonId: string; videoType: string; videoId: string; fingerprint: string; title: string },
) {
  const auth = await venueAuthKey(client, venueId);
  if (!auth.ok) return auth;
  try {
    const addons = await prepare(client, venueId, auth.authKey);
    const addon = addons.find((item) => item.id === input.addonId);
    if (!addon || !assessUrl(addon.transport).ok) return { ok: false as const, message: "That title isn't available." };
    const settings = await client.from("live_tv_settings" as never).select("proxy_enabled").eq("venue_id", venueId).maybeSingle();
    const allowProxyHeaders = (settings.data as { proxy_enabled?: boolean } | null)?.proxy_enabled === true;
    const payload = await fetchAddonJson(addonResourceUrl(addon.transport, `/stream/${encodeURIComponent(input.videoType)}/${encodeURIComponent(input.videoId)}.json`));
    const raw = payload && typeof payload === "object" && Array.isArray((payload as { streams?: unknown }).streams)
      ? (payload as { streams: unknown[] }).streams
      : [];
    let match: { url: string | null; youtubeId: string | null; kind: "hls" | "file" | "youtube"; headers: Record<string, string> } | null = null;
    for (const stream of raw) {
      const row = (stream ?? {}) as { url?: unknown; ytId?: unknown; behaviorHints?: { proxyHeaders?: { request?: Record<string, unknown> } } };
      const choice = classifyStremioStream(row, { allowProxyHeaders });
      if (!choice.playable || choice.fingerprint !== input.fingerprint || !choice.kind) continue;
      const headers: Record<string, string> = {};
      for (const [key, value] of Object.entries(row.behaviorHints?.proxyHeaders?.request ?? {})) {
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
    if (!match || (match.kind !== "youtube" && !match.url)) return { ok: false as const, message: "That stream can't play on the wall." };
    const { error } = await client.from("live_tv_settings" as never).upsert(
      {
        venue_id: venueId,
        playing: true,
        selected_channel_id: null,
        external_title: input.title,
        external_stream_url: match.url,
        external_kind: match.kind,
        external_youtube_id: match.youtubeId,
        external_headers: Object.keys(match.headers).length ? match.headers : null,
        external_subtitles: [],
      } as never,
      { onConflict: "venue_id" },
    );
    if (error) return { ok: false as const, message: "That title could not be sent to the wall." };
    return { ok: true as const, message: `Playing ${input.title} on the wall.` };
  } catch (error) {
    return { ok: false as const, message: publicStremioError(error, auth.authKey) };
  }
}
