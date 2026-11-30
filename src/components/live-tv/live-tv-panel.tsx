"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  deleteLiveTvPlaylistAction,
  moveLiveTvChannelAction,
  reorderLiveTvChannelsAction,
  saveLiveTvPlaylistAction,
  searchLiveTvChannelsAction,
  setLiveTvFavoriteAction,
  setLiveTvPlaybackAction,
  setLiveTvProxyAction,
  setLiveTvRefreshIntervalAction,
  updateLiveTvPlaylistAction,
} from "@/actions/live-tv";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { StremioPanel } from "@/components/live-tv/stremio-panel";
import { LIVE_TV_FPS, LIVE_TV_HEIGHT, LIVE_TV_WIDTH } from "@/lib/constants";
import type { LiveTvChannelRow, LiveTvGroupOption, LiveTvPlaylistCard, LiveTvSnapshot } from "@/lib/live-tv/admin-data";
import { reorderItems } from "@/lib/audience/order";
import type { LiveTvBackground } from "@/lib/live-tv/share";

export function LiveTvPanel({
  snapshot,
  message,
  solidUrl,
  transparentUrl,
  canControl,
  standalone = false,
}: {
  snapshot: LiveTvSnapshot | null;
  message: string | null;
  solidUrl: string | null;
  transparentUrl: string | null;
  canControl: boolean;
  standalone?: boolean;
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
      standalone={standalone}
    />
  );
}

function LiveTvControls({
  snapshot,
  solidUrl,
  transparentUrl,
  canControl,
  standalone,
}: {
  snapshot: LiveTvSnapshot;
  solidUrl: string | null;
  transparentUrl: string | null;
  canControl: boolean;
  standalone: boolean;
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
  const [refreshing, setRefreshing] = useState<string | null>(null);
  const [volume, setVolume] = useState(Math.round(snapshot.settings.volume * 100));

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

  async function refreshPlaylist(playlistId: string) {
    if (!canControl) return;
    setRefreshing(playlistId);
    let resumeToken: string | null = null;
    try {
      for (let step = 0; step < 40; step += 1) {
        const response = await fetch("/api/staff/live-tv/refresh", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ playlistId, resumeToken }),
        });
        const body = (await response.json()) as {
          ok?: boolean;
          done?: boolean;
          busy?: boolean;
          message?: string;
          resumeToken?: string;
        };
        if (!body.ok || body.busy) {
          toast.error(body.message ?? "The playlist could not be refreshed.");
          return;
        }
        if (body.done) {
          toast.success(body.message ?? "Playlist refreshed.");
          router.refresh();
          return;
        }
        resumeToken = body.resumeToken ?? null;
      }
      toast.error("The playlist is still loading. Run refresh again to continue.");
    } finally {
      setRefreshing(null);
    }
  }

  const pageCount = Math.max(1, Math.ceil(total / snapshot.pageSize));

  return (
    <section className="space-y-4 rounded-xl border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold">Live TV</h2>
          <p className="max-w-3xl text-sm text-muted-foreground">
            A separate OBS browser source for this venue. It follows the channel you pick here, including after a
            reload. Playlist and guide links stay on the server.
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
        <Button type="button" disabled={!canControl || pending || (!snapshot.settings.selectedChannelId && !snapshot.settings.externalTitle)} onClick={() => run(() => setLiveTvPlaybackAction({ playing: true }))}>
          Play
        </Button>
        <Button type="button" variant="outline" disabled={!canControl || pending} onClick={() => run(() => setLiveTvPlaybackAction({ playing: false }))}>
          Stop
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
        <p className="text-sm text-muted-foreground">
          {snapshot.settings.playing ? "On air" : "Stopped"}
          {snapshot.settings.selectedName ? ` · ${snapshot.settings.selectedName}` : ""}
          {snapshot.settings.nowTitle ? ` · Now ${snapshot.settings.nowTitle}` : ""}
          {snapshot.settings.nextTitle ? ` · Next ${snapshot.settings.nextTitle}` : ""}
        </p>
      </div>

      <Limitations proxyEnabled={snapshot.settings.proxyEnabled} />

      <ProxyForm
        enabled={snapshot.settings.proxyEnabled}
        hosts={snapshot.settings.proxyHosts}
        disabled={!canControl || pending}
        onSave={(enabled, hosts) => run(() => setLiveTvProxyAction({ enabled, hosts }))}
      />

      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const minutes = Number(data.get("minutes"));
          run(() => setLiveTvRefreshIntervalAction({ minutes }));
        }}
      >
        <div className="space-y-1">
          <Label htmlFor="live-tv-interval">Refresh playlists every</Label>
          <Input
            id="live-tv-interval"
            name="minutes"
            type="number"
            min={15}
            max={1440}
            defaultValue={snapshot.settings.refreshIntervalMinutes}
            className="w-28"
            disabled={!canControl}
          />
        </div>
        <span className="pb-2 text-sm text-muted-foreground">minutes</span>
        <Button type="submit" variant="outline" disabled={!canControl || pending}>
          Save interval
        </Button>
      </form>

      <StremioPanel
        connected={snapshot.stremio.connected}
        emailHint={snapshot.stremio.emailHint}
        needsMigration={snapshot.stremio.needsMigration}
        disabled={!canControl || pending}
      />

      <PlaylistForm
        disabled={!canControl || pending}
        onSave={async (input) => {
          const result = await saveLiveTvPlaylistAction(input);
          if (!result.ok) toast.error(result.message);
          else {
            toast.success(result.message);
            router.refresh();
          }
          return result.ok;
        }}
      />

      <div className="space-y-3">
        {snapshot.playlists.length === 0 ? (
          <p className="text-sm text-muted-foreground">No playlists yet.</p>
        ) : (
          snapshot.playlists.map((playlist) => (
            <PlaylistCard
              key={playlist.id}
              playlist={playlist}
              disabled={!canControl || pending}
              refreshing={refreshing === playlist.id}
              onRefresh={() => void refreshPlaylist(playlist.id)}
              onDelete={() => run(() => deleteLiveTvPlaylistAction({ playlistId: playlist.id }))}
              onReplace={(input) => run(() => updateLiveTvPlaylistAction({ playlistId: playlist.id, ...input }))}
            />
          ))
        )}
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
        selectedId={snapshot.settings.selectedChannelId}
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

function Limitations({ proxyEnabled }: { proxyEnabled: boolean }) {
  return (
    <div className="space-y-2 rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
      <p className="font-medium text-foreground">Playback limits</p>
      <ul className="list-disc space-y-1 pl-5">
        <li>HLS plays with hls.js. MP4 and other direct files play in the video element. DRM (Widevine, FairPlay, PlayReady) will not play.</li>
        <li>The OBS page is HTTPS. Browsers block HTTP video on that page. Use an HTTPS stream, or turn on the optional proxy.</li>
        <li>Many providers omit CORS headers, so the browser refuses a valid stream. The player then shows the FloBama frame and retries.</li>
        <li>
          The optional proxy is off until you turn it on. It is {proxyEnabled ? "on" : "off"} right now. Vercel ends each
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
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" checked={on} disabled={disabled} onChange={(event) => setOn(event.target.checked)} />
        Optional server proxy
      </label>
      <Label htmlFor="live-tv-hosts">Extra hosts (one per line)</Label>
      <Textarea id="live-tv-hosts" value={text} disabled={disabled} onChange={(event) => setText(event.target.value)} placeholder="cdn.example.com" />
      <Button type="button" variant="outline" disabled={disabled} onClick={() => onSave(on, text)}>
        Save proxy
      </Button>
    </div>
  );
}

function PlaylistForm({
  disabled,
  onSave,
}: {
  disabled: boolean;
  onSave: (input: { label?: string; sourceUrl?: string; sourceText?: string; epgUrl?: string }) => Promise<boolean>;
}) {
  const [label, setLabel] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [sourceText, setSourceText] = useState("");
  const [epgUrl, setEpgUrl] = useState("");
  return (
    <form
      className="space-y-3 rounded-lg border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void onSave({
          label,
          sourceUrl: sourceUrl.trim() || undefined,
          sourceText: sourceText.trim() || undefined,
          epgUrl: epgUrl.trim() || undefined,
        }).then((saved) => {
          if (!saved) return;
          setSourceUrl("");
          setSourceText("");
          setEpgUrl("");
        });
      }}
    >
      <h3 className="font-medium">Add a playlist</h3>
      <div className="space-y-1">
        <Label htmlFor="live-tv-label">Label</Label>
        <Input id="live-tv-label" value={label} disabled={disabled} onChange={(event) => setLabel(event.target.value)} placeholder="Live" />
      </div>
      <div className="space-y-1">
        <Label htmlFor="live-tv-url">Playlist URL</Label>
        <Input
          id="live-tv-url"
          type="password"
          autoComplete="off"
          value={sourceUrl}
          disabled={disabled}
          onChange={(event) => setSourceUrl(event.target.value)}
          placeholder="https://host/u/…/live/playlist.m3u8"
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="live-tv-paste">Or paste M3U text</Label>
        <Textarea id="live-tv-paste" value={sourceText} disabled={disabled} onChange={(event) => setSourceText(event.target.value)} placeholder="#EXTM3U" />
      </div>
      <div className="space-y-1">
        <Label htmlFor="live-tv-epg">Guide URL (optional XMLTV, gzip is fine)</Label>
        <Input
          id="live-tv-epg"
          type="password"
          autoComplete="off"
          value={epgUrl}
          disabled={disabled}
          onChange={(event) => setEpgUrl(event.target.value)}
          placeholder="https://host/u/…/live/epg.xml.gz"
        />
      </div>
      <Button type="submit" disabled={disabled}>
        Save playlist
      </Button>
    </form>
  );
}

function PlaylistCard({
  playlist,
  disabled,
  refreshing,
  onRefresh,
  onDelete,
  onReplace,
}: {
  playlist: LiveTvPlaylistCard;
  disabled: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  onDelete: () => void;
  onReplace: (input: { label?: string; sourceUrl?: string; sourceText?: string; epgUrl?: string; clearEpg?: boolean }) => void;
}) {
  const [sourceUrl, setSourceUrl] = useState("");
  const [epgUrl, setEpgUrl] = useState("");
  const [sourceText, setSourceText] = useState("");
  return (
    <article className="space-y-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">{playlist.label}</h3>
        <p className="text-sm text-muted-foreground">
          {playlist.lastChannelCount} channels
          {playlist.lastRefreshedAt ? ` · refreshed ${new Date(playlist.lastRefreshedAt).toLocaleString()}` : ""}
        </p>
      </div>
      {playlist.maskedSourceUrl ? (
        <p className="font-mono text-xs break-all text-muted-foreground">{playlist.maskedSourceUrl}</p>
      ) : (
        <p className="text-sm text-muted-foreground">Pasted playlist. The text stays on the server.</p>
      )}
      {playlist.maskedEpgUrl ? (
        <p className="font-mono text-xs break-all text-muted-foreground">Guide · {playlist.maskedEpgUrl}</p>
      ) : (
        <p className="text-sm text-muted-foreground">No guide link.</p>
      )}
      {playlist.lastError ? <p className="text-sm text-destructive">{playlist.lastError}</p> : null}
      {playlist.lastEpgError ? <p className="text-sm text-destructive">Guide: {playlist.lastEpgError}</p> : null}
      {playlist.lastEpgAt && !playlist.lastEpgError ? (
        <p className="text-sm text-muted-foreground">Guide updated {new Date(playlist.lastEpgAt).toLocaleString()}.</p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={disabled || refreshing} onClick={onRefresh}>
          {refreshing ? "Refreshing…" : "Refresh"}
        </Button>
        <Button type="button" variant="ghost" disabled={disabled} onClick={onDelete}>
          Remove
        </Button>
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        <Input
          aria-label={`Replace playlist link for ${playlist.label}`}
          type="password"
          autoComplete="off"
          value={sourceUrl}
          disabled={disabled}
          placeholder="Replace playlist link"
          onChange={(event) => setSourceUrl(event.target.value)}
        />
        <Input
          aria-label={`Replace guide link for ${playlist.label}`}
          type="password"
          autoComplete="off"
          value={epgUrl}
          disabled={disabled}
          placeholder="Replace guide link"
          onChange={(event) => setEpgUrl(event.target.value)}
        />
      </div>
      <Textarea
        aria-label={`Replace pasted playlist for ${playlist.label}`}
        value={sourceText}
        disabled={disabled}
        placeholder="Replace with pasted M3U text"
        onChange={(event) => setSourceText(event.target.value)}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={disabled || (!sourceUrl.trim() && !epgUrl.trim() && !sourceText.trim())}
          onClick={() => {
            onReplace({
              sourceUrl: sourceUrl.trim() || undefined,
              epgUrl: epgUrl.trim() || undefined,
              sourceText: sourceText.trim() || undefined,
            });
            setSourceUrl("");
            setEpgUrl("");
            setSourceText("");
          }}
        >
          Replace saved links
        </Button>
        {playlist.hasEpg ? (
          <Button type="button" variant="ghost" disabled={disabled} onClick={() => onReplace({ clearEpg: true })}>
            Remove guide link
          </Button>
        ) : null}
      </div>
    </article>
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
              className={`flex flex-wrap items-center gap-2 rounded-lg border p-2 ${
                channel.id === selectedId ? "border-primary" : ""
              }`}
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
              </div>
              <Button type="button" size="sm" variant={channel.favorite ? "default" : "outline"} disabled={disabled} onClick={() => onFavorite(channel.id, !channel.favorite)}>
                {channel.favorite ? "Favorited" : "Favorite"}
              </Button>
              <Button type="button" size="sm" disabled={disabled} onClick={() => onPlay(channel.id)}>
                {channel.id === selectedId ? "On air" : "Play"}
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
