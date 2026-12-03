import type { SupabaseClient } from "@supabase/supabase-js";
import { LIVE_TV_CHANNEL_PAGE_SIZE, LIVE_TV_FLIX_SQL, LIVE_TV_SQL } from "@/lib/constants";
import { readFlixLock } from "@/lib/live-tv/flix-guard";
import { channelNameKey, orderPlaybackUrls } from "@/lib/live-tv/lineup";
import type { LiveTvSelection } from "@/lib/live-tv/selection";

type Client = SupabaseClient;

export type LiveTvPlaylistCard = {
  id: string;
  label: string;
  sourceKind: "url" | "text" | "xtream";
  maskedSourceUrl: string | null;
  hasEpg: boolean;
  maskedEpgUrl: string | null;
  lastRefreshedAt: string | null;
  lastError: string | null;
  lastChannelCount: number;
  lastEpgAt: string | null;
  lastEpgError: string | null;
};

export type LiveTvChannelRow = {
  id: string;
  name: string;
  groupTitle: string | null;
  tvgId: string | null;
  tvgLogo: string | null;
  favorite: boolean;
  sortOrder: number;
  nowTitle: string | null;
  nowStart: string | null;
  nowStop: string | null;
  nextTitle: string | null;
  nextStart: string | null;
  nextStop: string | null;
  nameKey: string | null;
  playbackCode: string | null;
};

export type LiveTvGroupOption = {
  title: string;
  count: number;
};

export type LiveTvSnapshot = {
  settings: LiveTvSelection & {
    proxyEnabled: boolean;
    proxyHosts: string[];
    refreshIntervalMinutes: number;
    selectedName: string | null;
    nowTitle: string | null;
    nextTitle: string | null;
    externalTitle: string | null;
  };
  stremio: {
    connected: boolean;
    emailHint: string | null;
    needsMigration: boolean;
  };
  playlists: LiveTvPlaylistCard[];
  channels: LiveTvChannelRow[];
  totalChannels: number;
  groups: LiveTvGroupOption[];
  page: number;
  pageSize: number;
};

export type LiveTvAdminLoad =
  | { ok: true; snapshot: LiveTvSnapshot }
  | { ok: false; missingTable: boolean; message: string };

export function isMissingLiveTvRelation(message: string | null | undefined) {
  return /live_tv_/i.test(message ?? "") && /does not exist|schema cache|could not find/i.test(message ?? "");
}

export function liveTvMigrationMessage() {
  return `Apply ${LIVE_TV_SQL} in the Supabase SQL editor, then reload Live TV.`;
}

export function liveTvFlixMigrationMessage() {
  return `Apply ${LIVE_TV_FLIX_SQL} in the Supabase SQL editor, then save the Xtream login again. Do not run it from the app.`;
}

export async function loadStremioStatus(client: Client, venueId: string) {
  const { data, error } = await client
    .from("live_tv_stremio" as never)
    .select("email_hint")
    .eq("venue_id", venueId)
    .maybeSingle();
  if (error) {
    return {
      connected: false,
      emailHint: null,
      needsMigration: isMissingLiveTvRelation(error.message),
    };
  }
  const hint = (data as { email_hint?: string } | null)?.email_hint ?? null;
  return { connected: Boolean(hint), emailHint: hint, needsMigration: false };
}

function headerRecord(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {} as Record<string, string>;
  const headers: Record<string, string> = {};
  for (const [key, raw] of Object.entries(value)) {
    if (typeof raw === "string" && raw && key.length < 80 && raw.length < 500) headers[key] = raw;
  }
  return headers;
}

function subtitleCues(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as { lang?: unknown; label?: unknown };
    const lang = typeof row.lang === "string" && row.lang ? row.lang : "en";
    const label = typeof row.label === "string" && row.label ? row.label : lang;
    return [{ lang, label, href: "" }];
  });
}

function iso(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

export async function loadLiveTvAdmin(
  client: Client,
  venueId: string,
  query: { search?: string; group?: string | null; favorites?: boolean; page?: number } = {},
): Promise<LiveTvAdminLoad> {
  const pageSize = LIVE_TV_CHANNEL_PAGE_SIZE;
  const page = Math.max(0, query.page ?? 0);
  const search = (query.search ?? "").trim().slice(0, 80);
  const group = query.group === undefined ? null : query.group;

  const [settingsRes, playlistQuery, channelRes, groupRes] = await Promise.all([
    client
      .from("live_tv_settings" as never)
      .select(
        "playing, selected_channel_id, volume, muted, show_channel_bug, proxy_enabled, proxy_hosts, refresh_interval_minutes, external_title, updated_at",
      )
      .eq("venue_id", venueId)
      .maybeSingle(),
    client
      .from("live_tv_playlists" as never)
      .select(
        "id, label, source_url, source_kind, epg_url, last_refreshed_at, last_error, last_channel_count, last_epg_at, last_epg_error",
      )
      .eq("venue_id", venueId)
      .order("created_at", { ascending: true }),
    client.rpc(
      "live_tv_channel_page" as never,
      {
        p_venue_id: venueId,
        p_search: search || null,
        p_group: group,
        p_favorites: Boolean(query.favorites),
        p_limit: pageSize,
        p_offset: page * pageSize,
      } as never,
    ),
    client.rpc("live_tv_groups" as never, { p_venue_id: venueId } as never),
  ]);

  let settingsResult = settingsRes;
  if (settingsResult.error && /external_title/i.test(settingsResult.error.message)) {
    settingsResult = await client
      .from("live_tv_settings" as never)
      .select(
        "playing, selected_channel_id, volume, muted, show_channel_bug, proxy_enabled, proxy_hosts, refresh_interval_minutes, updated_at",
      )
      .eq("venue_id", venueId)
      .maybeSingle();
  }

  let playlistRes = playlistQuery;
  const playlistDenied = Boolean(playlistRes.error && /permission denied|row-level security|42501/i.test(playlistRes.error.message));
  if (playlistRes.error && /source_kind/i.test(playlistRes.error.message)) {
    playlistRes = await client
      .from("live_tv_playlists" as never)
      .select("id, label, source_url, epg_url, last_refreshed_at, last_error, last_channel_count, last_epg_at, last_epg_error")
      .eq("venue_id", venueId)
      .order("created_at", { ascending: true });
  }

  const firstError = settingsResult.error ?? (playlistDenied ? null : playlistRes.error) ?? channelRes.error ?? groupRes.error;
  if (firstError) {
    return {
      ok: false,
      missingTable: isMissingLiveTvRelation(firstError.message),
      message: isMissingLiveTvRelation(firstError.message) ? liveTvMigrationMessage() : firstError.message,
    };
  }

  const settings = (settingsResult.data ?? null) as {
    playing?: boolean;
    selected_channel_id?: string | null;
    volume?: number | string;
    muted?: boolean;
    show_channel_bug?: boolean;
    proxy_enabled?: boolean;
    proxy_hosts?: string[] | null;
    refresh_interval_minutes?: number;
    external_title?: string | null;
  } | null;

  const playlistRows = (playlistDenied ? [] : playlistRes.data ?? []) as Array<{
    id: string;
    label: string;
    source_url: string | null;
    source_kind?: string | null;
    epg_url: string | null;
    last_refreshed_at: string | null;
    last_error: string | null;
    last_channel_count: number;
    last_epg_at: string | null;
    last_epg_error: string | null;
  }>;

  const channelRows = (channelRes.data ?? []) as Array<Record<string, unknown>>;
  const groupRows = (groupRes.data ?? []) as Array<{ group_title: string; channel_count: number }>;
  const channels = channelRows.map(mapChannel);
  const selected = channels.find((channel) => channel.id === settings?.selected_channel_id) ?? null;
  let selectedName = selected?.name ?? null;
  let nowTitle = selected?.nowTitle ?? null;
  let nextTitle = selected?.nextTitle ?? null;
  if (settings?.selected_channel_id && !selected) {
    const named = await client
      .from("live_tv_channels" as never)
      .select("name, tvg_id, playlist_id")
      .eq("id", settings.selected_channel_id)
      .maybeSingle();
    const row = named.data as { name?: string; tvg_id?: string | null; playlist_id?: string } | null;
    selectedName = row?.name ?? null;
    if (row?.tvg_id && row.playlist_id) {
      const guide = await client
        .from("live_tv_epg" as never)
        .select("now_title, next_title")
        .eq("playlist_id", row.playlist_id)
        .eq("tvg_id", row.tvg_id)
        .maybeSingle();
      const epg = guide.data as { now_title?: string | null; next_title?: string | null } | null;
      nowTitle = epg?.now_title ?? null;
      nextTitle = epg?.next_title ?? null;
    }
  }

  const volume = Number(settings?.volume ?? 1);
  return {
    ok: true,
    snapshot: {
      settings: {
        playing: settings?.playing === true,
        selectedChannelId: settings?.selected_channel_id ?? null,
        muted: settings?.muted === true,
        volume: Number.isFinite(volume) ? volume : 1,
        showChannelBug: settings?.show_channel_bug !== false,
        proxyEnabled: settings?.proxy_enabled === true,
        proxyHosts: Array.isArray(settings?.proxy_hosts) ? settings.proxy_hosts : [],
        refreshIntervalMinutes: settings?.refresh_interval_minutes ?? 360,
        selectedName: selectedName ?? (typeof settings?.external_title === "string" ? settings.external_title : null),
        nowTitle,
        nextTitle,
        externalTitle: typeof settings?.external_title === "string" ? settings.external_title : null,
      },
      stremio: await loadStremioStatus(client, venueId),
      playlists: playlistRows.map((row) => ({
        id: row.id,
        label: row.label || (row.source_kind === "xtream" ? "Xtream playlist" : row.source_url ? "Live playlist" : "Pasted playlist"),
        sourceKind: row.source_kind === "xtream" ? "xtream" : row.source_url ? "url" : "text",
        maskedSourceUrl: null,
        hasEpg: Boolean(row.epg_url),
        maskedEpgUrl: null,
        lastRefreshedAt: row.last_refreshed_at,
        lastError: row.last_error,
        lastChannelCount: row.last_channel_count,
        lastEpgAt: row.last_epg_at,
        lastEpgError: row.last_epg_error,
      })),
      channels,
      totalChannels: Number(channelRows[0]?.total_count ?? 0),
      groups: groupRows.map((row) => ({ title: row.group_title, count: Number(row.channel_count) })),
      page,
      pageSize,
    },
  };
}

function mapChannel(row: Record<string, unknown>): LiveTvChannelRow {
  const logo = typeof row.tvg_logo === "string" ? row.tvg_logo : null;
  return {
    id: String(row.id),
    name: String(row.name ?? "Channel"),
    groupTitle: typeof row.group_title === "string" && row.group_title ? row.group_title : null,
    tvgId: typeof row.tvg_id === "string" && row.tvg_id ? row.tvg_id : null,
    tvgLogo: logo && logo.startsWith("https://") ? logo : null,
    favorite: row.favorite === true,
    sortOrder: Number(row.sort_order ?? 0),
    nowTitle: iso(row.now_title),
    nowStart: iso(row.now_start),
    nowStop: iso(row.now_stop),
    nextTitle: iso(row.next_title),
    nextStart: iso(row.next_start),
    nextStop: iso(row.next_stop),
    nameKey: typeof row.name_key === "string" && row.name_key ? row.name_key : channelNameKey(String(row.name ?? "")),
    playbackCode: typeof row.playback_code === "string" && row.playback_code ? row.playback_code : null,
  };
}

export async function loadProxyGrant(client: Client, venueId: string, channelId: string | null) {
  const { data, error } = await client
    .from("live_tv_settings" as never)
    .select("proxy_enabled, proxy_hosts, selected_channel_id, playing, external_stream_url, external_headers")
    .eq("venue_id", venueId)
    .maybeSingle();
  if (error || !data) return null;
  const settings = data as {
    proxy_enabled?: boolean;
    proxy_hosts?: string[] | null;
    selected_channel_id?: string | null;
    playing?: boolean;
    external_stream_url?: string | null;
    external_headers?: Record<string, string> | null;
  };
  if (settings.proxy_enabled !== true || settings.playing !== true) return null;
  const id = channelId ?? settings.selected_channel_id ?? null;
  if (!id && settings.external_stream_url) {
    try {
      return {
        streamHost: new URL(settings.external_stream_url).hostname,
        allowlist: Array.isArray(settings.proxy_hosts) ? settings.proxy_hosts : [],
        blockedUrls: [] as string[],
        requestHeaders: headerRecord(settings.external_headers),
      };
    } catch {
      return null;
    }
  }
  if (!id) return null;
  const { data: channelData } = await client
    .from("live_tv_channels" as never)
    .select("stream_url, playlist_id, refresh_generation")
    .eq("id", id)
    .eq("venue_id", venueId)
    .maybeSingle();
  const channel = channelData as { stream_url?: string; playlist_id?: string; refresh_generation?: number } | null;
  if (!channel?.stream_url || !channel.playlist_id) return null;
  const { data: playlistData } = await client
    .from("live_tv_playlists" as never)
    .select("refresh_generation, source_url, epg_url")
    .eq("id", channel.playlist_id)
    .maybeSingle();
  const playlist = playlistData as { refresh_generation?: number; source_url?: string | null; epg_url?: string | null } | null;
  if (!playlist || playlist.refresh_generation !== channel.refresh_generation) return null;
  let streamHost: string | null = null;
  try {
    streamHost = new URL(channel.stream_url).hostname;
  } catch {
    return null;
  }
  return {
    streamHost,
    allowlist: Array.isArray(settings.proxy_hosts) ? settings.proxy_hosts : [],
    blockedUrls: [playlist.source_url, playlist.epg_url].filter((value): value is string => Boolean(value)),
    requestHeaders: {} as Record<string, string>,
  };
}

/** Reads the saved stream address only. Direct playback must not fetch that URL from this server. */
export async function loadPublicPlayback(
  client: Client,
  venueId: string,
  pinnedChannelId: string | null,
  forceMute: boolean,
) {
  let settingsQuery = await client
    .from("live_tv_settings" as never)
    .select(
      "playing, selected_channel_id, volume, muted, show_channel_bug, proxy_enabled, updated_at, external_title, external_stream_url, external_kind, external_youtube_id, external_subtitles, external_headers",
    )
    .eq("venue_id", venueId)
    .maybeSingle();
  if (settingsQuery.error && /external_/i.test(settingsQuery.error.message)) {
    settingsQuery = await client
      .from("live_tv_settings" as never)
      .select("playing, selected_channel_id, volume, muted, show_channel_bug, proxy_enabled, updated_at")
      .eq("venue_id", venueId)
      .maybeSingle();
  }
  if (settingsQuery.error) return { ok: false as const, message: "Live TV is unavailable." };
  const lock = await readFlixLock(client, venueId);
  const flixLockedUntil = lock ? new Date(lock.untilMs).toISOString() : null;
  const settingsData = settingsQuery.data;
  const settings = (settingsData ?? null) as {
    playing?: boolean;
    selected_channel_id?: string | null;
    volume?: number | string;
    muted?: boolean;
    show_channel_bug?: boolean;
    proxy_enabled?: boolean;
    updated_at?: string;
    external_title?: string | null;
    external_stream_url?: string | null;
    external_kind?: string | null;
    external_youtube_id?: string | null;
    external_subtitles?: unknown;
    external_headers?: unknown;
  } | null;
  const playing = settings?.playing === true;
  const channelId = pinnedChannelId ?? (playing ? (settings?.selected_channel_id ?? null) : null);
  const volume = Number(settings?.volume ?? 1);
  const base = {
    revision: settings?.updated_at ?? "0",
    playing,
    muted: forceMute || settings?.muted === true,
    volume: Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1,
    showChannelBug: settings?.show_channel_bug !== false,
    proxyEnabled: settings?.proxy_enabled === true,
    flixLockedUntil,
    channel: null as null | {
      id: string;
      name: string;
      groupTitle: string | null;
      logoUrl: string | null;
      streamUrl: string;
      kind: "hls" | "file" | "youtube";
      youtubeId: string | null;
      subtitles: { lang: string; label: string; href: string }[];
      mustProxy: boolean;
      nowTitle: string | null;
      nextTitle: string | null;
      fallbackUrls: string[];
    },
  };
  if (!playing) return { ok: true as const, state: base };
  if (!channelId && (settings?.external_stream_url || settings?.external_youtube_id)) {
    const kind: "hls" | "file" | "youtube" =
      settings.external_kind === "youtube" || settings.external_youtube_id
        ? "youtube"
        : /\.m3u8?($|\?)/i.test(settings.external_stream_url ?? "")
          ? "hls"
          : "file";
    return {
      ok: true as const,
      state: {
        ...base,
        revision: `${settings.updated_at ?? "0"}:external`,
        channel: {
          id: "external",
          name: settings.external_title || "Stremio",
          groupTitle: null,
          logoUrl: null,
          streamUrl: kind === "youtube" ? "" : (settings.external_stream_url ?? ""),
          kind,
          youtubeId: settings.external_youtube_id ?? null,
          subtitles: subtitleCues(settings.external_subtitles),
          mustProxy: Object.keys(headerRecord(settings.external_headers)).length > 0,
          nowTitle: null,
          nextTitle: null,
          fallbackUrls: [],
        },
      },
    };
  }
  if (!channelId) return { ok: true as const, state: base };

  let channelQuery = await client
    .from("live_tv_channels" as never)
    .select("id, name, group_title, tvg_logo, tvg_id, stream_url, playlist_id, refresh_generation, name_key, playback_code, sort_order")
    .eq("id", channelId)
    .eq("venue_id", venueId)
    .maybeSingle();
  if (channelQuery.error && /name_key|playback_code/i.test(channelQuery.error.message)) {
    channelQuery = await client
      .from("live_tv_channels" as never)
      .select("id, name, group_title, tvg_logo, tvg_id, stream_url, playlist_id, refresh_generation")
      .eq("id", channelId)
      .eq("venue_id", venueId)
      .maybeSingle();
  }
  const channelData = channelQuery.data;
  const channel = channelData as {
    id: string;
    name: string;
    group_title: string | null;
    tvg_logo: string | null;
    tvg_id: string | null;
    stream_url: string;
    playlist_id: string;
    refresh_generation: number;
    name_key?: string | null;
    playback_code?: string | null;
    sort_order?: number;
  } | null;
  if (!channel?.stream_url) return { ok: true as const, state: base };

  const { data: playlistData } = await client
    .from("live_tv_playlists" as never)
    .select("refresh_generation")
    .eq("id", channel.playlist_id)
    .maybeSingle();
  const published = (playlistData as { refresh_generation?: number } | null)?.refresh_generation;
  if (published !== channel.refresh_generation) return { ok: true as const, state: base };

  let nowTitle: string | null = null;
  let nextTitle: string | null = null;
  if (channel.tvg_id) {
    const { data: epgData } = await client
      .from("live_tv_epg" as never)
      .select("now_title, next_title")
      .eq("playlist_id", channel.playlist_id)
      .eq("tvg_id", channel.tvg_id)
      .maybeSingle();
    const epg = epgData as { now_title?: string | null; next_title?: string | null } | null;
    nowTitle = epg?.now_title ?? null;
    nextTitle = epg?.next_title ?? null;
  }
  const logo = channel.tvg_logo?.startsWith("https://") ? channel.tvg_logo : null;
  const kind: "hls" | "file" = /\.m3u8?($|\?)/i.test(channel.stream_url) ? "hls" : "file";
  const nameKey = channel.name_key && channel.name_key.length >= 3 ? channel.name_key : "";
  let fallbackUrls: string[] = [];
  if (nameKey) {
    const siblings = await client
      .from("live_tv_channels" as never)
      .select("id, stream_url, playback_code, sort_order, playlist_id, refresh_generation")
      .eq("venue_id", venueId)
      .eq("name_key", nameKey)
      .limit(24);
    const rows = (siblings.data ?? []) as Array<{
      id: string;
      stream_url: string;
      playback_code: string | null;
      sort_order: number;
      playlist_id: string;
      refresh_generation: number;
    }>;
    if (!siblings.error && rows.length > 1) {
      const playlistIds = [...new Set(rows.map((row) => row.playlist_id))];
      const generations = await client
        .from("live_tv_playlists" as never)
        .select("id, refresh_generation")
        .in("id", playlistIds);
      const published = new Map(
        ((generations.data ?? []) as Array<{ id: string; refresh_generation: number }>).map((row) => [row.id, row.refresh_generation]),
      );
      const siblings = rows
        .filter((row) => row.id !== channel.id && published.get(row.playlist_id) === row.refresh_generation)
        .map((row) => ({
          streamUrl: row.stream_url,
          playbackCode: row.playback_code,
          sortOrder: row.sort_order,
        }));
      const ordered = orderPlaybackUrls(
        { streamUrl: channel.stream_url, playbackCode: channel.playback_code ?? null },
        siblings,
      );
      channel.stream_url = ordered.streamUrl;
      fallbackUrls = ordered.fallbackUrls;
    }
  }
  return {
    ok: true as const,
    state: {
      ...base,
      revision: `${settings?.updated_at ?? "0"}:${channel.id}:${nowTitle ?? ""}:${nextTitle ?? ""}`,
      channel: {
        id: channel.id,
        name: channel.name,
        groupTitle: channel.group_title,
        logoUrl: logo,
        streamUrl: channel.stream_url,
        kind,
        youtubeId: null,
        subtitles: [],
        mustProxy: false,
        nowTitle,
        nextTitle,
        fallbackUrls,
      },
    },
  };
}
