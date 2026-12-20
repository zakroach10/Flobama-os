"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { activateLedWallSceneAction } from "@/actions/led-wall";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import styles from "./web-wall-studio.module.css";
import { WALL_CUE_BINS, wallMonitorPlayback, type WallCueBin, type WallStudioCue } from "@/lib/screens/web-wall-studio";

type Props = {
  cues: WallStudioCue[];
  currentSceneId: string | null;
  currentLabel: string;
  runnerLabel: string;
  obsProgram: string | null;
  nextShow: string;
  scheduleHref: string;
  canTake: boolean;
  hostedPlaybackEnabled: boolean;
};

const CHUNK = 12;

function Preview({ cue, program = false }: { cue: WallStudioCue | undefined; program?: boolean }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className={styles.player}>
      {!failed && cue?.visual?.kind === "image" ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img src={cue.visual.url} alt={cue.title} referrerPolicy="no-referrer" onError={() => setFailed(true)} className="absolute inset-0 size-full object-contain" />
      ) : !failed && cue?.visual?.kind === "video" ? (
        <video src={cue.visual.url} controls muted playsInline preload="metadata" aria-label={`Stored preview of ${cue.title}`}
          onError={() => setFailed(true)} className="absolute inset-0 size-full object-contain" />
      ) : (
        <p className="max-w-sm p-1.5 text-center text-xs leading-tight text-white/80 sm:p-2 sm:text-sm">
          {failed ? "The stored visual could not load." : cue?.bin === "obs" ? "OBS scenes do not have a web picture. Check OBS or the Mac monitor." :
            program ? "No stored visual can be shown for the current program." : "No stored image or video is available for this cue."}
        </p>
      )}
    </div>
  );
}

export function WebWallStudio(props: Props) {
  const router = useRouter();
  const [bin, setBin] = useState<WallCueBin>(() => WALL_CUE_BINS.find((section) => props.cues.some((cue) => cue.bin === section.id))?.id ?? "artists");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(CHUNK);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [report, setReport] = useState<{ forSelection: string | null; snapshot: NonNullable<ReturnType<typeof wallMonitorPlayback>> } | null>(null);
  const [stale, setStale] = useState(false);
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const [notice, setNotice] = useState<{ kind: "accepted" | "problem"; message: string } | null>(null);
  const monitor = report?.forSelection === props.currentSceneId ? report.snapshot : null;
  const configuredScene = props.cues.find((cue) => cue.id === props.currentSceneId);
  const active = monitor?.state === "configured" ? monitor.id : monitor?.state === "idle" && configuredScene?.visual ? null : props.currentSceneId;
  const program = props.cues.find((cue) => cue.id === active);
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
          setReport({ forSelection: props.currentSceneId, snapshot });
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
  }, [props.hostedPlaybackEnabled, props.currentSceneId]);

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
          <details className={styles.programDetails}>
            <summary className={styles.utility} aria-label="Monitor and connection details">Details</summary>
            <div className={styles.monitorInfo}>
              <p>Configured visual preview. Not a camera or OBS feed.</p>
              <p><span className="font-medium">Booth connection:</span> {props.obsProgram ? `OBS reports: ${props.obsProgram}` : props.runnerLabel}</p>
              <p><span className="font-medium">Next on the schedule:</span> {props.nextShow}</p>
              <Link href={props.scheduleHref} className={styles.utility}>Open schedule &amp; playlists</Link>
            </div>
          </details>
        </div>
        <Preview key={active ?? "program-empty"} cue={program} program />
        <div className={styles.programFooter}>
          <span className="min-w-0 truncate" title={program?.title ?? props.currentLabel}>{program?.title ?? props.currentLabel}</span>
          <span className="shrink-0 text-muted-foreground">
            {!props.hostedPlaybackEnabled || monitor?.state === "disabled" ? "Hosted monitor off" :
              stale ? "Last known configuration" : monitor?.state === "configured" && monitor.mode === "playlist" ? "Rotation estimate" : "Configured preview"}
          </span>
        </div>
      </section>

      <section className={styles.library} aria-label="Wall cue library">
        <div className={styles.bins} role="group" aria-label="Cue bins">
          {WALL_CUE_BINS.map((entry) => (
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
        <div className={styles.cueDesk}>
          <div className={styles.browser}>
            <Input type="search" aria-label={`Search ${activeBin}`} value={query}
              placeholder={`Search ${activeBin}`} className={styles.search}
              onChange={(event) => { setQuery(event.target.value); setLimit(CHUNK); }} />
            <div className={styles.cueScroller} tabIndex={0} aria-label={`${activeBin} cue list`}>
              {visible.length ? <ul className={styles.cueGrid}>
                {visible.slice(0, limit).map((cue) => (
                  <li key={cue.id} className="min-w-0">
                    <button type="button" aria-pressed={chosenId === cue.id} disabled={sending}
                      onClick={() => setChosenId(cue.id)}
                      className={styles.cue}>
                      <span className={styles.thumb} aria-hidden="true">
                        {cue.visual?.kind === "image" ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img src={cue.visual.url} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-full object-contain" />
                        ) : <span className="line-clamp-2 wrap-anywhere">{cue.note}</span>}
                      </span>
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
          <div className={styles.selection} aria-label="Cue preview">
            <h3 className="min-w-0 truncate text-xs font-semibold sm:text-sm" title={chosen?.title}>{chosen ? `${chosen.title} · Preview only` : "Cue preview"}</h3>
            {chosen ? <Preview key={chosen.id} cue={chosen} /> : <div className={styles.placeholder}>Choose a cue to preview.</div>}
            {props.canTake && <Button type="button" className={styles.take}
              disabled={!chosen || sending || chosen.id === active} onClick={() => void take()}>
              {sending ? "Sending…" : chosen && chosen.id === active ? "Already selected" : "Take to wall"}
            </Button>}
          </div>
        </div>
        <p role={notice?.kind === "problem" ? "alert" : "status"} className={notice ? styles.notice : "sr-only"}>{notice?.message}</p>
      </section>
    </section>
  );
}
