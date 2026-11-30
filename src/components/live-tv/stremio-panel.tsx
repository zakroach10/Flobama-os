"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  browseStremioCatalogAction,
  connectStremioAction,
  disconnectStremioAction,
  getStremioMetaAction,
  listStremioAddonsAction,
  playStremioStreamAction,
  stremioStreamsAction,
} from "@/actions/live-tv-stremio";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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

type Meta = {
  name: string;
  description: string | null;
  posterUrl: string | null;
  backgroundUrl: string | null;
  videos: { id: string; title: string; season: number | null; episode: number | null; thumbnailUrl: string | null }[];
};

type StreamRow = StremioStreamChoice & { addonName: string; addonId: string; description: string };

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
  preview?: { addons: Addon[]; items: StremioCatalogItem[]; streams: StreamRow[]; meta?: Meta | null };
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [addons, setAddons] = useState<Addon[] | null>(preview?.addons ?? null);
  const [addonId, setAddonId] = useState(preview?.addons[0]?.id ?? "");
  const [catalogKey, setCatalogKey] = useState(preview?.addons[0]?.catalogs[0] ? catalogValue(preview.addons[0].catalogs[0]) : "");
  const [search, setSearch] = useState("");
  const [genre, setGenre] = useState("");
  const [skip, setSkip] = useState(0);
  const [items, setItems] = useState<StremioCatalogItem[]>(preview?.items ?? []);
  const [meta, setMeta] = useState<Meta | null>(preview?.meta ?? null);
  const [picked, setPicked] = useState<StremioCatalogItem | null>(preview?.items[0] ?? null);
  const [streams, setStreams] = useState<StreamRow[]>(preview?.streams ?? []);

  const addon = addons?.find((item) => item.id === addonId) ?? null;
  const catalog = addon?.catalogs.find((item) => catalogValue(item) === catalogKey) ?? null;
  const groups = groupByAddon(streams);

  function loadCatalog(nextSkip: number) {
    if (!addon || !catalog) return;
    startTransition(async () => {
      const result = await browseStremioCatalogAction({
        addonId: addon.id,
        catalogType: catalog.type,
        catalogId: catalog.id,
        search,
        genre,
        skip: nextSkip,
      });
      if (!result.ok) toast.error(result.message);
      else {
        setSkip(nextSkip);
        setItems(nextSkip > 0 ? (current) => [...current, ...result.items] : result.items);
        setMeta(null);
      }
    });
  }

  return (
    <details className="rounded-lg border p-3" open={Boolean(preview)}>
      <summary className="cursor-pointer font-medium">Stremio account (optional)</summary>
      <div className="mt-3 space-y-3 text-sm">
        <p className="text-muted-foreground">
          M3U playlists stay the normal way to fill Live TV. Stremio is a separate sign-in. The password is sent only
          to Stremio and is not stored. This uses the unofficial Stremio account API, which can change without notice.
          If you never connect, nothing here runs.
        </p>
        {needsMigration ? (
          <p className="text-muted-foreground">Apply supabase/migrations/20261130000077_live_tv_timeout_and_stremio_browser.sql before connecting an account.</p>
        ) : null}
        {connected || preview ? (
          <div className="flex flex-wrap items-center gap-2">
            <p>{preview ? "Preview" : `Connected as ${emailHint}`}</p>
            {connected ? (
              <Button type="button" variant="outline" disabled={disabled || pending} onClick={() => startTransition(async () => {
                const result = await disconnectStremioAction();
                if (!result.ok) toast.error(result.message);
                else {
                  toast.success(result.message);
                  setAddons(null);
                  router.refresh();
                }
              })}>
                Disconnect
              </Button>
            ) : null}
            {!preview ? (
              <Button type="button" variant="outline" disabled={disabled || pending} onClick={() => startTransition(async () => {
                const result = await listStremioAddonsAction();
                if (!result.ok) toast.error(result.message);
                else {
                  setAddons(result.addons);
                  setAddonId(result.addons[0]?.id ?? "");
                  setCatalogKey(result.addons[0]?.catalogs[0] ? catalogValue(result.addons[0].catalogs[0]) : "");
                }
              })}>
                Load add-ons
              </Button>
            ) : null}
          </div>
        ) : (
          <form className="grid gap-2 sm:grid-cols-2" onSubmit={(event) => {
            event.preventDefault();
            startTransition(async () => {
              const result = await connectStremioAction({ email, password });
              if (!result.ok) toast.error(result.message);
              else {
                toast.success(result.message);
                setPassword("");
                router.refresh();
              }
            });
          }}>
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
        {addon ? (
          <div className="flex flex-wrap items-end gap-2">
            <label className="space-y-1">
              <span className="block text-sm font-medium">Add-on</span>
              <select className="h-11 rounded-lg border bg-background px-2" value={addonId} onChange={(event) => setAddonId(event.target.value)}>
                {addons?.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-sm font-medium">Catalog</span>
              <select className="h-11 rounded-lg border bg-background px-2" value={catalogKey} onChange={(event) => setCatalogKey(event.target.value)}>
                {addon.catalogs.map((item) => <option key={catalogValue(item)} value={catalogValue(item)}>{item.type} · {item.name}</option>)}
              </select>
            </label>
            {catalog?.searchSupported || catalog?.searchRequired ? (
              <label className="space-y-1">
                <span className="block text-sm font-medium">Search</span>
                <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={catalog.searchRequired ? "Required" : "Optional"} />
              </label>
            ) : null}
            {catalog?.genreSupported ? (
              <label className="space-y-1">
                <span className="block text-sm font-medium">Genre</span>
                <select className="h-11 rounded-lg border bg-background px-2" value={genre} onChange={(event) => setGenre(event.target.value)}>
                  <option value="">Any</option>
                  {catalog.genres.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </label>
            ) : null}
            {!preview ? <Button type="button" disabled={disabled || pending} onClick={() => loadCatalog(0)}>Browse</Button> : null}
          </div>
        ) : null}
        {items.length > 0 ? (
          <ul aria-label="Stremio catalog" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {items.map((item) => (
              <li key={`${item.type}:${item.id}`}>
                <button type="button" className="w-full text-left" onClick={() => {
                  setPicked(item);
                  if (preview) return;
                  startTransition(async () => {
                    const result = await getStremioMetaAction({ addonId, videoType: item.type, videoId: item.id });
                    if (!result.ok) toast.error(result.message);
                    else setMeta(result.meta);
                    const streamsResult = await stremioStreamsAction({ videoType: item.type, videoId: item.id });
                    if (streamsResult.ok) setStreams(streamsResult.streams);
                  });
                }}>
                  {item.posterUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={item.posterUrl} alt="" className="aspect-[2/3] w-full rounded-md object-cover" />
                  ) : (
                    <div className="flex aspect-[2/3] items-center justify-center rounded-md bg-muted text-xs">No poster</div>
                  )}
                  <span className="mt-1 block truncate font-medium">{item.name}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {catalog?.skipSupported && items.length > 0 && !preview ? (
          <Button type="button" variant="outline" disabled={disabled || pending} onClick={() => loadCatalog(skip + items.length)}>More</Button>
        ) : null}
        {meta ? (
          <article className="space-y-2 rounded-md border p-3">
            <h3 className="text-base font-semibold">{meta.name}</h3>
            {meta.description ? <p className="text-muted-foreground">{meta.description}</p> : null}
            {meta.videos.length > 0 ? (
              <ul aria-label="Episodes" className="max-h-40 space-y-1 overflow-y-auto">
                {meta.videos.map((video) => (
                  <li key={video.id}>
                    <button type="button" className="text-left underline" onClick={() => {
                      if (!picked) return;
                      setPicked({ ...picked, id: video.id, name: video.title });
                      startTransition(async () => {
                        const result = await stremioStreamsAction({ videoType: picked.type, videoId: video.id });
                        if (result.ok) setStreams(result.streams);
                      });
                    }}>
                      {video.season != null ? `S${video.season}E${video.episode ?? ""} ` : ""}{video.title}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </article>
        ) : null}
        {groups.length > 0 ? (
          <div className="space-y-3" aria-label="Stremio streams">
            {groups.map((group) => (
              <section key={group.addonId}>
                <h3 className="font-medium">{group.addonName}</h3>
                <ul className="space-y-2">
                  {group.streams.map((stream, index) => (
                    <li key={`${stream.fingerprint}:${index}`} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2">
                      <div>
                        <p className="font-medium">{stream.label}</p>
                        <p className="text-xs text-muted-foreground">
                          {stream.description ? `${stream.description} · ` : ""}
                          {stream.playable
                            ? stream.kind === "youtube"
                              ? "YouTube embed"
                              : `Web playable ${stream.kind === "hls" ? "HLS" : "file"}`
                            : stream.reason}
                        </p>
                      </div>
                      {stream.playable && picked && !preview ? (
                        <Button type="button" size="sm" disabled={disabled || pending} onClick={() => startTransition(async () => {
                          const result = await playStremioStreamAction({
                            addonId: stream.addonId,
                            videoType: picked.type,
                            videoId: picked.id,
                            fingerprint: stream.fingerprint,
                            title: picked.name,
                          });
                          if (!result.ok) toast.error(result.message);
                          else {
                            toast.success(result.message);
                            router.refresh();
                          }
                        })}>
                          Play
                        </Button>
                      ) : (
                        <span className="text-xs text-muted-foreground">{stream.playable ? "Play" : "Needs Stremio local server"}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        ) : null}
      </div>
    </details>
  );
}

function catalogValue(catalog: { type: string; id: string }) {
  return `${catalog.type}:${catalog.id}`;
}
