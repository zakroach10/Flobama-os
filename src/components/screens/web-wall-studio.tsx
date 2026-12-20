"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { activateDefaultAdRollAction } from "@/actions/artist-led";
import { activateLedWallSceneAction } from "@/actions/led-wall";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { captureLedPosterFromMediaUrl } from "@/lib/screens/led-poster";
import { Input } from "@/components/ui/input";
import { useWallObsVisibility } from "@/components/screens/wall-obs-visibility";
import styles from "./web-wall-studio.module.css";
import { WALL_CUE_BINS, wallMonitorPlayback, type WallCueBin, type WallStudioCue } from "@/lib/screens/web-wall-studio";

type Props = {
  cues: WallStudioCue[];
  currentSceneId: string | null;
  currentPlaylistId: string | null;
  adRoll: { id: string; name: string } | null;
  currentLabel: string;
  runnerLabel: string;
  runnerOnline?: boolean;
  obsProgram: string | null;
  nextShow: string;
  scheduleHref: string;
  canTake: boolean;
  hostedPlaybackEnabled: boolean;
};

const CHUNK = 12;

function ProgramPicture({ cue }: { cue: WallStudioCue | undefined }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className={styles.player}>
      {!failed && cue?.visual?.kind === "image" ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img src={cue.visual.url} alt={cue.title} referrerPolicy="no-referrer" onError={() => setFailed(true)} className="absolute inset-0 size-full object-contain" />
      ) : !failed && cue?.visual?.kind === "video" ? (
        <video src={cue.visual.url} controls muted playsInline preload="metadata" poster={cue.visual.posterUrl} aria-label={`Stored preview of ${cue.title}`}
          onError={() => setFailed(true)} className="absolute inset-0 size-full object-contain" />
      ) : (
        <>
        {failed && cue?.visual?.posterUrl && (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img src={cue.visual.posterUrl} alt="" referrerPolicy="no-referrer"
            onError={(event) => { event.currentTarget.hidden = true; }}
            className="absolute inset-0 size-full object-contain opacity-50" />
        )}
        <p className="relative max-w-sm rounded bg-black/75 p-1.5 text-center text-xs leading-tight text-white/80 sm:p-2 sm:text-sm">
          {failed ? "The stored visual could not load." : cue?.bin === "obs" ? "OBS scenes do not have a web picture. Check OBS or the Mac monitor." :
            "No stored visual can be shown for the current program."}
        </p>
        </>
      )}
    </div>
  );
}

function WallThumbnail({ cue, selected }: { cue: WallStudioCue; selected: boolean }) {
  const visual = cue.visual;
  const imageRef = useRef<HTMLImageElement>(null);
  const [phase, setPhase] = useState<"source" | "capture" | "unavailable">("source");
  const [still, setStill] = useState<string | null>(null);
  const picture = phase === "source"
    ? visual?.kind === "image" ? visual.url : visual?.posterUrl
    : phase === "capture" ? still : null;
  const mediaUrl = visual?.url;
  const pictureError = visual?.kind === "video" && phase === "source" ? "capture" : "unavailable";
  const fallback = visual?.kind === "video" && ((phase === "capture" || phase === "source") && !picture);

  useEffect(() => {
    if (!selected || !fallback || !mediaUrl) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void captureLedPosterFromMediaUrl(mediaUrl, () => active).then((result) => {
        if (!active) return;
        if (result) { setStill(result); setPhase("capture"); }
        else setPhase("unavailable");
      }).catch(() => { if (active) setPhase("unavailable"); });
    }, 120);
    return () => { active = false; window.clearTimeout(timer); };
  }, [fallback, mediaUrl, selected]);

  useEffect(() => {
    const img = imageRef.current;
    // Cached failures can fire before hydration attaches React's error listener.
    if (picture && img?.complete && img.naturalWidth === 0) setPhase(pictureError);
  }, [picture, pictureError]);

  return <span className={styles.thumb} aria-hidden="true">
    {picture ? (
      /* eslint-disable-next-line @next/next/no-img-element */
      <img ref={imageRef} src={picture} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
        onError={() => setPhase(pictureError)}
        className="size-full object-contain" />
    ) : <span className="line-clamp-2 wrap-anywhere p-0.5">
      {phase === "unavailable" ? "Still unavailable" : fallback ? selected ? "Loading still…" : "Select for still" : cue.note}
    </span>}
  </span>;
}

export function WebWallStudio(props: Props) {
  const router = useRouter();
  const showObs = useWallObsVisibility();
  const bins = showObs ? WALL_CUE_BINS : WALL_CUE_BINS.filter(entry=>entry.id!=="obs");
  const firstBin = bins.find(section=>props.cues.some(cue=>cue.bin===section.id))?.id ?? "artists";
  const [selectedBin, setBin] = useState<WallCueBin | null>(null);
  const bin = selectedBin && bins.some(entry=>entry.id===selectedBin) ? selectedBin : firstBin;
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(CHUNK);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [report, setReport] = useState<{ forSelection: string; snapshot: NonNullable<ReturnType<typeof wallMonitorPlayback>> } | null>(null);
  const [stale, setStale] = useState(false);
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const [confirmAds, setConfirmAds] = useState(false);
  const [notice, setNotice] = useState<{ kind: "accepted" | "problem"; message: string } | null>(null);
  const selectionKey = `${props.currentSceneId ?? ""}:${props.currentPlaylistId ?? ""}`;
  const monitor = report?.forSelection === selectionKey ? report.snapshot : null;
  const configuredScene = props.cues.find((cue) => cue.id === props.currentSceneId);
  const active = monitor?.state === "configured" ? monitor.id : monitor?.state === "idle" && configuredScene?.visual ? null : props.currentSceneId;
  const program = props.cues.find((cue) => cue.id === active);
  const shownProgram = !showObs && program?.bin === "obs" ? undefined : program;
  const chosen = props.cues.find((cue) => cue.id === chosenId && cue.bin === bin);
  const visible = props.cues.filter((cue) => cue.bin === bin && `${cue.title} ${cue.note}`.toLowerCase().includes(query.trim().toLowerCase()));
  const activeBin = WALL_CUE_BINS.find((entry) => entry.id === bin)?.label ?? "Sources";

  useEffect(() => {
    if (!props.hostedPlaybackEnabled) return;
    let alive = true;
    let pending: AbortController | null = null;
    async function refresh() {
      if (document.hidden || pending) return;
      const request = new AbortController();
      pending = request;
      const timeout = window.setTimeout(() => request.abort(), 5_000);
      try {
        // Observes the existing published cloud state only. This is not an
        // iframe/player and cannot send any playback or YouTube-ended action.
        const response = await fetch("/api/public/v1/screens/led", { cache: "no-store", signal: request.signal });
        if (!response.ok) throw new Error("Wall state unavailable");
        const snapshot = wallMonitorPlayback(await response.json());
        if (!snapshot) throw new Error("Wall state unrecognized");
        if (alive) {
          setReport({ forSelection: selectionKey, snapshot });
          setStale(false);
        }
      } catch {
        if (alive) setStale(true);
      } finally {
        window.clearTimeout(timeout);
        pending = null;
      }
    }
    void refresh();
    const timer = window.setInterval(() => void refresh(), 8_000);
    const shown = () => { if (!document.hidden) void refresh(); };
    document.addEventListener("visibilitychange", shown);
    return () => {
      alive = false;
      pending?.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", shown);
    };
  }, [props.hostedPlaybackEnabled, selectionKey]);

  async function startAds() {
    if (busy.current || !props.adRoll || !props.canTake || props.adRoll.id === props.currentPlaylistId) return;
    busy.current = true;
    setConfirmAds(false);
    setSending(true);
    setNotice(null);
    try {
      const result = await activateDefaultAdRollAction(props.adRoll.id);
      if (result.ok) {
        setNotice({ kind: "accepted", message: `Ad Roll requested for “${props.adRoll.name}”. Check the wall to confirm playback.` });
        router.refresh();
      } else setNotice({ kind: "problem", message: result.message });
    } catch {
      setNotice({ kind: "problem", message: "Could not verify the Ad Roll request. Check the wall before trying again." });
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  async function take() {
    if (busy.current || !chosen || !props.canTake || chosen.id === active) return;
    const cue = chosen;
    busy.current = true;
    setSending(true);
    setNotice(null);
    try {
      const result = await activateLedWallSceneAction({ sceneId: cue.id });
      if (result.ok) {
        setNotice({ kind: "accepted", message: `Request accepted for “${cue.title}”. Check the wall to confirm playback.` });
        router.refresh();
      } else {
        setNotice({ kind: "problem", message: result.message });
      }
    } catch {
      setNotice({ kind: "problem", message: "Could not verify the request. Check the wall before trying again." });
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  return (
    <section className={styles.studio} aria-label="LED Wall production">
      <section className={styles.production} aria-label="Live production monitor">
        <div className={styles.programHeader}>
          <h2 className="truncate text-sm font-semibold sm:text-base">Live production</h2>
          <div className={styles.programActions}>
          {props.canTake && (props.adRoll ? (
            <Dialog open={confirmAds} onOpenChange={setConfirmAds}>
              <DialogTrigger render={<Button type="button" size="sm" className={styles.adRoll}
                disabled={sending || props.adRoll.id === props.currentPlaylistId} />}>
                {props.adRoll.id === props.currentPlaylistId ? "Ad Roll selected" : "Start Ad Roll"}
              </DialogTrigger>
              <DialogContent showCloseButton={false}>
                <DialogHeader>
                  <DialogTitle>Start Ad Roll?</DialogTitle>
                  <DialogDescription>This switches the LED Wall to “{props.adRoll.name}” and replaces the current cue. It ends active trivia. A running timer or performance can still take priority.</DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
                  <Button type="button" disabled={sending} onClick={() => void startAds()}>Start on wall</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          ) : <Link href={props.scheduleHref} className={styles.utility}>Ad Roll setup</Link>)}
          <details className={styles.programDetails}>
            <summary className={styles.utility} aria-label="Monitor and connection details">Details</summary>
            <div className={styles.monitorInfo}>
              <p>This preview may differ from what’s playing on the wall.</p>
              <p><span className="font-medium">Wall computer:</span> {showObs ? (props.obsProgram ? `OBS reports: ${props.obsProgram}` : props.runnerLabel) : props.runnerOnline ? "Booth connected" : "Booth not connected"}</p>
              <p><span className="font-medium">Next on the schedule:</span> {props.nextShow}</p>
              <Link href={props.scheduleHref} className={styles.utility}>Open schedule &amp; playlists</Link>
            </div>
          </details>
          </div>
        </div>
        <ProgramPicture key={active ?? "program-empty"} cue={shownProgram} />
        <div className={styles.programFooter}>
          <span className="min-w-0 truncate" title={program?.title ?? props.currentLabel}>{program?.title ?? props.currentLabel}</span>
          <span className="shrink-0 text-muted-foreground">
            {!props.hostedPlaybackEnabled || monitor?.state === "disabled" ? "Preview turned off" :
              stale ? "Last known preview" : monitor?.state === "configured" && monitor.mode === "playlist" ? "Estimated from playlist" : "Saved visual preview"}
          </span>
        </div>
      </section>

      <section className={styles.library} aria-label="Wall cue library">
        <div className={styles.bins} data-count={bins.length} role="group" aria-label="Visual categories">
          {bins.map((entry) => (
            <Button key={entry.id} type="button" variant={bin === entry.id ? "secondary" : "outline"}
              aria-pressed={bin === entry.id} disabled={sending}
              className={styles.bin}
              onClick={() => {
                setBin(entry.id);
                setQuery("");
                setLimit(CHUNK);
                setChosenId(null);
              }}>
              {entry.label}
            </Button>
          ))}
        </div>
        <div className={styles.browser}>
          <div className={styles.cueTools}>
            <Input type="search" aria-label={`Search ${activeBin}`} value={query}
              placeholder={`Search ${activeBin}`} className={styles.search} disabled={sending}
              onChange={(event) => { setQuery(event.target.value); setLimit(CHUNK); setChosenId(null); }} />
            {props.canTake && <Button type="button" className={styles.take}
              disabled={!chosen || sending || chosen.id === active} onClick={() => void take()}>
              {sending ? "Sending…" : chosen && chosen.id === active ? "Already selected" : "Show on wall"}
            </Button>}
          </div>
          <div className={styles.cueScroller} tabIndex={0} aria-label={`${activeBin} cue list`}>
            {visible.length ? <ul className={styles.cueGrid}>
              {visible.slice(0, limit).map((cue) => (
                <li key={cue.id} className="min-w-0">
                  <button type="button" aria-pressed={chosenId === cue.id} disabled={sending}
                    onClick={() => setChosenId(cue.id)}
                    className={styles.cue}>
                    <WallThumbnail key={cue.visual?.url ?? cue.id} cue={cue} selected={chosenId === cue.id} />
                    <span className="min-w-0 grow px-1.5 py-1">
                      <span className="block truncate text-xs font-medium sm:text-sm" title={cue.title}>{cue.title}</span>
                      <span className={styles.cueNote}>{cue.id === active ? "Set as wall cue" : cue.note}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul> : <p className="p-2 text-xs text-muted-foreground sm:text-sm">{query ? "No cues match your search." : "No enabled cues in this bin."}</p>}
            {limit < visible.length && <Button type="button" variant="outline" className="mt-1 min-h-10 w-full whitespace-normal"
              onClick={() => setLimit((previous) => previous + CHUNK)}>Show more cues</Button>}
          </div>
        </div>
        <p role={notice?.kind === "problem" ? "alert" : "status"} className={notice ? styles.notice : "sr-only"}>{notice?.message}</p>
      </section>
    </section>
  );
}
