export type LiveTvSelection = {
  playing: boolean;
  selectedChannelId: string | null;
  muted: boolean;
  volume: number;
  showChannelBug: boolean;
};

export type PublicLiveTvChannel = {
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
  /** Other provider URLs for this same channel. The wall tries these only after the first fails. */
  fallbackUrls: string[];
};

export type PublicLiveTvState = {
  revision: string;
  playing: boolean;
  muted: boolean;
  volume: number;
  showChannelBug: boolean;
  proxyEnabled: boolean;
  /** ISO time. While this is in the future the wall must not request Flix. */
  flixLockedUntil?: string | null;
  channel: PublicLiveTvChannel | null;
};

export type PlaybackChannel = {
  id: string;
  name: string;
  groupTitle: string | null;
  logoUrl: string | null;
  streamUrl: string;
  nowTitle: string | null;
  nextTitle: string | null;
};

const SECRET_KEYS = ["sourceUrl", "sourceText", "epgUrl", "playlistUrl", "playlistText"];

export function emptySelection(): LiveTvSelection {
  return {
    playing: false,
    selectedChannelId: null,
    muted: false,
    volume: 1,
    showChannelBug: true,
  };
}

export function selectChannel(state: LiveTvSelection, channelId: string): LiveTvSelection {
  return { ...state, selectedChannelId: channelId, playing: true };
}

export function stopPlayback(state: LiveTvSelection): LiveTvSelection {
  return { ...state, playing: false };
}

export function startPlayback(
  state: LiveTvSelection,
): { ok: true; state: LiveTvSelection } | { ok: false; message: string } {
  if (!state.selectedChannelId) return { ok: false, message: "Pick a channel first." };
  return { ok: true, state: { ...state, playing: true } };
}

export function setVolume(state: LiveTvSelection, volume: number): LiveTvSelection {
  if (!Number.isFinite(volume)) return state;
  return { ...state, volume: Math.min(1, Math.max(0, volume)) };
}

export function setMuted(state: LiveTvSelection, muted: boolean): LiveTvSelection {
  return { ...state, muted };
}

export function streamKind(streamUrl: string): "hls" | "file" {
  try {
    const path = new URL(streamUrl).pathname.toLowerCase();
    if (path.endsWith(".m3u8") || path.endsWith(".m3u")) return "hls";
  } catch {
    if (/\.m3u8?($|\?)/i.test(streamUrl)) return "hls";
  }
  return "file";
}

export function resolvePlaybackChannel(
  selection: Pick<LiveTvSelection, "playing" | "selectedChannelId">,
  channels: PlaybackChannel[],
  pinnedChannelId: string | null,
): PlaybackChannel | null {
  if (!selection.playing) return null;
  if (pinnedChannelId) return channels.find((channel) => channel.id === pinnedChannelId) ?? null;
  if (!selection.selectedChannelId) return null;
  return channels.find((channel) => channel.id === selection.selectedChannelId) ?? null;
}

function httpsLogo(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function toPublicLiveTvState(input: {
  revision: string;
  selection: LiveTvSelection;
  proxyEnabled: boolean;
  channels: PlaybackChannel[];
  pinnedChannelId: string | null;
  forceMute?: boolean;
}): PublicLiveTvState {
  const channel = resolvePlaybackChannel(input.selection, input.channels, input.pinnedChannelId);
  const state: PublicLiveTvState = {
    revision: input.revision,
    playing: input.selection.playing,
    muted: input.forceMute ? true : input.selection.muted,
    volume: input.selection.volume,
    showChannelBug: input.selection.showChannelBug,
    proxyEnabled: input.proxyEnabled,
    channel: channel
      ? {
          id: channel.id,
          name: channel.name,
          groupTitle: channel.groupTitle,
          logoUrl: httpsLogo(channel.logoUrl),
          streamUrl: channel.streamUrl,
          kind: streamKind(channel.streamUrl),
          youtubeId: null,
          subtitles: [],
          mustProxy: false,
          nowTitle: channel.nowTitle,
          nextTitle: channel.nextTitle,
          fallbackUrls: [],
        }
      : null,
  };
  for (const key of SECRET_KEYS) {
    if (key in (state as unknown as Record<string, unknown>)) {
      delete (state as unknown as Record<string, unknown>)[key];
    }
  }
  return state;
}

export function attachSubtitleHrefs(state: PublicLiveTvState, token: string): PublicLiveTvState {
  if (!state.channel?.subtitles.length) return state;
  return {
    ...state,
    channel: {
      ...state.channel,
      subtitles: state.channel.subtitles.map((cue, index) => ({
        ...cue,
        href: `/api/public/v1/live-tv/${encodeURIComponent(token)}/subs/${index}`,
      })),
    },
  };
}
