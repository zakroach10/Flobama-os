"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  connectStremioAction,
  disconnectStremioAction,
  getStremioMetaAction,
  listStremioAddonsAction,
  playStremioStreamAction,
  refreshStremioManifestsAction,
  searchStremioTitlesAction,
  stremioStreamsAction,
} from "@/actions/live-tv-stremio";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  browseTargets,
  catalogKey as catalogKeyOf,
  catalogTypeLabel,
  filterByReleaseYear,
  filterLocalCatalog,
  genreOptions,
  groupEpisodes,
  STREMIO_SEARCH_DEBOUNCE_MS,
  type BrowseCatalog,
  type BrowseFilters,
  type BrowseType,
} from "@/lib/live-tv/stremio-browse";
import { groupByAddon } from "@/lib/live-tv/stremio-protocol";
import type { StremioCatalogItem, StremioStreamChoice } from "@/lib/live-tv/stremio";

type Addon = {
  id: string;
  name: string;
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

type ResultItem = StremioCatalogItem & {
  addonId: string;
  addonName: string;
  catalogId: string;
  catalogName: string;
  genres?: string[];
};

type Episode = {
  id: string;
  title: string;
  season: number | null;
  episode: number | null;
  thumbnailUrl: string | null;
};

type Meta = {
  name: string;
  description: string | null;
  year: string | null;
  posterUrl: string | null;
  backgroundUrl: string | null;
  videos: Episode[];
};

type StreamRow = StremioStreamChoice & { addonName: string; addonId: string; description: string };

type Preview = {
  addons: Addon[];
  items: ResultItem[];
  streams: StreamRow[];
  metas: Record<string, Meta>;
};

const selectClass = "h-11 max-w-full rounded-lg border bg-background px-2";

export function StremioPanel({
  connected,
  emailHint,
  needsMigration,
  disabled,
  preview,
}: {
  connected: boolean;
  emailHint: string | null;
  needsMigration: boolean;
  disabled: boolean;
  preview?: Preview;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [addons, setAddons] = useState<Addon[] | null>(preview?.addons ?? null);
  const [type, setType] = useState<BrowseType>("");
  const [addonId, setAddonId] = useState("");
  const openingCatalog = preview?.addons.flatMap((addon) =>
    addon.catalogs.filter((catalog) => !catalog.searchRequired).map((catalog) => ({ addonId: addon.id, ...catalog })),
  )[0];
  const [catalogKey, setCatalogKey] = useState(openingCatalog ? catalogKeyOf(openingCatalog) : "");
  const [genre, setGenre] = useState("");
  const [year, setYear] = useState("");
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const seeded = preview && openingCatalog
    ? filterLocalCatalog(preview.items, flattenCatalogs(preview.addons), {
        query: "",
        type: "",
        addonId: "",
        catalogKey: catalogKeyOf(openingCatalog),
        genre: "",
      })
    : [];
  const [items, setItems] = useState<ResultItem[]>(seeded);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(seeded.length > 0);
  const [canLoadMore, setCanLoadMore] = useState(seeded.length > 0);
  const [nextSkip, setNextSkip] = useState(0);
  const [meta, setMeta] = useState<Meta | null>(preview ? null : null);
  const [picked, setPicked] = useState<ResultItem | null>(null);
  const [episodeId, setEpisodeId] = useState("");
  const [streams, setStreams] = useState<StreamRow[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const requestId = useRef(0);
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const openedRef = useRef(false);

  const catalogs = useMemo(() => flattenCatalogs(addons ?? []), [addons]);
  const catalogChoices = catalogs.filter((catalog) => (!type || catalog.type === type) && (!addonId || catalog.addonId === addonId));
  const activeCatalog = catalogChoices.some((catalog) => catalogKeyOf(catalog) === catalogKey) ? catalogKey : "";
  const genres = genreOptions(catalogs, { query: "", type, addonId, catalogKey: activeCatalog });
  const activeGenre = genres.find((item) => item.toLowerCase() === genre.toLowerCase()) ?? "";
  const shown = filterByReleaseYear(items, year);
  const groups = groupByAddon(streams);
  const waiting = query.trim() !== debouncedQuery;
  const seasons = meta ? groupEpisodes(meta.videos) : [];

  useEffect(() => {
    const handle = window.setTimeout(() => setDebouncedQuery(query.trim()), STREMIO_SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
  }, [query]);

  useEffect(() => {
    if (openedRef.current || preview || !connected || !detailsRef.current) return;
    detailsRef.current.open = true;
    openedRef.current = true;
  }, [connected, preview]);

  useEffect(() => {
    if (preview || !connected || needsMigration) return;
    let cancelled = false;
    void (async () => {
      const result = await listStremioAddonsAction();
      if (cancelled) return;
      if (!result.ok) toast.error(result.message);
      else setAddons(result.addons);
    })();
    return () => {
      cancelled = true;
    };
  }, [connected, needsMigration, preview]);

  useEffect(() => {
    if (!addons && !preview) return;
    const id = requestId.current + 1;
    requestId.current = id;
    const source = preview?.addons ?? addons ?? [];
    const available = flattenCatalogs(source);
    const nextFilters: BrowseFilters = {
      query: debouncedQuery,
      type,
      addonId,
      catalogKey: activeCatalog,
      genre: activeGenre,
    };
    const targets = browseTargets(available, nextFilters);
    const handle = window.setTimeout(() => {
      if (requestId.current !== id) return;
      if (targets.length === 0) {
        setItems([]);
        setCanLoadMore(false);
        setNextSkip(0);
        setLoading(false);
        setSearched(Boolean(debouncedQuery || activeCatalog));
        setMeta(null);
        setStreams([]);
        setPicked(null);
        return;
      }
      if (preview) {
        const next = filterLocalCatalog(preview.items, available, nextFilters).filter((item) => {
          if (!activeGenre || !item.genres?.length) return true;
          return item.genres.some((itemGenre) => itemGenre.toLowerCase() === activeGenre.toLowerCase());
        });
        setItems(next);
        setCanLoadMore(targets.some((catalog) => catalog.skipSupported) && next.length > 0);
        setNextSkip(next.length);
        setSearched(true);
        setLoading(false);
        setMeta(null);
        setStreams([]);
        setPicked(null);
        return;
      }
      setLoading(true);
      void (async () => {
        const result = await searchStremioTitlesAction({
          query: debouncedQuery,
          type,
          addonId,
          catalogKey: activeCatalog,
          genre: activeGenre,
          skip: 0,
        });
        if (requestId.current !== id) return;
        setLoading(false);
        setSearched(true);
        setMeta(null);
        setStreams([]);
        setPicked(null);
        if (!result.ok) {
          toast.error(result.message);
          setItems([]);
          setCanLoadMore(false);
          return;
        }
        setItems(result.items);
        setCanLoadMore(result.canLoadMore && result.items.length > 0);
        setNextSkip(result.nextSkip);
      })();
    }, 0);
    return () => window.clearTimeout(handle);
  }, [addons, preview, debouncedQuery, type, addonId, activeCatalog, activeGenre]);

  async function loadMore() {
    const id = requestId.current;
    if (preview) {
      setCanLoadMore(false);
      return;
    }
    setLoading(true);
    const result = await searchStremioTitlesAction({
      query: debouncedQuery,
      type,
      addonId,
      catalogKey: activeCatalog,
      genre: activeGenre,
      skip: nextSkip,
    });
    if (requestId.current !== id) return;
    setLoading(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    setItems((current) => dedupeItems([...current, ...result.items]));
    setCanLoadMore(result.canLoadMore && result.items.length > 0);
    setNextSkip(result.nextSkip);
  }

  async function openTitle(item: ResultItem) {
    setPicked(item);
    setEpisodeId("");
    setStreams([]);
    if (preview) {
      const nextMeta = preview.metas[`${item.type}:${item.id}`] ?? null;
      setMeta(nextMeta);
      const first = nextMeta?.videos[0];
      if (first) {
        setEpisodeId(first.id);
        setPicked({ ...item, id: first.id, name: playTitle(item.name, first) });
      }
      setStreams(preview.streams);
      return;
    }
    setDetailLoading(true);
    setMeta(null);
    const metaResult = await getStremioMetaAction({ addonId: item.addonId, videoType: item.type, videoId: item.id });
    if (!metaResult.ok) {
      setDetailLoading(false);
      toast.error(metaResult.message);
      return;
    }
    setMeta(metaResult.meta);
    const first = item.type === "series" ? metaResult.meta.videos[0] : undefined;
    const videoId = first?.id ?? item.id;
    const title = first ? playTitle(metaResult.meta.name, first) : item.name;
    if (first) setEpisodeId(first.id);
    setPicked({ ...item, id: videoId, name: title });
    const streamResult = await stremioStreamsAction({ videoType: item.type, videoId });
    setDetailLoading(false);
    if (!streamResult.ok) toast.error(streamResult.message);
    else setStreams(streamResult.streams);
  }

  async function chooseEpisode(video: Episode) {
    if (!picked || !meta) return;
    const next = { ...picked, id: video.id, name: playTitle(meta.name, video) };
    setPicked(next);
    setEpisodeId(video.id);
    if (preview) {
      setStreams(preview.streams);
      return;
    }
    setDetailLoading(true);
    const result = await stremioStreamsAction({ videoType: picked.type, videoId: video.id });
    setDetailLoading(false);
    if (!result.ok) toast.error(result.message);
    else setStreams(result.streams);
  }

  async function play(stream: StreamRow) {
    if (!picked || !stream.playable) return;
    if (preview) {
      toast.success(`Playing ${picked.name} on the wall.`);
      return;
    }
    setPending(true);
    const result = await playStremioStreamAction({
      addonId: stream.addonId,
      videoType: picked.type,
      videoId: picked.id,
      fingerprint: stream.fingerprint,
      title: picked.name,
    });
    setPending(false);
    if (!result.ok) toast.error(result.message);
    else {
      toast.success(result.message);
      router.refresh();
    }
  }

  const busy = disabled || pending || loading || detailLoading;

  return (
    <details ref={detailsRef} className="rounded-lg border p-3" open={preview ? true : undefined}>
      <summary className="cursor-pointer font-medium">Stremio movies, series, and Live TV</summary>
      <div className="mt-3 space-y-3 text-sm">
        <p className="text-muted-foreground">
          Browse movies, series, and the Live TV / Sports catalogs from the Flix-Streams addon, then send a
          web-playable stream to the wall. Live TV uses the same path as a title: catalog, details, then stream.
          After you change Live TV categories, filters, or events, use Refresh addon manifest so the saved catalogs
          are replaced.
          The password is sent only to Stremio and is not stored. Torrent and external streams stay listed and
          cannot play on the wall.
        </p>
        {needsMigration ? (
          <p className="text-muted-foreground">Apply supabase/migrations/20261130000077_live_tv_timeout_and_stremio_browser.sql before connecting an account.</p>
        ) : null}
        {connected || preview ? (
          <div className="flex flex-wrap items-center gap-2">
            <p>{preview ? "Preview account" : `Connected as ${emailHint}`}</p>
            {connected ? (
              <Button
                type="button"
                variant="outline"
                disabled={disabled || pending}
                onClick={() => {
                  setPending(true);
                  void (async () => {
                    const result = await refreshStremioManifestsAction();
                    setPending(false);
                    if (!result.ok) toast.error(result.message);
                    else {
                      toast.success(result.message);
                      const listed = await listStremioAddonsAction();
                      if (listed.ok) setAddons(listed.addons);
                      router.refresh();
                    }
                  })();
                }}
              >
                Refresh addon manifest
              </Button>
            ) : null}
            {connected ? (
              <Button
                type="button"
                variant="outline"
                disabled={disabled || pending}
                onClick={() => {
                  setPending(true);
                  void (async () => {
                    const result = await disconnectStremioAction();
                    setPending(false);
                    if (!result.ok) toast.error(result.message);
                    else {
                      toast.success(result.message);
                      setAddons(null);
                      setItems([]);
                      router.refresh();
                    }
                  })();
                }}
              >
                Disconnect
              </Button>
            ) : null}
          </div>
        ) : (
          <form
            className="grid gap-2 sm:grid-cols-2"
            onSubmit={(event) => {
              event.preventDefault();
              setPending(true);
              void (async () => {
                const result = await connectStremioAction({ email, password });
                setPending(false);
                if (!result.ok) toast.error(result.message);
                else {
                  toast.success(result.message);
                  setPassword("");
                  router.refresh();
                }
              })();
            }}
          >
            <div className="space-y-1">
              <Label htmlFor="stremio-email">Stremio email</Label>
              <Input id="stremio-email" type="email" autoComplete="off" value={email} disabled={disabled || pending} onChange={(event) => setEmail(event.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="stremio-password">Password</Label>
              <Input id="stremio-password" type="password" autoComplete="off" value={password} disabled={disabled || pending} onChange={(event) => setPassword(event.target.value)} />
            </div>
            <Button type="submit" disabled={disabled || pending}>Connect Stremio</Button>
          </form>
        )}

        {addons ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-48 flex-1 space-y-1">
                <span className="block text-sm font-medium">Title</span>
                <Input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search installed add-ons"
                  aria-label="Search titles"
                  disabled={disabled}
                />
              </label>
              <label className="space-y-1">
                <span className="block text-sm font-medium">Type</span>
                <select className={selectClass} aria-label="Type" value={type} onChange={(event) => setType(event.target.value as BrowseType)}>
                  <option value="">All catalogs</option>
                  <option value="movie">Movies</option>
                  <option value="series">Series</option>
                  <option value="tv">Live TV</option>
                  <option value="events">Events</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="block text-sm font-medium">Add-on</span>
                <select className={selectClass} aria-label="Add-on" value={addonId} onChange={(event) => { setAddonId(event.target.value); setCatalogKey(""); }}>
                  <option value="">All add-ons</option>
                  {addons.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
              </label>
              <label className="space-y-1">
                <span className="block text-sm font-medium">Catalog</span>
                <select className={selectClass} aria-label="Catalog" value={activeCatalog} onChange={(event) => setCatalogKey(event.target.value)}>
                  <option value="">All catalogs</option>
                  {catalogChoices.map((item) => (
                    <option key={`${item.addonId}:${catalogKeyOf(item)}`} value={catalogKeyOf(item)}>
                      {item.addonName} · {catalogTypeLabel(item.type)} · {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="block text-sm font-medium">Genre</span>
                <select className={selectClass} aria-label="Genre" value={activeGenre} disabled={genres.length === 0} onChange={(event) => setGenre(event.target.value)}>
                  <option value="">{genres.length === 0 ? "No genres declared" : "Any genre"}</option>
                  {genres.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </label>
              <label className="w-28 space-y-1">
                <span className="block text-sm font-medium">Year</span>
                <Input value={year} onChange={(event) => setYear(event.target.value)} placeholder="2019" inputMode="numeric" aria-label="Release year" disabled={disabled} />
              </label>
            </div>
            {waiting || loading ? <p role="status">Searching titles…</p> : null}
            {!waiting && !loading && !searched ? (
              <p className="text-muted-foreground">Search a title across installed add-ons, or pick a catalog.</p>
            ) : null}
            {!waiting && !loading && searched && shown.length === 0 ? (
              <p role="status">{items.length > 0 ? "No titles match that year." : "No titles match."}</p>
            ) : null}
            {shown.length > 0 ? (
              <ul aria-label="Stremio titles" aria-busy={loading} className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {shown.map((item) => (
                  <li key={`${item.addonId}:${item.catalogId}:${item.type}:${item.id}`}>
                    <button type="button" className="w-full text-left" onClick={() => void openTitle(item)} disabled={disabled}>
                      {item.posterUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={item.posterUrl} alt="" className="aspect-[2/3] w-full rounded-md object-cover" />
                      ) : (
                        <span className="flex aspect-[2/3] items-center justify-center rounded-md bg-muted px-2 text-center text-xs">No poster</span>
                      )}
                      <span className="mt-1 block truncate font-medium">{item.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {[item.year, catalogTypeLabel(item.type), item.addonName].filter(Boolean).join(" · ")}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            {canLoadMore && shown.length > 0 ? (
              <Button type="button" variant="outline" disabled={busy} onClick={() => void loadMore()}>
                Load more
              </Button>
            ) : null}
          </div>
        ) : connected ? (
          <p role="status">Loading add-ons…</p>
        ) : null}

        {meta ? (
          <article aria-label="Title details" className="space-y-3 rounded-md border p-3">
            <h3 className="text-base font-semibold">{meta.name}</h3>
            {meta.year ? <p className="text-muted-foreground">{meta.year}</p> : null}
            {meta.description ? <p className="text-muted-foreground">{meta.description}</p> : null}
            {seasons.length > 0 ? (
              <EpisodePicker
                key={seasons.map((season) => season.label).join("|")}
                seasons={seasons}
                episodeId={episodeId}
                disabled={busy}
                onPick={(video) => void chooseEpisode(video)}
              />
            ) : null}
            {detailLoading ? <p role="status">Loading streams…</p> : null}
            {groups.length > 0 ? (
              <div className="space-y-3" aria-label="Stremio streams">
                {groups.map((group) => (
                  <section key={group.addonId}>
                    <h4 className="font-medium">{group.addonName}</h4>
                    <ul className="space-y-2">
                      {group.streams.map((stream, index) => {
                        const reasonId = `stremio-stream-reason-${group.addonId}-${index}`;
                        return (
                          <li key={`${stream.addonId}:${stream.fingerprint}:${index}`} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2">
                            <div>
                              <p className="font-medium">{stream.label}</p>
                              {stream.description ? <p className="text-xs text-muted-foreground">{stream.description}</p> : null}
                              {stream.reason ? <p id={reasonId} className="text-xs text-muted-foreground">{stream.reason}</p> : null}
                              {stream.playable && !stream.reason ? (
                                <p className="text-xs text-muted-foreground">{stream.kind === "youtube" ? "YouTube embed" : `Web playable ${stream.kind === "hls" ? "HLS" : "file"}`}</p>
                              ) : null}
                            </div>
                            <Button
                              type="button"
                              size="sm"
                              disabled={!stream.playable || busy}
                              aria-describedby={stream.reason ? reasonId : undefined}
                              onClick={() => void play(stream)}
                            >
                              Play on wall
                            </Button>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                ))}
              </div>
            ) : null}
          </article>
        ) : detailLoading ? (
          <p role="status">Loading details…</p>
        ) : null}
      </div>
    </details>
  );
}

function EpisodePicker({
  seasons,
  episodeId,
  disabled,
  onPick,
}: {
  seasons: { label: string; episodes: Episode[] }[];
  episodeId: string;
  disabled: boolean;
  onPick: (video: Episode) => void;
}) {
  const [season, setSeason] = useState(seasons[0]?.label ?? "");
  const active = seasons.find((item) => item.label === season) ?? seasons[0];
  return (
    <div className="space-y-2">
      {seasons.length > 1 ? (
        <label className="space-y-1">
          <span className="block text-sm font-medium">Season</span>
          <select className={selectClass} aria-label="Season" value={active?.label ?? ""} onChange={(event) => setSeason(event.target.value)}>
            {seasons.map((item) => <option key={item.label} value={item.label}>{item.label}</option>)}
          </select>
        </label>
      ) : null}
      <ul aria-label="Episodes" className="max-h-48 space-y-1 overflow-y-auto">
        {active?.episodes.map((video) => (
          <li key={video.id}>
            <button
              type="button"
              className="text-left underline aria-pressed:font-semibold"
              aria-pressed={video.id === episodeId}
              disabled={disabled}
              onClick={() => onPick(video)}
            >
              {episodeCaption(video)}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function flattenCatalogs(addons: Addon[]): BrowseCatalog[] {
  return addons.flatMap((addon) =>
    addon.catalogs.map((catalog) => ({
      addonId: addon.id,
      addonName: addon.name,
      ...catalog,
    })),
  );
}

function dedupeItems(items: ResultItem[]) {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = `${item.type}:${item.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function episodeCaption(video: Episode) {
  const code = video.season != null ? `S${video.season}E${video.episode ?? ""}` : "";
  return [code, video.title].filter(Boolean).join(" ");
}

function playTitle(name: string, video: Episode) {
  const caption = episodeCaption(video);
  const title = caption ? `${name} · ${caption}` : name;
  return title.slice(0, 200);
}
