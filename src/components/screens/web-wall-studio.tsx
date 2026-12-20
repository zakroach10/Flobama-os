"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { activateLedWallSceneAction } from "@/actions/led-wall";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
    <div className="relative flex aspect-video min-w-0 items-center justify-center overflow-hidden rounded-lg bg-black text-white">
      {!failed && cue?.visual?.kind === "image" ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img src={cue.visual.url} alt={cue.title} referrerPolicy="no-referrer" onError={() => setFailed(true)} className="absolute inset-0 size-full object-contain" />
      ) : !failed && cue?.visual?.kind === "video" ? (
        <video src={cue.visual.url} controls muted playsInline preload="metadata" aria-label={`Stored preview of ${cue.title}`}
          onError={() => setFailed(true)} className="absolute inset-0 size-full object-contain" />
      ) : (
        <p className="max-w-sm p-3 text-center text-sm leading-snug text-white/80">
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
    <section className="min-w-0 space-y-4" aria-label="LED Wall production">
      <section className="min-w-0 space-y-3 rounded-xl border bg-card p-3 sm:p-4">
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold">Live production</h2>
            <p className="text-sm text-muted-foreground">Configured visual preview. Not a camera or OBS feed.</p>
          </div>
          <span className="rounded-full border px-2 py-1 text-xs">
            {!props.hostedPlaybackEnabled || monitor?.state === "disabled" ? "Hosted monitor off" :
              stale ? "Last known configuration" : monitor?.state === "configured" && monitor.mode === "playlist" ? "Rotation estimate" : "Configured output"}
          </span>
        </div>
        <Preview key={active ?? "program-empty"} cue={program} program />
        <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
          <p className="min-w-0 wrap-anywhere"><span className="block text-xs text-muted-foreground">Selected output</span>{program?.title ?? props.currentLabel}</p>
          <p className="min-w-0 wrap-anywhere"><span className="block text-xs text-muted-foreground">Booth connection</span>{props.obsProgram ? `OBS reports: ${props.obsProgram}` : props.runnerLabel}</p>
          <p className="col-span-2 min-w-0 wrap-anywhere sm:col-span-1">
            <span className="block text-xs text-muted-foreground">Next on the schedule</span>{props.nextShow}
            <Link href={props.scheduleHref} className="ml-2 inline-flex min-h-11 items-center text-sm text-primary hover:underline">Open schedule &amp; playlists</Link>
          </p>
        </div>
      </section>

      <section className="min-w-0 space-y-3 rounded-xl border bg-card p-3 sm:p-4" aria-label="Wall cue library">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">Select a cue</h2>
          <p className="text-sm text-muted-foreground">Preview a visual here without changing the wall.</p>
        </div>
        <div className="grid min-w-0 grid-cols-2 gap-1 sm:flex sm:flex-wrap" role="group" aria-label="Cue bins">
          {WALL_CUE_BINS.map((entry) => (
            <Button key={entry.id} type="button" variant={bin === entry.id ? "secondary" : "outline"}
              aria-pressed={bin === entry.id} disabled={sending}
              className="min-h-11 min-w-0 whitespace-normal"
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
        <div className="grid min-w-0 gap-3 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div className="min-w-0 space-y-2">
            <Input type="search" aria-label={`Search ${activeBin}`} value={query}
              placeholder={`Search ${activeBin}`} className="min-h-11 text-base sm:text-sm"
              onChange={(event) => { setQuery(event.target.value); setLimit(CHUNK); }} />
            {visible.length ? <ul className="grid max-h-[min(38dvh,19rem)] min-w-0 grid-cols-2 gap-2 overflow-y-auto overscroll-contain p-px sm:grid-cols-3 lg:max-h-none lg:overflow-visible">
              {visible.slice(0, limit).map((cue) => (
                <li key={cue.id} className="min-w-0">
                  <button type="button" aria-pressed={chosenId === cue.id} disabled={sending}
                    onClick={() => setChosenId(cue.id)}
                    className="flex min-h-11 w-full min-w-0 flex-col items-stretch overflow-hidden rounded-lg border bg-background text-left hover:bg-muted focus-visible:outline-2 aria-pressed:border-primary aria-pressed:bg-muted disabled:opacity-60">
                    <span className="grid aspect-video min-w-0 place-items-center overflow-hidden bg-muted px-1 text-center text-xs text-muted-foreground">
                      {cue.visual?.kind === "image" ? (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img src={cue.visual.url} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-full object-contain" />
                      ) : <span className="line-clamp-2 wrap-anywhere">{cue.note}</span>}
                    </span>
                    <span className="block w-full truncate px-2 pt-1.5 text-sm font-medium">{cue.title}</span>
                    <span className="block w-full truncate px-2 pb-1.5 text-xs text-muted-foreground">{cue.id === active ? "Set as wall cue" : cue.note}</span>
                  </button>
                </li>
              ))}
            </ul> : <p className="text-sm text-muted-foreground">{query ? "No cues match your search." : "No enabled cues in this bin."}</p>}
            {limit < visible.length && <Button type="button" variant="outline" className="min-h-11"
              onClick={() => setLimit((previous) => previous + CHUNK)}>Show more cues</Button>}
          </div>
          <div className="min-w-0 space-y-2 rounded-lg border p-3" aria-label="Cue preview">
            <h3 className="font-semibold">Cue preview</h3>
            {chosen ? <>
              <Preview key={chosen.id} cue={chosen} />
              <p className="text-sm font-medium wrap-anywhere">{chosen.title}</p>
              <p className="text-xs text-muted-foreground wrap-anywhere">{chosen.note} · Preview only</p>
              {props.canTake && <Button type="button" className="min-h-11 w-full whitespace-normal sm:w-auto"
                disabled={sending || chosen.id === active} onClick={() => void take()}>
                {sending ? "Sending…" : chosen.id === active ? "Already selected" : "Take to wall"}
              </Button>}
            </> : <p className="text-sm text-muted-foreground">Choose a cue to open its preview.</p>}
            <p role={notice?.kind === "problem" ? "alert" : "status"} className={notice ? "text-sm wrap-anywhere" : "sr-only"}>{notice?.message}</p>
          </div>
        </div>
      </section>
    </section>
  );
}
