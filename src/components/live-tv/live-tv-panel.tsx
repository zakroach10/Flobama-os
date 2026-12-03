"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  continueLiveTvSyncAction,
  liveTvWallStatusAction,
  moveLiveTvChannelAction,
  refreshFlixChannelsAction,
  reorderLiveTvChannelsAction,
  searchLiveTvChannelsAction,
  setLiveTvFavoriteAction,
  setLiveTvPlaybackAction,
  setLiveTvProxyAction,
} from "@/actions/live-tv";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { StremioPanel } from "@/components/live-tv/stremio-panel";
import { LIVE_TV_FPS, LIVE_TV_HEIGHT, LIVE_TV_WIDTH } from "@/lib/constants";
import type { LiveTvChannelRow, LiveTvGroupOption, LiveTvSnapshot } from "@/lib/live-tv/admin-data";
import { reorderItems } from "@/lib/audience/order";
import { lockoutStatus, lockUntilFromError } from "@/lib/live-tv/lockout";
import { playbackDeliveryLabel, playbackIssueCopy } from "@/lib/live-tv/playback";
import type { LiveTvBackground } from "@/lib/live-tv/share";

export function LiveTvPanel({
  snapshot,
  message,
  solidUrl,
  transparentUrl,
  canControl,
  canOwn = false,
  standalone = false,
  syncing = false,
}: {
  snapshot: LiveTvSnapshot | null;
  message: string | null;
  solidUrl: string | null;
  transparentUrl: string | null;
  canControl: boolean;
  canOwn?: boolean;
  standalone?: boolean;
  syncing?: boolean;
}) {
  if (!snapshot) {
    return (
      <section className="space-y-2 rounded-xl border bg-card p-4 sm:p-5">
        <h2 className="text-lg font-semibold">Live TV</h2>
        <p className="text-sm text-muted-foreground">{message ?? "Live TV could not be loaded."}</p>
      </section>
    );
  }
  return (
    <LiveTvControls
      snapshot={snapshot}
      solidUrl={solidUrl}
      transparentUrl={transparentUrl}
      canControl={canControl}
      canOwn={canOwn}
      standalone={standalone}
      syncing={syncing}
    />
  );
}

function LiveTvControls({
  snapshot,
  solidUrl,
  transparentUrl,
  canControl,
  canOwn,
  standalone,
  syncing,
}: {
  snapshot: LiveTvSnapshot;
  solidUrl: string | null;
  transparentUrl: string | null;
  canControl: boolean;
  canOwn: boolean;
  standalone: boolean;
  syncing: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [background, setBackground] = useState<LiveTvBackground>("solid");
  const [muteSource, setMuteSource] = useState(false);
  const [channels, setChannels] = useState(snapshot.channels);
  const [groups, setGroups] = useState(snapshot.groups);
  const [total, setTotal] = useState(snapshot.totalChannels);
  const [page, setPage] = useState(snapshot.page);
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState<string | null>(null);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [volume, setVolume] = useState(Math.round(snapshot.settings.volume * 100));
  const [lineSync, setLineSync] = useState(syncing);
  const [wall, setWall] = useState({
    playing: snapshot.settings.playing,
    selectedChannelId: snapshot.settings.selectedChannelId,
    selectedName: snapshot.settings.selectedName,
  });
  const wallKey = `${snapshot.settings.playing}:${snapshot.settings.selectedChannelId ?? ""}:${snapshot.settings.selectedName ?? ""}`;
  const [seenWall, setSeenWall] = useState(wallKey);
  if (seenWall !== wallKey) {
    setSeenWall(wallKey);
    setWall({
      playing: snapshot.settings.playing,
      selectedChannelId: snapshot.settings.selectedChannelId,
      selectedName: snapshot.settings.selectedName,
    });
  }

  useEffect(() => {
    if (!lineSync) return;
    let cancelled = false;
    const id = window.setInterval(() => {
      void continueLiveTvSyncAction().then((result) => {
        if (cancelled) return;
        if (!result.ok || !result.syncing) {
          setLineSync(false);
          router.refresh();
        }
      });
    }, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [lineSync, router]);

  useEffect(() => {
    let cancelled = false;
    const id = window.setInterval(() => {
      void liveTvWallStatusAction().then((result) => {
        if (cancelled || !result.ok) return;
        setWall({
          playing: result.playing,
          selectedChannelId: result.selectedChannelId,
          selectedName: result.selectedName,
        });
      });
    }, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  const listKey = snapshot.channels.map((channel) => `${channel.id}:${channel.sortOrder}:${channel.favorite}`).join("|");
  const [seenList, setSeenList] = useState(listKey);
  if (seenList !== listKey && page === 0 && !search && !group && !favoritesOnly) {
    setSeenList(listKey);
    setChannels(snapshot.channels);
    setTotal(snapshot.totalChannels);
    setGroups(snapshot.groups);
  }

  const skipFirstSearch = useRef(true);
  useEffect(() => {
    if (skipFirstSearch.current && page === 0 && !search && group === null && !favoritesOnly) {
      skipFirstSearch.current = false;
      return;
    }
    let cancelled = false;
    const handle = window.setTimeout(() => {
      void searchLiveTvChannelsAction({
        search,
        group,
        favorites: favoritesOnly,
        page,
      }).then((result) => {
        if (cancelled || !result.ok) return;
        setChannels(result.channels);
        setTotal(result.totalChannels);
        setGroups(result.groups);
      });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [search, group, favoritesOnly, page]);

  const baseUrl = background === "transparent" ? transparentUrl : solidUrl;
  const displayUrl = withParams(baseUrl, { mute: muteSource, channelId: null });
  const lockedUrl = withParams(baseUrl, { mute: muteSource, channelId: snapshot.settings.selectedChannelId });

  function run(action: () => Promise<{ ok: boolean; message: string }>) {
    if (!canControl) return;
    startTransition(async () => {
      const result = await action();
      if (!result.ok) toast.error(result.message);
      else {
        toast.success(result.message);
        router.refresh();
      }
    });
  }

  const pageCount = Math.max(1, Math.ceil(total / snapshot.pageSize));

  return (
    <section className="space-y-4 rounded-xl border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold">Live TV</h2>
          <p className="max-w-3xl text-sm text-muted-foreground">
          A separate OBS browser source for this venue. It follows the channel you pick here, including after a
          reload, without reloading the OBS page. The channel list already combines every provider.
          </p>
        </div>
        {standalone ? (
          <a className="text-sm font-medium underline" href="/audience">
            Back to Audience
          </a>
        ) : (
          <a className="text-sm font-medium underline" href="/audience/tv">
            Open Live TV on its own page
          </a>
        )}
      </div>

      <ObsCard url={displayUrl} lockedUrl={lockedUrl} background={background} muteSource={muteSource} onBackground={setBackground} onMute={setMuteSource} />

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" disabled={!canControl || pending || (!wall.selectedChannelId && !snapshot.settings.externalTitle)} onClick={() => run(() => setLiveTvPlaybackAction({ playing: true }))}>
          Play on wall
        </Button>
        <Button type="button" variant="outline" disabled={!canControl || pending} onClick={() => run(() => setLiveTvPlaybackAction({ playing: false }))}>
          Stop / back to standby
        </Button>
        <label className="flex items-center gap-2 text-sm">
          Volume
          <input
            aria-label="Live TV volume"
            type="range"
            min={0}
            max={100}
            value={volume}
            disabled={!canControl}
            onChange={(event) => setVolume(Number(event.target.value))}
            onPointerUp={() => run(() => setLiveTvPlaybackAction({ volume: volume / 100 }))}
            onKeyUp={() => run(() => setLiveTvPlaybackAction({ volume: volume / 100 }))}
          />
          <span className="w-8 tabular-nums">{volume}</span>
        </label>
        <Button
          type="button"
          variant={snapshot.settings.muted ? "default" : "outline"}
          disabled={!canControl || pending}
          onClick={() => run(() => setLiveTvPlaybackAction({ muted: !snapshot.settings.muted }))}
        >
          {snapshot.settings.muted ? "Muted" : "Mute"}
        </Button>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={snapshot.settings.showChannelBug}
            disabled={!canControl}
            onChange={(event) => run(() => setLiveTvPlaybackAction({ showChannelBug: event.target.checked }))}
          />
          Channel name bug
        </label>
        <p className="text-sm font-medium" role="status">
          {wall.playing && wall.selectedName ? `Playing on wall: ${wall.selectedName}` : "Wall is on standby."}
          {wall.playing && snapshot.settings.nowTitle ? ` · Now ${snapshot.settings.nowTitle}` : ""}
          {wall.playing && snapshot.settings.nextTitle ? ` · Next ${snapshot.settings.nextTitle}` : ""}
        </p>
      </div>

      <Limitations proxyEnabled={snapshot.settings.proxyEnabled} playlists={snapshot.playlists} />

      {canOwn ? (
        <ProxyForm
          enabled={snapshot.settings.proxyEnabled}
          hosts={snapshot.settings.proxyHosts}
          disabled={!canControl || pending}
          onSave={(enabled, hosts) => run(() => setLiveTvProxyAction({ enabled, hosts }))}
        />
      ) : null}

      {canOwn ? (
        <StremioPanel
          connected={snapshot.stremio.connected}
          emailHint={snapshot.stremio.emailHint}
          needsMigration={snapshot.stremio.needsMigration}
          disabled={!canControl || pending}
        />
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-muted-foreground">
          The lineup refreshes at most once a day, and only when it is empty or older than a day. Staff do not add providers or paste playlist links.
        </p>
        {syncing || lineSync ? <p role="status">Updating the channel list…</p> : null}
        {canOwn ? (
          <Button
            type="button"
            variant="outline"
            disabled={pending || lineSync}
            onClick={() => {
              setLineSync(true);
              void refreshFlixChannelsAction().then((result) => {
                if (!result.ok) {
                  setLineSync(false);
                  toast.error(result.message);
                  return;
                }
                toast.success(result.message);
                setLineSync(result.syncing !== false);
                router.refresh();
              });
            }}
          >
            Refresh channels
          </Button>
        ) : null}
      </div>

      <ChannelBrowser
        channels={channels}
        groups={groups}
        total={total}
        page={page}
        pageSize={snapshot.pageSize}
        pageCount={pageCount}
        search={search}
        group={group}
        favoritesOnly={favoritesOnly}
        disabled={!canControl || pending}
        onSearch={(value) => {
          setPage(0);
          setSearch(value);
        }}
        onGroup={(value) => {
          setPage(0);
          setGroup(value);
        }}
        onFavorites={(value) => {
          setPage(0);
          setFavoritesOnly(value);
        }}
        onPage={setPage}
        onPlay={(channelId) => run(() => setLiveTvPlaybackAction({ channelId, playing: true }))}
        onFavorite={(channelId, favorite) => run(() => setLiveTvFavoriteAction({ channelId, favorite }))}
        onMove={(channelId, direction) =>
          run(async () => {
            const result = await moveLiveTvChannelAction({
              channelId,
              direction,
              search,
              group,
              favorites: favoritesOnly,
            });
            return result;
          })
        }
        onReorder={(next) => {
          setChannels(next);
          run(() => reorderLiveTvChannelsAction({ channelIds: next.map((channel) => channel.id) }));
        }}
        selectedId={wall.playing ? wall.selectedChannelId : null}
        selectedName={wall.playing ? wall.selectedName : null}
      />
    </section>
  );
}

function withParams(url: string | null, options: { mute: boolean; channelId: string | null }) {
  if (!url) return null;
  const next = new URL(url);
  if (options.mute) next.searchParams.set("mute", "1");
  else next.searchParams.delete("mute");
  if (options.channelId) next.searchParams.set("channel", options.channelId);
  else next.searchParams.delete("channel");
  return next.toString();
}

function ObsCard({
  url,
  lockedUrl,
  background,
  muteSource,
  onBackground,
  onMute,
}: {
  url: string | null;
  lockedUrl: string | null;
  background: LiveTvBackground;
  muteSource: boolean;
  onBackground: (value: LiveTvBackground) => void;
  onMute: (value: boolean) => void;
}) {
  function copy(value: string | null) {
    if (!value) return;
    void navigator.clipboard.writeText(value).then(
      () => toast.success("OBS browser source link copied."),
      () => toast.error("Could not copy. Select the link and copy it manually."),
    );
  }
  return (
    <div className="space-y-3 rounded-lg border p-3">
      <div className="space-y-1">
        <h3 className="font-medium">OBS browser source</h3>
        <p className="text-sm text-muted-foreground">
          Paste this into its own OBS Browser source. The link stays the same and follows the channel selected here.
        </p>
      </div>
      {url ? (
        <>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant={background === "solid" ? "default" : "outline"} onClick={() => onBackground("solid")}>
              Solid background
            </Button>
            <Button type="button" size="sm" variant={background === "transparent" ? "default" : "outline"} onClick={() => onBackground("transparent")}>
              Transparent background
            </Button>
            <Button type="button" size="sm" variant={muteSource ? "default" : "outline"} onClick={() => onMute(!muteSource)}>
              Mute this source
            </Button>
          </div>
          <Input readOnly value={url} aria-label="OBS browser source link" className="font-mono text-xs" />
          <Button type="button" onClick={() => copy(url)}>
            Copy link
          </Button>
          {lockedUrl && lockedUrl !== url ? (
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">
                This second link stays on the channel that is selected right now.
              </p>
              <Input readOnly value={lockedUrl} aria-label="Locked OBS browser source link" className="font-mono text-xs" />
              <Button type="button" variant="outline" onClick={() => copy(lockedUrl)}>
                Copy locked link
              </Button>
            </div>
          ) : null}
          <div className="space-y-2 text-sm text-muted-foreground">
            <p className="font-medium text-foreground">OBS Browser source settings</p>
            <ul className="list-disc space-y-1 pl-5">
              <li>
                Width {LIVE_TV_WIDTH}, height {LIVE_TV_HEIGHT}. The page scales if the source is a different size.
              </li>
              <li>FPS {LIVE_TV_FPS}. Leave custom CSS empty.</li>
              <li>Check “Refresh browser when scene becomes active”.</li>
              <li>Leave “Shutdown source when not visible” unchecked so the picture keeps updating between scenes.</li>
              <li>Check “Control audio via OBS”.</li>
            </ul>
          </div>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          Set CRON_SECRET, or the service role key, on the server to publish this link.
        </p>
      )}
    </div>
  );
}

function Limitations({
  proxyEnabled,
  playlists,
}: {
  proxyEnabled: boolean;
  playlists: { lastError: string | null }[];
}) {
  const lockedUntil = playlists.reduce((latest, playlist) => {
    const until = lockUntilFromError(playlist.lastError);
    if (!until || until <= Date.now()) return latest;
    return Math.max(latest, until);
  }, 0);
  return (
    <div className="space-y-2 rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
      <p className="font-medium text-foreground">Flix-Streams locations</p>
      {lockedUntil ? (
        <p className="font-medium text-foreground" role="status">
          {lockoutStatus(lockedUntil, Intl.DateTimeFormat().resolvedOptions().timeZone)} Nothing will contact Flix until then.
        </p>
      ) : null}
      <p>
        Flix allows <span className="font-medium text-foreground">3 simultaneous locations</span>. A location is a public
        address that requests the lineup, the guide, or a channel, and it stays counted for about 20 minutes after it stops.
        A fourth address suspends the whole account.
      </p>
      <ul className="list-disc space-y-1 pl-5">
        <li>The OBS computer playing a channel is one location. The local relay runs on that same computer, so it is still that one location.</li>
        <li>This website downloading the channel list or guide uses the server address and counts as another location. That happens at most once a day, and not while the account is suspended.</li>
        <li>The optional server proxy pulls video through this server and counts as another location. Leave it off. The wall does not use it for Flix.</li>
        <li>Any other app, TV, or site signed into the same account is another location.</li>
      </ul>
      <p className="font-medium text-foreground">Playback limits</p>
      <ul className="list-disc space-y-1 pl-5">
        <li>HLS plays with hls.js. MP4 and other direct files play in the video element. DRM (Widevine, FairPlay, PlayReady) will not play.</li>
        <li>The OBS page is HTTPS. Browsers block HTTP video on that page. Start the local relay on the OBS computer. This server does not fetch Flix video.</li>
        <li>Many providers omit CORS headers, so the browser refuses a valid stream. The player then shows the FloBama frame and retries.</li>
        <li>
          The optional proxy toggle stays off unless you turn it on above. It is {proxyEnabled ? "on" : "off"} right now.
          Flix channels are not sent through it. HTTP video uses the local relay on the OBS computer. Vercel ends each
          proxy request at the plan time limit (often 10–60 seconds) and this app caps a proxied file at 6 MB. A
          continuous MPEG-TS or long MP4 cannot stay open for a whole show. HLS can work when each playlist and segment
          finishes inside those limits. The proxy only fetches the host of the channel that is on, plus extra hosts you
          list, and it refuses localhost and private network addresses.
        </li>
        <li>Playlist and guide links are stored on the server. After you save, only a masked link is shown. The public display receives the selected stream URL and nothing else from the playlist.</li>
        <li>Stremio sign-in is optional and unofficial. The password is not stored. Torrent, external, DRM, and not-web-ready streams are skipped because they need the Stremio app on a local machine.</li>
      </ul>
    </div>
  );
}

function ProxyForm({
  enabled,
  hosts,
  disabled,
  onSave,
}: {
  enabled: boolean;
  hosts: string[];
  disabled: boolean;
  onSave: (enabled: boolean, hosts: string) => void;
}) {
  const [on, setOn] = useState(enabled);
  const [text, setText] = useState(hosts.join("\n"));
  return (
    <div className="space-y-2">
      <label className="flex items-start gap-2 text-sm font-medium">
        <input className="mt-1" type="checkbox" checked={on} disabled={disabled} onChange={(event) => setOn(event.target.checked)} />
        <span>
          Optional server proxy
          <span className="mt-1 block font-normal text-amber-800">
            Leave this off. Flix video stays on the venue computer. Turning it on sends other video through this server
            and counts as another location when that video is also from Flix. The plan allows 3 locations.
          </span>
        </span>
      </label>
      <Label htmlFor="live-tv-hosts">Extra hosts (one per line)</Label>
      <Textarea id="live-tv-hosts" value={text} disabled={disabled} onChange={(event) => setText(event.target.value)} placeholder="cdn.example.com" />
      <Button type="button" variant="outline" disabled={disabled} onClick={() => onSave(on, text)}>
        Save proxy
      </Button>
    </div>
  );
}

function ChannelBrowser({
  channels,
  groups,
  total,
  page,
  pageSize,
  pageCount,
  search,
  group,
  favoritesOnly,
  disabled,
  selectedId,
  selectedName,
  onSearch,
  onGroup,
  onFavorites,
  onPage,
  onPlay,
  onFavorite,
  onMove,
  onReorder,
}: {
  channels: LiveTvChannelRow[];
  groups: LiveTvGroupOption[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  search: string;
  group: string | null;
  favoritesOnly: boolean;
  disabled: boolean;
  selectedId: string | null;
  selectedName: string | null;
  onSearch: (value: string) => void;
  onGroup: (value: string | null) => void;
  onFavorites: (value: boolean) => void;
  onPage: (page: number) => void;
  onPlay: (channelId: string) => void;
  onFavorite: (channelId: string, favorite: boolean) => void;
  onMove: (channelId: string, direction: -1 | 1) => void;
  onReorder: (next: LiveTvChannelRow[]) => void;
}) {
  const [dragId, setDragId] = useState<string | null>(null);
  const from = total === 0 ? 0 : page * pageSize + 1;
  const to = Math.min(total, page * pageSize + channels.length);
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        One list for every provider. The same channel name is shown once, using a source the browser can play. If that
        stream fails on the wall, another source for that channel is tried automatically.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-48 flex-1 space-y-1">
          <Label htmlFor="live-tv-search">Search channels</Label>
          <Input id="live-tv-search" value={search} onChange={(event) => onSearch(event.target.value)} placeholder="Name, group, or tvg-id" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="live-tv-group">Group</Label>
          <select
            id="live-tv-group"
            className="h-11 rounded-lg border bg-background px-2 text-sm"
            value={group ?? "__all"}
            onChange={(event) => {
              const value = event.target.value;
              onGroup(value === "__all" ? null : value === "__none" ? "" : value);
            }}
          >
            <option value="__all">All groups</option>
            {groups.map((item) => (
              <option key={item.title || "__none"} value={item.title || "__none"}>
                {(item.title || "Ungrouped") + ` (${item.count})`}
              </option>
            ))}
          </select>
        </div>
        <Button type="button" variant={favoritesOnly ? "default" : "outline"} onClick={() => onFavorites(!favoritesOnly)}>
          Favorites
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        {total === 0 ? "No channels match." : `Showing ${from}–${to} of ${total}`}
      </p>
      <ul aria-label="Channels" className="max-h-[32rem] space-y-2 overflow-y-auto pr-1">
        {channels.map((channel, index) => {
          const globalIndex = page * pageSize + index;
          const onWall = channel.id === selectedId || (Boolean(selectedName) && channel.name === selectedName);
          const issue = playbackIssueCopy(channel.playbackCode);
          return (
            <li
              key={channel.id}
              draggable={!disabled}
              onDragStart={() => setDragId(channel.id)}
              onDragOver={(event) => event.preventDefault()}
              onDrop={() => {
                if (!dragId) return;
                const fromIndex = channels.findIndex((item) => item.id === dragId);
                const toIndex = channels.findIndex((item) => item.id === channel.id);
                setDragId(null);
                if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;
                onReorder(reorderItems(channels, fromIndex, toIndex));
              }}
              className={`flex flex-wrap items-center gap-2 rounded-lg border p-2 ${onWall ? "border-primary" : ""}`}
              style={{ contentVisibility: "auto" }}
            >
              <div className="flex gap-1">
                <Button type="button" size="sm" variant="outline" aria-label={`Move ${channel.name} up`} disabled={disabled || globalIndex === 0} onClick={() => onMove(channel.id, -1)}>
                  Up
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label={`Move ${channel.name} down`}
                  disabled={disabled || globalIndex >= total - 1}
                  onClick={() => onMove(channel.id, 1)}
                >
                  Down
                </Button>
                <span className="flex h-7 w-7 items-center justify-center text-lg select-none" aria-hidden>
                  ⋮⋮
                </span>
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{channel.name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {channel.groupTitle || "Ungrouped"}
                  {channel.tvgId ? ` · ${channel.tvgId}` : ""}
                  {channel.nowTitle ? ` · Now ${channel.nowTitle}${clock(channel.nowStop)}` : ""}
                  {channel.nextTitle ? ` · Next ${channel.nextTitle}${clock(channel.nextStart)}` : ""}
                </p>
                {onWall ? <p className="text-xs font-medium">Playing on wall</p> : null}
                {playbackDeliveryLabel(channel.playbackCode) ? (
                  <p className="text-xs font-medium">{playbackDeliveryLabel(channel.playbackCode)}</p>
                ) : null}
                {issue ? (
                  <p className="text-xs text-destructive">
                    {issue.message} {issue.suggestion}
                  </p>
                ) : null}
              </div>
              <Button type="button" size="sm" variant={channel.favorite ? "default" : "outline"} disabled={disabled} onClick={() => onFavorite(channel.id, !channel.favorite)}>
                {channel.favorite ? "Favorited" : "Favorite"}
              </Button>
              <Button type="button" size="sm" disabled={disabled || channel.playbackCode === "drm" || channel.playbackCode === "unsupported"} onClick={() => onPlay(channel.id)}>
                {channel.playbackCode === "drm" || channel.playbackCode === "unsupported" ? "Cannot play here" : onWall ? "Playing on wall" : "Play on wall"}
              </Button>
            </li>
          );
        })}
      </ul>
      <div className="flex gap-2">
        <Button type="button" variant="outline" disabled={page <= 0} onClick={() => onPage(page - 1)}>
          Previous
        </Button>
        <Button type="button" variant="outline" disabled={page + 1 >= pageCount} onClick={() => onPage(page + 1)}>
          Next
        </Button>
        <p className="self-center text-sm text-muted-foreground">
          Page {page + 1} of {pageCount}
        </p>
      </div>
    </div>
  );
}

function clock(iso: string | null) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return ` ${date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
}
