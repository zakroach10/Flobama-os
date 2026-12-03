import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getCronSecret, getServiceRoleKey } from "@/lib/env";
import { LIVE_TV_FLIX_SQL } from "@/lib/constants";
import { parseXmltvStream } from "@/lib/live-tv/epg";
import { channelNameKey } from "@/lib/live-tv/lineup";
import { chunkItems, generateM3uChannels, iterateByteLines, iterateTextLines } from "@/lib/live-tv/m3u";
import { assessBrowserPlayback } from "@/lib/live-tv/playback";
import { sanitizeErrorMessage } from "@/lib/live-tv/secrets";
import { openSecret } from "@/lib/live-tv/stremio";
import { fetchFlixResource, isFlixLiveHost } from "@/lib/live-tv/flix";
import { readFlixLock, recordFlixLock } from "@/lib/live-tv/flix-guard";
import { lockoutStatus } from "@/lib/live-tv/lockout";
import { assessUrl, capStream, SafeFetchError } from "@/lib/live-tv/ssrf";
import { normalizeXtreamServer, xtreamEpgUrl, xtreamLiveM3uUrl } from "@/lib/live-tv/xtream";

type Client = SupabaseClient;

const CHANNEL_BATCH = 250;
const PLAYLIST_MAX_BYTES = 32 * 1024 * 1024;
const EPG_MAX_BYTES = 80 * 1024 * 1024;
const LOCK_MS = 120_000;
const STALE_MS = 20 * 60 * 1000;

type PlaylistRow = {
  id: string;
  venue_id: string;
  source_url: string | null;
  source_text: string | null;
  epg_url: string | null;
  source_kind: "m3u" | "xtream";
  xtream_server_sealed: string | null;
  xtream_username_sealed: string | null;
  xtream_password_sealed: string | null;
  refresh_generation: number;
  pending_generation: number | null;
  pending_started_at: string | null;
  pending_token: string | null;
  epg_pending: boolean;
  last_refreshed_at: string | null;
};

type XtreamFetch = { m3u: string; epg: string; base: string };

export type RefreshOutcome =
  | { ok: true; done: true; message: string; channelCount: number }
  | { ok: true; done: false; busy?: boolean; resumeToken: string; message: string; channelCount: number }
  | { ok: false; message: string };

function newToken() {
  return randomBytes(18).toString("base64url");
}

async function readPlaylist(client: Client, playlistId: string): Promise<PlaylistRow | null> {
  const { data, error } = await client
    .from("live_tv_playlists" as never)
    .select(
      "id, venue_id, source_url, source_text, epg_url, refresh_generation, pending_generation, pending_started_at, pending_token, epg_pending, last_refreshed_at",
    )
    .eq("id", playlistId)
    .maybeSingle();
  if (error) throw new Error("The playlist could not be read.");
  if (!data) return null;
  const row = data as Omit<PlaylistRow, "source_kind" | "xtream_server_sealed" | "xtream_username_sealed" | "xtream_password_sealed">;
  const extra = await client
    .from("live_tv_playlists" as never)
    .select("source_kind, xtream_server_sealed, xtream_username_sealed, xtream_password_sealed")
    .eq("id", playlistId)
    .maybeSingle();
  if (extra.error) {
    if (/source_kind|xtream_/i.test(extra.error.message)) {
      return { ...row, source_kind: "m3u", xtream_server_sealed: null, xtream_username_sealed: null, xtream_password_sealed: null };
    }
    throw new Error("The playlist could not be read.");
  }
  const sealed = (extra.data ?? {}) as {
    source_kind?: string;
    xtream_server_sealed?: string | null;
    xtream_username_sealed?: string | null;
    xtream_password_sealed?: string | null;
  };
  return {
    ...row,
    source_kind: sealed.source_kind === "xtream" ? "xtream" : "m3u",
    xtream_server_sealed: sealed.xtream_server_sealed ?? null,
    xtream_username_sealed: sealed.xtream_username_sealed ?? null,
    xtream_password_sealed: sealed.xtream_password_sealed ?? null,
  };
}

function openXtream(playlist: PlaylistRow): XtreamFetch | null {
  if (playlist.source_kind !== "xtream") return null;
  const secret = getCronSecret() || getServiceRoleKey();
  if (!secret) throw new Error("Set CRON_SECRET, or the service role key, before refreshing an Xtream playlist.");
  const server = openSecret(playlist.xtream_server_sealed ?? "", secret);
  const username = openSecret(playlist.xtream_username_sealed ?? "", secret);
  const password = openSecret(playlist.xtream_password_sealed ?? "", secret);
  if (!server || !username || !password) {
    throw new Error(`The Xtream login could not be read. Save it again after applying ${LIVE_TV_FLIX_SQL}.`);
  }
  const normalized = normalizeXtreamServer(server);
  if (!normalized.ok) throw new Error(normalized.message);
  return {
    m3u: xtreamLiveM3uUrl(normalized.server, username, password),
    epg: xtreamEpgUrl(normalized.server, username, password),
    base: normalized.server,
  };
}

async function maxSort(client: Client, venueId: string) {
  const { data, error } = await client
    .from("live_tv_channels" as never)
    .select("sort_order")
    .eq("venue_id", venueId)
    .order("sort_order", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("The channel list could not be read.");
  const row = data as { sort_order?: number } | null;
  return typeof row?.sort_order === "number" ? row.sort_order : -1;
}

async function loadExisting(client: Client, playlistId: string) {
  const map = new Map<string, { sortOrder: number; favorite: boolean; generation: number }>();
  const page = 1000;
  for (let from = 0; ; from += page) {
    const { data, error } = await client
      .from("live_tv_channels" as never)
      .select("source_key, sort_order, favorite, refresh_generation")
      .eq("playlist_id", playlistId)
      .range(from, from + page - 1);
    if (error) throw new Error("The channel list could not be read.");
    const rows = (data ?? []) as Array<{
      source_key: string;
      sort_order: number;
      favorite: boolean;
      refresh_generation: number;
    }>;
    for (const row of rows) {
      map.set(row.source_key, {
        sortOrder: row.sort_order,
        favorite: row.favorite,
        generation: row.refresh_generation,
      });
    }
    if (rows.length < page) break;
  }
  return map;
}

async function countGeneration(client: Client, playlistId: string, generation: number) {
  const { count, error } = await client
    .from("live_tv_channels" as never)
    .select("id", { count: "exact", head: true })
    .eq("playlist_id", playlistId)
    .eq("refresh_generation", generation);
  if (error) return 0;
  return count ?? 0;
}

function withoutLineupColumns(row: Record<string, unknown>) {
  const copy = { ...row };
  delete copy.name_key;
  delete copy.playback_code;
  return copy;
}

async function importChannels(
  client: Client,
  playlist: PlaylistRow,
  pendingGeneration: number,
  deadline: number,
  fetched: XtreamFetch | null,
): Promise<"complete" | "partial"> {
  const existing = await loadExisting(client, playlist.id);
  let nextSort = (await maxSort(client, playlist.venue_id)) + 1;
  const batch: Record<string, unknown>[] = [];

  let lineupColumns = true;
  async function flush() {
    if (batch.length === 0) return;
    const rows = batch.splice(0, batch.length);
    const payload = lineupColumns ? rows : rows.map(withoutLineupColumns);
    const { error } = await client.from("live_tv_channels" as never).upsert(payload as never, {
      onConflict: "playlist_id,source_key",
    });
    if (error && lineupColumns && /name_key|playback_code/i.test(error.message)) {
      lineupColumns = false;
      const retry = await client.from("live_tv_channels" as never).upsert(rows.map(withoutLineupColumns) as never, {
        onConflict: "playlist_id,source_key",
      });
      if (retry.error) throw new Error("A channel batch could not be saved.");
      return;
    }
    if (error) throw new Error("A channel batch could not be saved.");
  }

  let lines: AsyncIterable<string>;
  let baseUrl: string | null;
  if (fetched) {
    const response = await fetchFlixResource(fetched.m3u, Math.max(3000, deadline - Date.now()));
    lines = iterateByteLines(capStream(response.stream, PLAYLIST_MAX_BYTES));
    baseUrl = fetched.base;
  } else if (playlist.source_url) {
    const response = await fetchFlixResource(playlist.source_url, Math.max(3000, deadline - Date.now()));
    lines = iterateByteLines(capStream(response.stream, PLAYLIST_MAX_BYTES));
    playlist = { ...playlist, source_url: response.finalUrl };
    baseUrl = playlist.source_url;
  } else if (playlist.source_text) {
    lines = iterateTextLines(playlist.source_text);
    baseUrl = null;
  } else {
    throw new Error("This playlist has no link or pasted text.");
  }
  for await (const channel of generateM3uChannels(lines, baseUrl)) {
    const prev = existing.get(channel.sourceKey);
    if (prev?.generation === pendingGeneration) continue;
    const sortOrder = prev?.sortOrder ?? nextSort++;
    const favorite = prev?.favorite ?? false;
    existing.set(channel.sourceKey, { sortOrder, favorite, generation: pendingGeneration });
    batch.push({
      venue_id: playlist.venue_id,
      playlist_id: playlist.id,
      name: channel.name,
      group_title: channel.groupTitle,
      tvg_logo: channel.tvgLogo,
      tvg_id: channel.tvgId,
      stream_url: channel.streamUrl,
      source_key: channel.sourceKey,
      sort_order: sortOrder,
      favorite,
      refresh_generation: pendingGeneration,
      name_key: channelNameKey(channel.name),
      playback_code: assessBrowserPlayback(channel.streamUrl),
    });
    if (batch.length >= CHANNEL_BATCH) {
      await flush();
      if (Date.now() >= deadline) return "partial";
    }
  }
  await flush();
  return "complete";
}

async function importEpg(client: Client, playlist: PlaylistRow, now: Date, deadline: number) {
  if (!playlist.epg_url) return;
  const assessed = assessUrl(playlist.epg_url);
  if (!assessed.ok) throw new Error(assessed.reason);
  const response = await fetchFlixResource(playlist.epg_url, Math.max(3000, deadline - Date.now()));
  const hinted = /\.gz($|\?)/i.test(assessed.url.pathname) || /gzip/i.test(response.contentType);
  const programmes = await parseXmltvStream(capStream(response.stream, EPG_MAX_BYTES), now, hinted);
  if (programmes.length === 0) throw new Error("The guide did not include current programmes.");
  const stamp = now.toISOString();
  for (const rows of chunkItems(programmes, 400)) {
    const { error } = await client.from("live_tv_epg" as never).upsert(
      rows.map((row) => ({
        playlist_id: playlist.id,
        tvg_id: row.tvgId,
        now_title: row.nowTitle,
        now_start: row.nowStart,
        now_stop: row.nowStop,
        next_title: row.nextTitle,
        next_start: row.nextStart,
        next_stop: row.nextStop,
        updated_at: stamp,
      })) as never,
      { onConflict: "playlist_id,tvg_id" },
    );
    if (error) throw new Error("The guide could not be saved.");
  }
  const { error } = await client
    .from("live_tv_epg" as never)
    .delete()
    .eq("playlist_id", playlist.id)
    .lt("updated_at", stamp);
  if (error) throw new Error("The guide could not be saved.");
  await client
    .from("live_tv_playlists" as never)
    .update({ last_epg_at: stamp, last_epg_error: null, epg_pending: false } as never)
    .eq("id", playlist.id);
}

async function clearPending(client: Client, playlist: PlaylistRow) {
  if (playlist.pending_generation != null) {
    await client
      .from("live_tv_channels" as never)
      .delete()
      .eq("playlist_id", playlist.id)
      .eq("refresh_generation", playlist.pending_generation);
  }
  await client
    .from("live_tv_playlists" as never)
    .update({
      pending_generation: null,
      pending_started_at: null,
      pending_token: null,
      pending_channels_done: false,
      epg_pending: false,
    } as never)
    .eq("id", playlist.id);
}

async function finalizeChannels(client: Client, playlist: PlaylistRow, pendingGeneration: number, epgPending: boolean, token: string) {
  const channelCount = await countGeneration(client, playlist.id, pendingGeneration);
  const { error } = await client
    .from("live_tv_playlists" as never)
    .update({
      refresh_generation: pendingGeneration,
      pending_generation: null,
      pending_started_at: epgPending ? new Date().toISOString() : null,
      pending_token: epgPending ? token : null,
      pending_channels_done: false,
      epg_pending: epgPending,
      last_refreshed_at: new Date().toISOString(),
      last_error: null,
      last_channel_count: channelCount,
    } as never)
    .eq("id", playlist.id);
  if (error) throw new Error("The channel list could not be published.");
  await client
    .from("live_tv_channels" as never)
    .delete()
    .eq("playlist_id", playlist.id)
    .neq("refresh_generation", pendingGeneration);

  const { data } = await client
    .from("live_tv_settings" as never)
    .select("playing, selected_channel_id, external_stream_url")
    .eq("venue_id", playlist.venue_id)
    .maybeSingle();
  const settings = data as {
    playing?: boolean;
    selected_channel_id?: string | null;
    external_stream_url?: string | null;
  } | null;
  if (settings?.playing && !settings.selected_channel_id && !settings.external_stream_url) {
    await client
      .from("live_tv_settings" as never)
      .update({ playing: false } as never)
      .eq("venue_id", playlist.venue_id);
  }
  return channelCount;
}

function partial(token: string, channelCount: number, message: string): RefreshOutcome {
  return { ok: true, done: false, resumeToken: token, message, channelCount };
}

export async function refreshLiveTvPlaylist(
  client: Client,
  playlistId: string,
  options: { budgetMs: number; resumeToken?: string | null; now?: Date },
): Promise<RefreshOutcome> {
  const now = options.now ?? new Date();
  const deadline = Date.now() + Math.max(1000, options.budgetMs);
  let playlist: PlaylistRow | null;
  try {
    playlist = await readPlaylist(client, playlistId);
  } catch (error) {
    return { ok: false, message: sanitizeErrorMessage(error) };
  }
  if (!playlist) return { ok: false, message: "Playlist not found." };
  const lock = await readFlixLock(client, playlist.venue_id, now.getTime());
  if (lock) return { ok: false, message: lockoutStatus(lock.untilMs) };

  const started = playlist.pending_started_at ? Date.parse(playlist.pending_started_at) : 0;
  const age = started ? Date.now() - started : Number.POSITIVE_INFINITY;
  const fresh = age < LOCK_MS;
  const stale = age > STALE_MS;
  const resume = Boolean(options.resumeToken && options.resumeToken === playlist.pending_token);

  if ((playlist.pending_generation != null || playlist.epg_pending) && fresh && !resume) {
    return { ok: true, done: false, busy: true, resumeToken: "", message: "A refresh is already running.", channelCount: 0 };
  }

  try {
    if (playlist.epg_pending && playlist.pending_generation == null && resume && !stale) {
      const channelCount = await countGeneration(client, playlist.id, playlist.refresh_generation);
      try {
        const resumed = openXtream(playlist);
        await importEpg(client, { ...playlist, epg_url: playlist.epg_url ?? resumed?.epg ?? null }, now, deadline);
        await client
          .from("live_tv_playlists" as never)
          .update({ pending_token: null, pending_started_at: null, epg_pending: false } as never)
          .eq("id", playlist.id);
        return { ok: true, done: true, message: "Playlist and guide refreshed.", channelCount };
      } catch (error) {
        if (error instanceof SafeFetchError && (error.status === 403 || error.status === 429)) throw error;
        const message = sanitizeErrorMessage(error, "The guide is unavailable.");
        await client
          .from("live_tv_playlists" as never)
          .update({
            last_epg_error: message.slice(0, 300),
            epg_pending: false,
            pending_token: null,
            pending_started_at: null,
          } as never)
          .eq("id", playlist.id);
        return { ok: true, done: true, message: `Channels saved. ${message}`, channelCount };
      }
    }

    const starting = playlist.pending_generation == null || stale || !resume;
    const token = starting ? newToken() : (playlist.pending_token ?? newToken());
    const pendingGeneration = starting ? playlist.refresh_generation + 1 : (playlist.pending_generation ?? playlist.refresh_generation + 1);

    let fetched: XtreamFetch | null = null;
    try {
      fetched = openXtream(playlist);
    } catch (error) {
      const message = sanitizeErrorMessage(error);
      await client.from("live_tv_playlists" as never).update({ last_error: message.slice(0, 300) } as never).eq("id", playlist.id);
      return { ok: false, message };
    }
    if (playlist.source_url) {
      const assessed = assessUrl(playlist.source_url);
      if (!assessed.ok) {
        await client
          .from("live_tv_playlists" as never)
          .update({ last_error: assessed.reason.slice(0, 300) } as never)
          .eq("id", playlist.id);
        return { ok: false, message: assessed.reason };
      }
    } else if (!playlist.source_text && !fetched) {
      return { ok: false, message: "This playlist has no link or pasted text." };
    }

    if (starting) {
      await client
        .from("live_tv_channels" as never)
        .delete()
        .eq("playlist_id", playlist.id)
        .neq("refresh_generation", playlist.refresh_generation);
      const { error } = await client
        .from("live_tv_playlists" as never)
        .update({
          pending_generation: pendingGeneration,
          pending_started_at: new Date().toISOString(),
          pending_token: token,
          pending_channels_done: false,
          epg_pending: false,
          last_error: null,
        } as never)
        .eq("id", playlist.id);
      if (error) return { ok: false, message: "The refresh could not start." };
    } else {
      await client
        .from("live_tv_playlists" as never)
        .update({ pending_started_at: new Date().toISOString() } as never)
        .eq("id", playlist.id);
    }

    const phase = await importChannels(client, playlist, pendingGeneration, deadline, fetched);
    const channelCount = await countGeneration(client, playlist.id, pendingGeneration);
    if (phase === "partial") {
      return partial(token, channelCount, "Still loading channels.");
    }

    const epgUrl = playlist.epg_url ?? fetched?.epg ?? null;
    const wantsEpg = Boolean(epgUrl);
    await finalizeChannels(client, playlist, pendingGeneration, wantsEpg, token);
    if (!wantsEpg) return { ok: true, done: true, message: "Playlist refreshed.", channelCount };
    if (Date.now() >= deadline - 1000) {
      return partial(token, channelCount, "Channels saved. The guide is next.");
    }
    try {
      await importEpg(client, { ...playlist, epg_url: epgUrl, refresh_generation: pendingGeneration }, now, deadline);
      await client
        .from("live_tv_playlists" as never)
        .update({ pending_token: null, pending_started_at: null, epg_pending: false } as never)
        .eq("id", playlist.id);
      return { ok: true, done: true, message: "Playlist and guide refreshed.", channelCount };
    } catch (error) {
      if (error instanceof SafeFetchError && (error.status === 403 || error.status === 429)) throw error;
      const message = sanitizeErrorMessage(error, "The guide is unavailable.");
      await client
        .from("live_tv_playlists" as never)
        .update({
          last_epg_error: message.slice(0, 300),
          epg_pending: false,
          pending_token: null,
          pending_started_at: null,
        } as never)
        .eq("id", playlist.id);
      return { ok: true, done: true, message: `Channels saved. ${message}`, channelCount };
    }
  } catch (error) {
    if (error instanceof SafeFetchError && (error.status === 403 || error.status === 429) && playlist) {
      const current = await readPlaylist(client, playlistId).catch(() => null);
      if (current) await clearPending(client, current);
      if (error.status === 403) {
        const saved = await recordFlixLock(client, playlist.venue_id, {
          now: Date.now(),
          bodyText: error.body,
          retryAfterHeader: error.retryAfter,
          headerReadable: true,
        });
        return { ok: false, message: lockoutStatus(saved.untilMs) };
      }
      return { ok: false, message: "Flix asked us to slow down. The lineup was not refreshed." };
    }
    const message = sanitizeErrorMessage(error, "The playlist could not be refreshed.");
    const current = await readPlaylist(client, playlistId).catch(() => null);
    if (current) await clearPending(client, current);
    await client
      .from("live_tv_playlists" as never)
      .update({ last_error: message.slice(0, 300) } as never)
      .eq("id", playlistId);
    return { ok: false, message };
  }
}

export async function refreshDueLiveTv(client: Client, options: { budgetMs: number; now?: Date }) {
  const now = options.now ?? new Date();
  const deadline = Date.now() + options.budgetMs;
  const { data, error } = await client
    .from("live_tv_playlists" as never)
    .select("id, venue_id, source_url, last_refreshed_at, epg_pending")
    .order("last_refreshed_at", { ascending: true, nullsFirst: true });
  if (error) return { ok: false as const, message: "Playlists could not be listed.", refreshed: 0 };
  const playlists = (data ?? []) as Array<{
    id: string;
    venue_id: string;
    source_url: string | null;
    last_refreshed_at: string | null;
    epg_pending: boolean;
  }>;
  const lockedVenues = new Set<string>();
  const { data: settingsRows } = await client
    .from("live_tv_settings" as never)
    .select("venue_id, refresh_interval_minutes");
  const intervals = new Map<string, number>();
  for (const row of (settingsRows ?? []) as Array<{ venue_id: string; refresh_interval_minutes: number }>) {
    intervals.set(row.venue_id, row.refresh_interval_minutes);
  }

  let refreshed = 0;
  for (const playlist of playlists) {
    if (Date.now() >= deadline) break;
    if (playlist.source_url && isFlixLiveHost(playlist.source_url)) continue;
    if (lockedVenues.has(playlist.venue_id)) continue;
    const venueLock = await readFlixLock(client, playlist.venue_id, now.getTime());
    if (venueLock) {
      lockedVenues.add(playlist.venue_id);
      continue;
    }
    const interval = Math.max(intervals.get(playlist.venue_id) ?? 1440, 1440);
    const last = playlist.last_refreshed_at ? Date.parse(playlist.last_refreshed_at) : 0;
    const due = playlist.epg_pending || !last || now.getTime() - last >= interval * 60_000;
    if (!due) continue;
    let token: string | null = null;
    let guard = 0;
    while (Date.now() < deadline && guard < 30) {
      guard += 1;
      const result = await refreshLiveTvPlaylist(client, playlist.id, {
        budgetMs: Math.min(20_000, deadline - Date.now()),
        resumeToken: token,
        now,
      });
      if (!result.ok || result.done || result.busy) {
        if (result.ok && result.done) refreshed += 1;
        break;
      }
      token = result.resumeToken;
    }
  }
  return { ok: true as const, refreshed };
}
