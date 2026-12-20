"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { activateLedWallSceneAction } from "@/actions/led-wall";
import { getLedRunnerLinkAction, requestDisplaySafeRefreshAction } from "@/actions/display-devices";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export type DashboardLedScene = {
  id: string;
  title: string;
  detail: string;
  preview?: { kind: "image" | "video"; url: string };
};

export type DashboardRunnerStatus = {
  online: boolean;
  label: string;
  deviceId: string | null;
  programScene: string | null;
  pendingDownloads: number;
};

const PAGE_SIZE = 6;

export function LedWallControl({ scenes, activeSceneId, runner, canPushUpdate, canActivate, setupHref }: {
  scenes: DashboardLedScene[];
  activeSceneId: string | null;
  runner: DashboardRunnerStatus;
  canPushUpdate: boolean;
  canActivate: boolean;
  setupHref: string | null;
}) {
  const router = useRouter();
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [page, setPage] = useState(0);
  const [link, setLink] = useState<DashboardRunnerStatus | null>(runner);

  useEffect(() => setLink(runner), [runner]);
  useEffect(() => {
    let active = true;
    let checking = false;
    const timer = window.setInterval(async () => {
      if (checking) return;
      checking = true;
      try {
        const next = await getLedRunnerLinkAction();
        if (active) setLink(next);
      } catch {
        if (active) setLink(null);
      } finally {
        checking = false;
      }
    }, 8_000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  const selected = scenes.find((scene) => scene.id === previewId);
  const pageCount = Math.max(1, Math.ceil(scenes.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const visible = scenes.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);

  async function run(action: "activate" | "refresh") {
    const deviceId = link?.deviceId;
    if (busy.current ||
      (action === "activate" && (!canActivate || !selected || selected.id === activeSceneId)) ||
      (action === "refresh" && (!canPushUpdate || !deviceId))) return;
    busy.current = true;
    setPending(true);
    setError("");
    setNotice("");
    try {
      const result = action === "activate"
        ? await activateLedWallSceneAction({ sceneId: selected!.id })
        : await requestDisplaySafeRefreshAction({ deviceId: deviceId! });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      if (action === "activate") {
        setNotice(`Request accepted for “${selected!.title}”. Wall playback is not verified.`);
        setPreviewId(null);
        router.refresh();
      } else setNotice("Refresh requested. The wall computer has not confirmed it yet.");
    } catch {
      setError("Could not verify whether the request was accepted. Check the wall before retrying.");
    } finally {
      setPending(false);
      busy.current = false;
    }
  }

  return (
    <section className="flo-home-pane rounded-xl border bg-card p-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold">Wall scenes</h2>
          <p className="text-sm text-muted-foreground">{link?.label ?? "Wall connection status unavailable"}</p>
          {link?.online && link.programScene && <p className="text-xs text-muted-foreground">OBS reports: {link.programScene}</p>}
        </div>
        {setupHref && <Button variant="outline" size="sm" render={<Link href={setupHref} />}>Open LED Wall</Button>}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">Tap a scene to preview it. Preview never changes the wall.</p>
      <p role="status" className={notice ? "mt-2 text-sm" : "sr-only"}>{notice}</p>
      {error && !selected && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
      {scenes.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">No scenes are ready yet.</p> : (
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {visible.map((scene) => (
            <button type="button" key={scene.id} aria-label={`Preview ${scene.title}`} aria-haspopup="dialog" disabled={pending}
              onClick={() => { setError(""); setPreviewId(scene.id); }}
              className="min-h-14 min-w-0 rounded-lg border bg-background px-3 py-2 text-left hover:bg-muted disabled:opacity-60">
              <span className="block break-words text-sm font-medium">{scene.title}</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{scene.id === activeSceneId ? "Set as wall scene" : scene.detail}</span>
            </button>
          ))}
        </div>
      )}
      {pageCount > 1 && (
        <div className="mt-2 flex items-center justify-end gap-2">
          <Button type="button" variant="outline" size="sm" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>Previous</Button>
          <span className="text-xs text-muted-foreground">{safePage + 1} / {pageCount}</span>
          <Button type="button" variant="outline" size="sm" disabled={safePage >= pageCount - 1} onClick={() => setPage(safePage + 1)}>Next</Button>
        </div>
      )}
      {canPushUpdate && (
        <details className="mt-3 border-t pt-2">
          <summary className="cursor-pointer text-xs font-medium text-muted-foreground">Connection tools</summary>
          <Button type="button" className="mt-2" size="sm" variant="outline" disabled={pending || !link?.deviceId} onClick={() => void run("refresh")}>Request wall refresh</Button>
        </details>
      )}
      <Dialog open={Boolean(selected)} onOpenChange={(open) => { if (!open && !busy.current) setPreviewId(null); }}>
        {selected && (
          <DialogContent showCloseButton={!pending} className="max-h-[90dvh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Preview: {selected.title}</DialogTitle>
              <DialogDescription>{selected.detail}. This preview does not change the wall.</DialogDescription>
            </DialogHeader>
            {selected.preview?.kind === "image" ? (
              // The asset is already public media managed by the venue.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={selected.preview.url} alt={selected.title} referrerPolicy="no-referrer" className="max-h-[32svh] w-full rounded bg-black object-contain" />
            ) : selected.preview?.kind === "video" ? (
              <video src={selected.preview.url} controls muted playsInline preload="metadata" aria-label={selected.title} className="max-h-[32svh] w-full rounded bg-black" />
            ) : <p className="text-muted-foreground">No visual preview is available for this scene.</p>}
            {selected.id === activeSceneId && <p>This scene is already selected. Physical playback is not verified.</p>}
            {error && <p role="alert" className="text-destructive">{error}</p>}
            <DialogFooter>
              <DialogClose render={<Button type="button" variant="outline" disabled={pending} />}>Cancel</DialogClose>
              {canActivate && <Button type="button" disabled={pending || selected.id === activeSceneId} onClick={() => void run("activate")}>{pending ? "Sending…" : "Go live"}</Button>}
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </section>
  );
}
