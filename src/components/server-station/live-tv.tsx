"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  continueServerStationLiveTvSyncAction,
  favoriteServerStationChannelAction,
  loadServerStationLiveTvAction,
  playServerStationChannelAction,
  stopServerStationLiveTvAction,
  type StationLiveChannel,
} from "@/actions/server-station-live-tv";
import { ServerStationButton, ServerStationShell } from "@/components/server-station/shell";
import { StationTitles, type StationTitleFixture } from "@/components/server-station/station-titles";
import { playbackDeliveryLabel, playbackIssueCopy } from "@/lib/live-tv/playback";
import type { LiveTvGroupOption } from "@/lib/live-tv/admin-data";
import type { ServerStationWallStatus } from "@/lib/server-station/wall-status-shared";

export type StationLiveFixture = {
  channels: StationLiveChannel[];
  groups: LiveTvGroupOption[];
  playing: boolean;
  selectedChannelId: string | null;
  selectedName: string | null;
};

export function ServerStationLiveTv({
  actorName,
  wall,
  fixture,
  titleFixture,
}: {
  actorName: string;
  wall: ServerStationWallStatus;
  fixture?: StationLiveFixture;
  titleFixture?: StationTitleFixture;
}) {
  const [channels, setChannels] = useState<StationLiveChannel[]>(fixture?.channels ?? []);
  const [groups, setGroups] = useState<LiveTvGroupOption[]>(fixture?.groups ?? []);
  const [total, setTotal] = useState(fixture?.channels.length ?? 0);
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState<string | null>(null);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [playing, setPlaying] = useState(fixture?.playing ?? false);
  const [selectedId, setSelectedId] = useState<string | null>(fixture?.selectedChannelId ?? null);
  const [selectedName, setSelectedName] = useState<string | null>(fixture?.selectedName ?? null);
  const [pending, setPending] = useState(false);
  const [loaded, setLoaded] = useState(Boolean(fixture));
  const [message, setMessage] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const prepared = useRef(false);
  const [tab, setTab] = useState<"tv" | "movie" | "series">("tv");

  useEffect(() => {
    if (fixture) return;
    let cancelled = false;
    const prepare = !prepared.current;
    const handle = window.setTimeout(() => {
      if (prepare) prepared.current = true;
      void loadServerStationLiveTvAction({ search, group, favorites: favoritesOnly, page, prepare }).then((result) => {
        if (cancelled) return;
        setLoaded(true);
        if (!result.ok) {
          setMessage(result.message);
          return;
        }
        setMessage(null);
        setChannels(result.channels);
        setGroups(result.groups);
        setTotal(result.totalChannels);
        setPlaying(result.playing);
        setSelectedId(result.selectedChannelId);
        setSelectedName(result.selectedName);
        if (prepare) setSyncing(result.syncing);
      });
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [fixture, search, group, favoritesOnly, page]);

  useEffect(() => {
    if (fixture) return;
    const id = window.setInterval(() => {
      void loadServerStationLiveTvAction({ search, group, favorites: favoritesOnly, page }).then((result) => {
        if (!result.ok) return;
        setPlaying(result.playing);
        setSelectedId(result.selectedChannelId);
        setSelectedName(result.selectedName);
      });
    }, 2000);
    return () => window.clearInterval(id);
  }, [fixture, search, group, favoritesOnly, page]);

  useEffect(() => {
    if (fixture || !syncing) return;
    let cancelled = false;
    const id = window.setInterval(() => {
      void continueServerStationLiveTvSyncAction().then(async (result) => {
        if (cancelled) return;
        if (!result.ok || !result.syncing) setSyncing(false);
        const listed = await loadServerStationLiveTvAction({ search, group, favorites: favoritesOnly, page });
        if (cancelled || !listed.ok) return;
        setChannels(listed.channels);
        setGroups(listed.groups);
        setTotal(listed.totalChannels);
      });
    }, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [fixture, syncing, search, group, favoritesOnly, page]);

  const shown = fixture
    ? channels.filter((channel) => {
        const query = search.trim().toLowerCase();
        if (query && !`${channel.name} ${channel.groupTitle ?? ""}`.toLowerCase().includes(query)) return false;
        if (group === "" && channel.groupTitle) return false;
        if (group && channel.groupTitle !== group) return false;
        if (favoritesOnly && !channel.favorite) return false;
        return true;
      })
    : channels;

  async function play(channel: StationLiveChannel) {
    if (fixture) {
      setPlaying(true);
      setSelectedId(channel.id);
      setSelectedName(channel.name);
      toast.success(`Playing ${channel.name} on the wall.`);
      return;
    }
    setPending(true);
    const result = await playServerStationChannelAction({ channelId: channel.id });
    setPending(false);
    if (!result.ok) toast.error(result.message);
    else {
      setPlaying(true);
      setSelectedId(channel.id);
      setSelectedName(channel.name);
      toast.success(result.message);
    }
  }

  async function stop() {
    if (fixture) {
      setPlaying(false);
      toast.success("The wall is back on standby.");
      return;
    }
    setPending(true);
    const result = await stopServerStationLiveTvAction();
    setPending(false);
    if (!result.ok) toast.error(result.message);
    else {
      setPlaying(false);
      toast.success(result.message);
    }
  }

  async function favorite(channel: StationLiveChannel) {
    const next = !channel.favorite;
    setChannels((current) => current.map((item) => (item.id === channel.id ? { ...item, favorite: next } : item)));
    if (fixture) return;
    const result = await favoriteServerStationChannelAction({ channelId: channel.id, favorite: next });
    if (!result.ok) toast.error(result.message);
  }

  return (
    <ServerStationShell actorName={actorName} wall={wall} title="Wall">
      <div className="space-y-4 text-[#f7efe6]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">Send to the wall</h1>
            <p className="text-[#e8d5c4]">Live channels, movies, and shows. Providers stay combined.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="rounded-2xl bg-black/40 px-4 py-3 text-lg font-semibold" role="status">
              {playing && selectedName ? `Playing on wall: ${selectedName}` : "Wall is on standby."}
            </p>
            <ServerStationButton variant="secondary" disabled={pending} onClick={() => void stop()}>
              Stop / back to standby
            </ServerStationButton>
          </div>
        </div>
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="What to play">
          {([
            ["tv", "Live TV"],
            ["movie", "Movies"],
            ["series", "TV Shows"],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={tab === value}
              className={`min-h-14 rounded-2xl px-5 text-lg font-semibold ${tab === value ? "bg-[#d36b4a] text-white" : "bg-white/10"}`}
              onClick={() => setTab(value)}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === "movie" || tab === "series" ? (
          <StationTitles
            key={tab}
            kind={tab}
            playingName={playing ? selectedName : null}
            onPlaying={(name) => {
              setPlaying(true);
              setSelectedName(name);
              setSelectedId(null);
            }}
            fixture={titleFixture}
          />
        ) : null}
        {tab === "tv" ? (
        <div className="flex flex-wrap gap-2">
          <input
            aria-label="Search channels"
            value={search}
            onChange={(event) => {
              setPage(0);
              setSearch(event.target.value);
            }}
            placeholder="Search channels"
            className="h-14 min-w-48 flex-1 rounded-2xl border border-white/15 bg-black/30 px-4 text-lg"
          />
          <select
            aria-label="Group"
            className="h-14 rounded-2xl border border-white/15 bg-black/30 px-3 text-lg"
            value={group ?? "__all"}
            onChange={(event) => {
              setPage(0);
              const value = event.target.value;
              setGroup(value === "__all" ? null : value === "__none" ? "" : value);
            }}
          >
            <option value="__all">All groups</option>
            {groups.map((item) => (
              <option key={item.title || "__none"} value={item.title || "__none"}>
                {(item.title || "Ungrouped") + ` (${item.count})`}
              </option>
            ))}
          </select>
          <ServerStationButton variant={favoritesOnly ? "primary" : "secondary"} onClick={() => { setPage(0); setFavoritesOnly((value) => !value); }}>
            Favorites
          </ServerStationButton>
        </div>
        ) : null}
        {tab === "tv" ? (
        <>
        {syncing ? <p role="status">Updating the channel list…</p> : null}
        {message ? <p className="text-amber-200">{message}</p> : null}
        {!loaded ? <p>Loading channels…</p> : null}
        {loaded && shown.length === 0 ? <p>No channels match.</p> : null}
        <ul aria-label="Channels" className="space-y-2">
          {shown.map((channel) => {
            const onWall = playing && (channel.id === selectedId || channel.name === selectedName);
            const issue = playbackIssueCopy(channel.playbackCode);
            const blocked = channel.playbackCode === "drm" || channel.playbackCode === "unsupported";
            return (
              <li key={channel.id} className={`rounded-2xl border p-3 ${onWall ? "border-[#d36b4a]" : "border-white/10"}`}>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xl font-semibold">{channel.name}</p>
                    <p className="truncate text-sm text-[#e8d5c4]">
                      {channel.groupTitle || "Ungrouped"}
                      {channel.nowTitle ? ` · Now ${channel.nowTitle}` : ""}
                      {channel.nextTitle ? ` · Next ${channel.nextTitle}` : ""}
                    </p>
                    {onWall ? <p className="text-sm font-semibold text-[#f0a58a]">Playing on wall</p> : null}
                    {playbackDeliveryLabel(channel.playbackCode) ? (
                      <p className="text-sm font-semibold text-[#f0a58a]">{playbackDeliveryLabel(channel.playbackCode)}</p>
                    ) : null}
                    {issue ? (
                      <p className="text-sm text-amber-200">
                        {issue.message} {issue.suggestion}
                      </p>
                    ) : null}
                  </div>
                  <ServerStationButton variant={channel.favorite ? "primary" : "secondary"} onClick={() => void favorite(channel)}>
                    {channel.favorite ? "Favorited" : "Favorite"}
                  </ServerStationButton>
                  <ServerStationButton disabled={pending || blocked} onClick={() => void play(channel)}>
                    {blocked ? "Cannot play here" : onWall ? "Playing on wall" : "Play on wall"}
                  </ServerStationButton>
                </div>
              </li>
            );
          })}
        </ul>
        {!fixture && total > shown.length ? (
          <div className="flex gap-2">
            <ServerStationButton variant="secondary" disabled={page <= 0} onClick={() => setPage((value) => value - 1)}>
              Previous
            </ServerStationButton>
            <ServerStationButton variant="secondary" disabled={(page + 1) * 40 >= total} onClick={() => setPage((value) => value + 1)}>
              Next
            </ServerStationButton>
          </div>
        ) : null}
        </>
        ) : null}
      </div>
    </ServerStationShell>
  );
}
