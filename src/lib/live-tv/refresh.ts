import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseXmltvStream } from "@/lib/live-tv/epg";
import { chunkItems, generateM3uChannels, iterateByteLines, iterateTextLines } from "@/lib/live-tv/m3u";
import { sanitizeErrorMessage } from "@/lib/live-tv/secrets";
import { assessUrl, capStream, safeGet } from "@/lib/live-tv/ssrf";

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
  refresh_generation: number;
  pending_generation: number | null;
  pending_started_at: string | null;
  pending_token: string | null;
  epg_pending: boolean;
  last_refreshed_at: string | null;
};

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
  return (data as PlaylistRow | null) ?? null;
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

async function importChannels(
  client: Client,
  playlist: PlaylistRow,
  pendingGeneration: number,
  deadline: number,
): Promise<"complete" | "partial"> {
  const existing = await loadExisting(client, playlist.id);
  let nextSort = (await maxSort(client, playlist.venue_id)) + 1;
  const batch: Record<string, unknown>[] = [];

  async function flush() {
    if (batch.length === 0) return;
    const rows = batch.splice(0, batch.length);
    const { error } = await client.from("live_tv_channels" as never).upsert(rows as never, {
      onConflict: "playlist_id,source_key",
    });
    if (error) throw new Error("A channel batch could not be saved.");
  }

  let lines: AsyncIterable<string>;
  if (playlist.source_url) {
    const response = await safeGet(playlist.source_url, { timeoutMs: Math.max(3000, deadline - Date.now()) });
    lines = iterateByteLines(capStream(response.stream, PLAYLIST_MAX_BYTES));
    playlist = { ...playlist, source_url: response.finalUrl };
  } else if (playlist.source_text) {
    lines = iterateTextLines(playlist.source_text);
  } else {
    throw new Error("This playlist has no link or pasted text.");
  }

  const baseUrl = playlist.source_url;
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
  const response = await safeGet(playlist.epg_url, { timeoutMs: Math.max(3000, deadline - Date.now()) });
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
        await importEpg(client, playlist, now, deadline);
        await client
          .from("live_tv_playlists" as never)
          .update({ pending_token: null, pending_started_at: null, epg_pending: false } as never)
          .eq("id", playlist.id);
        return { ok: true, done: true, message: "Playlist and guide refreshed.", channelCount };
      } catch (error) {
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

    if (playlist.source_url) {
      const assessed = assessUrl(playlist.source_url);
      if (!assessed.ok) {
        await client
          .from("live_tv_playlists" as never)
          .update({ last_error: assessed.reason.slice(0, 300) } as never)
          .eq("id", playlist.id);
        return { ok: false, message: assessed.reason };
      }
    } else if (!playlist.source_text) {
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

    const phase = await importChannels(client, playlist, pendingGeneration, deadline);
    const channelCount = await countGeneration(client, playlist.id, pendingGeneration);
    if (phase === "partial") {
      return partial(token, channelCount, "Still loading channels.");
    }

    const wantsEpg = Boolean(playlist.epg_url);
    await finalizeChannels(client, playlist, pendingGeneration, wantsEpg, token);
    if (!wantsEpg) return { ok: true, done: true, message: "Playlist refreshed.", channelCount };
    if (Date.now() >= deadline - 1000) {
      return partial(token, channelCount, "Channels saved. The guide is next.");
    }
    try {
      await importEpg(client, { ...playlist, refresh_generation: pendingGeneration }, now, deadline);
      await client
        .from("live_tv_playlists" as never)
        .update({ pending_token: null, pending_started_at: null, epg_pending: false } as never)
        .eq("id", playlist.id);
      return { ok: true, done: true, message: "Playlist and guide refreshed.", channelCount };
    } catch (error) {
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
    .select("id, venue_id, last_refreshed_at, epg_pending")
    .order("last_refreshed_at", { ascending: true, nullsFirst: true });
  if (error) return { ok: false as const, message: "Playlists could not be listed.", refreshed: 0 };
  const playlists = (data ?? []) as Array<{
    id: string;
    venue_id: string;
    last_refreshed_at: string | null;
    epg_pending: boolean;
  }>;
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
    const interval = intervals.get(playlist.venue_id) ?? 360;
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
