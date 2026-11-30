"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  browseStremioCatalogAction,
  connectStremioAction,
  disconnectStremioAction,
  listStremioAddonsAction,
  playStremioStreamAction,
  stremioStreamsAction,
} from "@/actions/live-tv-stremio";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { StremioAddonSummary, StremioCatalogItem, StremioStreamChoice } from "@/lib/live-tv/stremio";

export function StremioPanel({
  connected,
  emailHint,
  needsMigration,
  disabled,
}: {
  connected: boolean;
  emailHint: string | null;
  needsMigration: boolean;
  disabled: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [addons, setAddons] = useState<StremioAddonSummary[] | null>(null);
  const [addonId, setAddonId] = useState("");
  const [catalogKey, setCatalogKey] = useState("");
  const [search, setSearch] = useState("");
  const [items, setItems] = useState<StremioCatalogItem[]>([]);
  const [streams, setStreams] = useState<Array<StremioStreamChoice & { addonName: string; addonId: string }>>([]);
  const [picked, setPicked] = useState<StremioCatalogItem | null>(null);

  function run(action: () => Promise<{ ok: boolean; message?: string }>, onOk?: () => void) {
    startTransition(async () => {
      const result = await action();
      if (!result.ok) toast.error(result.message ?? "Stremio request failed.");
      else {
        if (result.message) toast.success(result.message);
        onOk?.();
        router.refresh();
      }
    });
  }

  const addon = addons?.find((item) => item.id === addonId) ?? null;

  return (
    <details className="rounded-lg border p-3">
      <summary className="cursor-pointer font-medium">Stremio account (optional)</summary>
      <div className="mt-3 space-y-3 text-sm">
        <p className="text-muted-foreground">
          M3U playlists stay the normal way to fill Live TV. Stremio is a separate sign-in. The password is sent only
          to Stremio and is not stored. This uses the unofficial Stremio account API, which can change without notice.
          If you never connect, nothing here runs.
        </p>
        {needsMigration ? (
          <p className="text-muted-foreground">
            Apply supabase/migrations/20261130000076_live_tv_stremio.sql before connecting an account.
          </p>
        ) : null}
        {connected ? (
          <div className="flex flex-wrap items-center gap-2">
            <p>Connected as {emailHint}</p>
            <Button
              type="button"
              variant="outline"
              disabled={disabled || pending}
              onClick={() =>
                run(async () => disconnectStremioAction(), () => {
                  setAddons(null);
                  setItems([]);
                  setStreams([]);
                })
              }
            >
              Disconnect
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={disabled || pending}
              onClick={() =>
                startTransition(async () => {
                  const result = await listStremioAddonsAction();
                  if (!result.ok) toast.error(result.message);
                  else {
                    setAddons(result.addons);
                    setAddonId(result.addons[0]?.id ?? "");
                    setCatalogKey(result.addons[0]?.catalogs[0] ? catalogValue(result.addons[0].catalogs[0]) : "");
                  }
                })
              }
            >
              Load add-ons
            </Button>
          </div>
        ) : (
          <form
            className="grid gap-2 sm:grid-cols-2"
            onSubmit={(event) => {
              event.preventDefault();
              const nextEmail = email;
              const nextPassword = password;
              run(
                async () => connectStremioAction({ email: nextEmail, password: nextPassword }),
                () => setPassword(""),
              );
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
            <Button type="submit" disabled={disabled || pending}>
              Connect Stremio
            </Button>
          </form>
        )}
        {addons && addons.length === 0 ? <p className="text-muted-foreground">This account has no web catalogs.</p> : null}
        {addon ? (
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1">
              <Label htmlFor="stremio-addon">Add-on</Label>
              <select id="stremio-addon" className="h-11 rounded-lg border bg-background px-2" value={addonId} onChange={(event) => setAddonId(event.target.value)}>
                {addons?.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="stremio-catalog">Catalog</Label>
              <select id="stremio-catalog" className="h-11 rounded-lg border bg-background px-2" value={catalogKey} onChange={(event) => setCatalogKey(event.target.value)}>
                {addon.catalogs.map((catalog) => (
                  <option key={catalogValue(catalog)} value={catalogValue(catalog)}>
                    {catalog.type === "tv" || catalog.type === "channel" ? "Live TV · " : ""}
                    {catalog.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="stremio-search">Search</Label>
              <Input id="stremio-search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Optional" />
            </div>
            <Button
              type="button"
              disabled={disabled || pending || !catalogKey}
              onClick={() => {
                const catalog = addon.catalogs.find((item) => catalogValue(item) === catalogKey);
                if (!catalog) return;
                startTransition(async () => {
                  const result = await browseStremioCatalogAction({
                    addonId: addon.id,
                    catalogType: catalog.type as "tv" | "channel" | "movie" | "series",
                    catalogId: catalog.id,
                    search,
                  });
                  if (!result.ok) toast.error(result.message);
                  else {
                    setItems(result.items);
                    setStreams([]);
                    setPicked(null);
                  }
                });
              }}
            >
              Browse
            </Button>
          </div>
        ) : null}
        {items.length > 0 ? (
          <ul className="max-h-64 space-y-2 overflow-y-auto" aria-label="Stremio catalog">
            {items.map((item) => (
              <li key={`${item.type}:${item.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2">
                <div>
                  <p className="font-medium">{item.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {item.type}
                    {item.description ? ` · ${item.description}` : ""}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={disabled || pending}
                  onClick={() =>
                    startTransition(async () => {
                      setPicked(item);
                      const result = await stremioStreamsAction({ videoType: item.type, videoId: item.id });
                      if (!result.ok) toast.error(result.message);
                      else setStreams(result.streams);
                    })
                  }
                >
                  Streams
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
        {streams.length > 0 ? (
          <ul className="space-y-2" aria-label="Stremio streams">
            {streams.map((stream, index) => (
              <li key={`${stream.addonName}:${stream.fingerprint}:${index}`} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2">
                <div>
                  <p className="font-medium">
                    {stream.addonName} · {stream.label}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {stream.playable ? `Web playable ${stream.kind === "hls" ? "HLS" : "file"}` : stream.reason}
                  </p>
                </div>
                {stream.playable && picked ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={disabled || pending}
                    onClick={() =>
                      run(() =>
                        playStremioStreamAction({
                          addonId: stream.addonId,
                          videoType: picked.type,
                          videoId: picked.id,
                          fingerprint: stream.fingerprint,
                          title: picked.name,
                        }),
                      )
                    }
                  >
                    Play
                  </Button>
                ) : (
                  <span className="text-xs text-muted-foreground">Skipped</span>
                )}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </details>
  );
}

function catalogValue(catalog: { type: string; id: string }) {
  return `${catalog.type}:${catalog.id}`;
}
