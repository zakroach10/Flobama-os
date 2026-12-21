"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { openLiveRoomAction, pollLiveRoomAction, closeLiveRoomAction, getRoomViewerIceAction } from "@/actions/room-view";
import type { DirectPtzSend } from "@/lib/cameras/room-direct-ptz";
import { openRoomBrowserPeer } from "@/lib/cameras/room-view-browser-peer";
import { ROOM_VIEW_IDLE_MS, ROOM_VIEW_KEEPALIVE_MS, roomViewCanContinue } from "@/lib/cameras/room-view-session";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { createRoomStartupTiming, roomLoadingStep, type RoomStartupSnapshot, type StartupPhase } from "@/lib/cameras/room-startup-timing";

type Active = { peer?: ReturnType<typeof openRoomBrowserPeer>; id?: string; startedAt: number; timing: ReturnType<typeof createRoomStartupTiming>; sawFrame?: boolean; manualPlay?: boolean; media?: MediaStream };

// Local browser timings only. No camera or session data is attached.
function measureStartup(current: Active, step: StartupPhase) {
  const bounds = current.timing.mark(step);
  if (!bounds) return;
  const name = `room-view:${step}`;
  performance.clearMeasures(name);
  performance.measure(name, bounds);
}

export function LiveRoomPreview({ cameraId, title, onLiveChange, onDirectPtz, autoStart = false, compact = false, embedded = false, showTiming = true, headerActions }: {
  cameraId: string; title: string; onDirectPtz?: (send: DirectPtzSend | null, ready: boolean) => void; onLiveChange?: (live: boolean, sessionId?: string) => void; autoStart?: boolean; compact?: boolean; embedded?: boolean; showTiming?: boolean; headerActions?: React.ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const active = useRef<Active | null>(null);
  const lastActivity = useRef(0);
  const [state, setState] = useState<"idle" | "connecting" | "tap-to-play" | "live" | "stopped">("idle");
  const [hasAudio, setHasAudio] = useState(false);
  const [soundOn, setSoundOn] = useState(false);
  const [audioIssue, setAudioIssue] = useState("");
  const [notice, setNotice] = useState("");
  const [timing, setTiming] = useState<RoomStartupSnapshot | null>(null);
  const [completedSteps, setCompletedSteps] = useState(0);
  const loading = roomLoadingStep(completedSteps);
  const stateRef = useRef(state);
  useEffect(() => { stateRef.current = state; }, [state]);

  const end = useCallback((message = "") => {
    const current = active.current;
    active.current = null;
    if (current) {
      if (!current.sawFrame) setTiming(current.timing.snapshot(false, Boolean(current.manualPlay)));
      current.peer?.close();
      if (current.id) void closeLiveRoomAction(current.id).catch(() => {});
    }
    if (video.current) { video.current.muted = true; video.current.srcObject = null; }
    setHasAudio(false);
    setSoundOn(false);
    setAudioIssue("");
    setNotice(message);
    setState(message ? "stopped" : "idle");
  }, []);

  useEffect(() => {
    onLiveChange?.(state === "live", state === "live" ? active.current?.id : undefined);
    return () => onLiveChange?.(false);
  }, [state, onLiveChange]);

  const playAttachedVideo = useCallback((current: Active) => {
    const el = video.current;
    if (!el || !el.srcObject || active.current !== current) return;
    lastActivity.current = Date.now();
    current.startedAt = lastActivity.current;
    el.muted = true;
    el.defaultMuted = true;
    el.playsInline = true;
    void el.play().then(() => {
      if (active.current !== current) return;
      setNotice("");
      setState(state => state === "live" ? state : "connecting");
    }).catch((error: unknown) => {
      if (active.current !== current) return;
      if (error instanceof DOMException && error.name === "NotAllowedError") {
        setNotice("Autoplay was blocked. Tap Play video to start the feed.");
        setState("tap-to-play");
      } else end("This browser couldn’t play the live video.");
    });
  }, [end]);

  const toggleSound = () => {
    const el = video.current;
    if (!el || !hasAudio) return;
    setAudioIssue("");
    if (!el.muted) { el.muted = true; setSoundOn(false); return; }
    el.muted = false;
    setSoundOn(true);
    void el.play().catch(() => {
      el.muted = true;
      setSoundOn(false);
      setAudioIssue("Sound could not start. Tap to try again.");
      void el.play().catch(() => {});
    });
  };

  const start = useCallback(() => {
    if (document.visibilityState !== "visible" || active.current) return;
    lastActivity.current = Date.now();
    setState("connecting");
    setNotice("");
    setTiming(null);
    setCompletedSteps(0);
    const current: Active = { startedAt: Date.now(), timing: createRoomStartupTiming() };
    active.current = current;
    void (async () => {
      try {
        const ice = await getRoomViewerIceAction(cameraId);
        if (active.current !== current) return;
        measureStartup(current, "relay-credentials");
        setCompletedSteps(1);
        if (!ice.ok) { end(ice.message); return; }
        const peer = current.peer = openRoomBrowserPeer({
          iceServers: ice.iceServers,
          onDirectPtzReady: ice.directPtzAvailable && onDirectPtz ? (ready) => {
            if (current.peer?.sendDirectPtz) onDirectPtz(current.peer.sendDirectPtz,ready);
          } : undefined,
          onAudioTrack: ice.audioAvailable ? (track) => {
            if (active.current !== current || !video.current) return;
            (current.media ??= new MediaStream()).addTrack(track);
            const update = () => {
              if (active.current !== current || !video.current) return;
              const available = !track.muted && track.readyState === "live";
              setHasAudio(available);
              if (!available) { video.current.muted = true; setSoundOn(false); }
            };
            update();
            for (const event of ["mute", "unmute", "ended"]) track.addEventListener(event, update);
          } : undefined,
          onTrack(track) {
            if (active.current !== current || !video.current) return;
            video.current.muted = true;
            video.current.defaultMuted = true;
            video.current.playsInline = true;
            const media = current.media ??= new MediaStream();
            media.addTrack(track);
            video.current.srcObject = media;
            playAttachedVideo(current);
          },
          onDisconnected: () => {
            if (active.current === current) end("The live connection was lost. Select Resume to reconnect.");
          },
        });
        onDirectPtz?.(peer.sendDirectPtz ?? null,false);
        const offerSdp = await peer.offer();
        if (active.current !== current) return;
        measureStartup(current, "browser-candidates");
        setCompletedSteps(2);
        const opened = await openLiveRoomAction({cameraId,offerSdp});
        if (!opened.ok) {
          if (active.current === current) end(opened.message);
          return;
        }
        if (active.current !== current) {
          void closeLiveRoomAction(opened.sessionId).catch(() => {});
          return;
        }
        current.id = opened.sessionId;
        measureStartup(current, "request-session");
        setCompletedSteps(3);
        const deadline = Date.now() + 25_000;
        while (active.current === current && Date.now() < deadline) {
          const answer = await pollLiveRoomAction(current.id);
          if (active.current !== current) return;
          if (!answer.ok) { end(answer.message); return; }
          if (answer.answerSdp) {
            measureStartup(current, "booth-answer");
            setCompletedSteps(4);
            await peer.accept(answer.answerSdp);
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 650));
        }
        if (active.current === current) end("Could not reach the booth Mac. Select Resume to try again.");
      } catch {
        if (active.current === current) end("Could not start live video. Check your connection and try again.");
      }
    })();
  }, [cameraId,end,playAttachedVideo,onDirectPtz]);

  useEffect(() => {
    let pollPending = false;
    let lastFrame = 0;
    let frameSession: Active | null = null;
    let frameRequest: number | undefined;
    const el = video.current;
    const activity = (event: Event) => {
      const view = root.current?.closest("[data-room-view-activity]") ?? root.current;
      if (event.isTrusted && event.target instanceof Node && view?.contains(event.target) &&
          active.current && document.visibilityState === "visible") lastActivity.current = Date.now();
    };
    const hidden = () => { if (active.current && document.visibilityState !== "visible") end("Live view stopped while this tab was hidden."); };
    const leave = () => { if (active.current) end(); };
    const refresh = window.setInterval(async () => {
      const current = active.current;
      if (!current) return;
      if (!roomViewCanContinue(document.visibilityState === "visible", lastActivity.current, Date.now())) {
        end("Paused after one hour without activity."); return;
      }
      if (pollPending || !current.id) return;
      pollPending = true;
      try {
        const result = await pollLiveRoomAction(current.id, true);
        if (active.current === current && !result.ok) end(result.message);
      } catch { if (active.current === current) end("The camera session could not be kept open."); }
      finally { pollPending = false; }
    }, ROOM_VIEW_KEEPALIVE_MS);
    const health = window.setInterval(() => {
      if (frameSession !== active.current) { lastFrame = 0; frameSession = active.current; }
      if (!active.current) return;
      const now = Date.now();
      if (!roomViewCanContinue(document.visibilityState === "visible", lastActivity.current, now)) {
        end("Paused after one hour without activity.");
      } else if (stateRef.current !== "tap-to-play" &&
                 now - (lastFrame || active.current.startedAt) > (lastFrame ? 5500 : 40_000)) {
        end(lastFrame ? "No fresh camera frames." : "No camera frames arrived. Check your connection and try again.");
      }
    }, 1000);
    const onFrame = () => {
      const current = active.current;
      if (!current) return;
      if (!current.sawFrame) {
        current.sawFrame = true;
        measureStartup(current, "answer-to-picture");
        setTiming(current.timing.snapshot(true, Boolean(current.manualPlay)));
      }
      frameSession = current;
      lastFrame = Date.now();
      setState("live");
    };
    const fallbackFrame = () => {
      if (active.current && el && !el.paused && el.readyState >= 2 && el.videoWidth > 0) {
        onFrame();
      }
    };
    if (el && typeof el.requestVideoFrameCallback === "function") {
      const frame = () => {
        onFrame();
        frameRequest = el.requestVideoFrameCallback(frame);
      };
      frameRequest = el.requestVideoFrameCallback(frame);
    } else {
      el?.addEventListener("playing",fallbackFrame);
      el?.addEventListener("timeupdate",fallbackFrame);
    }
    const attached = () => {
      if (active.current?.sawFrame && el?.srcObject && el.paused) void el.play().catch(() => {});
    };
    const events = ["pointerdown","keydown","wheel"];
    for (const event of events) document.addEventListener(event,activity,true);
    document.addEventListener("flobama:room-preview-attached",attached);
    document.addEventListener("visibilitychange",hidden);
    window.addEventListener("pagehide",leave);
    return () => {
      if (frameRequest !== undefined) el?.cancelVideoFrameCallback(frameRequest);
      el?.removeEventListener("playing",fallbackFrame);
      el?.removeEventListener("timeupdate",fallbackFrame);
      window.clearInterval(health);
      window.clearInterval(refresh);
      for (const event of events) document.removeEventListener(event,activity,true);
      document.removeEventListener("flobama:room-preview-attached",attached);
      document.removeEventListener("visibilitychange",hidden);
      window.removeEventListener("pagehide",leave);
      leave();
    };
  }, [end]);

  useEffect(() => {
    if (!autoStart) return;
    // Deferring an explicitly opened view avoids duplicate signaling during
    // StrictMode's mount/cleanup/re-mount. No listener restarts it after idle.
    const timer = window.setTimeout(start, 0);
    return () => window.clearTimeout(timer);
  }, [autoStart,start]);

  const fitSource = (element: HTMLVideoElement) => {
    if (element.videoWidth && element.videoHeight) {
      const frame = element.parentElement;
      frame?.style.setProperty("--room-source-ratio", `${element.videoWidth} / ${element.videoHeight}`);
      frame?.parentElement?.style.setProperty("--room-source-aspect", String(element.videoWidth / element.videoHeight));
    }
  };

  const status = notice || (state === "live" ? hasAudio ? "Live · not recording" : "Live · no audio or recording" :
    state === "connecting" ? `${loading.label}…` : `Stops after ${ROOM_VIEW_IDLE_MS / 60000} idle minutes or when this tab is hidden.`);
  const timingDetails = showTiming && timing ? <>
    <dl className="space-y-1">
      {timing.phases.map(({ label, ms }) => (
        <div key={label} className="flex justify-between gap-2">
          <dt>{label}</dt><dd className="shrink-0 tabular-nums">{ms === null ? "Not completed" : `${(ms / 1000).toFixed(1)} s`}</dd>
        </div>
      ))}
    </dl>
    {timing.manualPlay && <p>Includes time before Play was tapped.</p>}
    <p className="text-xs text-muted-foreground">Measured from Room View start on this device. Nothing is uploaded.</p>
  </> : null;

  return (
    <div ref={root} data-room-player-shell className={compact ? "flo-room-cam-player flex min-h-0 flex-1 flex-col gap-1.5" : "space-y-3"}>
      <div data-room-player-header className={compact ? "flo-room-video-status flex shrink-0 flex-wrap items-center justify-between gap-2" : "flex shrink-0 flex-wrap items-center justify-between gap-2"}>
        {compact ? <span className="inline-flex items-center gap-2 text-xs font-medium text-muted-foreground"><span aria-hidden="true" className={state === "live" ? "size-2 rounded-full bg-emerald-500" : "size-2 rounded-full bg-muted-foreground/50"} />{state === "live" ? soundOn ? "Live · sound on" : "Live · muted" : state === "connecting" ? "Connecting" : "Preview"}</span> : embedded ? <span className="text-xs font-medium text-muted-foreground">{state === "live" ? "Live" : state === "connecting" ? "Connecting…" : "Camera preview"}</span> : <h3 className="font-semibold">Room View · {title}</h3>}
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
          {headerActions}
          {compact && showTiming && timing && <Dialog>
            <DialogTrigger render={<Button type="button" variant="ghost" size="sm" className="min-h-10" aria-label="Connection timing" />}>Timing</DialogTrigger>
            <DialogContent className="max-h-[80dvh] overflow-y-auto">
              <DialogTitle>Connection timing · {timing.complete ? "first picture" : "no picture"}</DialogTitle>
              {timingDetails}
            </DialogContent>
          </Dialog>}
          {(state === "live" || state === "connecting" || state === "tap-to-play") &&
            <Button type="button" variant={compact ? "ghost" : "outline"} size={compact ? "sm" : "default"} className={compact?"min-h-10":undefined} onClick={() => end()}>{compact ? "Stop video" : "Stop Live View"}</Button>}
        </div>
      </div>
      <div className={compact ? "flo-room-fit-source relative min-h-0 overflow-hidden rounded-xl bg-black" : "relative overflow-hidden rounded-lg bg-black"} data-room-video-player>
        <video ref={video} onLoadedMetadata={event => fitSource(event.currentTarget)} onResize={event => fitSource(event.currentTarget)} aria-label={`Room View of ${title}`} muted={!soundOn} playsInline autoPlay className={compact ? "absolute inset-0 block size-full object-contain" : "block aspect-video w-full bg-black object-contain"} />
        {state === "live" && hasAudio && (
          <div className="flo-room-video-audio absolute right-2 bottom-2 z-[2] flex flex-col items-end gap-1">
            {audioIssue && <p role="status" className="rounded bg-black/90 px-2 py-1 text-xs text-white">{audioIssue}</p>}
            <Button type="button" size="sm" className="min-h-11 bg-black/80 text-white hover:bg-black" onClick={toggleSound}>
              {soundOn ? "Mute" : "Unmute"}
            </Button>
          </div>
        )}
        {(state === "idle" || state === "stopped" || state === "tap-to-play") && (
          <div className="absolute inset-0 grid place-items-center bg-zinc-950/80 p-3">
            {state === "tap-to-play" ? (
              <Button type="button" onClick={() => {
                if (active.current) { active.current.manualPlay = true; playAttachedVideo(active.current); }
              }}>Play video</Button>
            ) : (
              <Button type="button" onClick={start}>{state === "stopped" ? "Resume Live View" : "Start live video"}</Button>
            )}
          </div>
        )}
        {state === "connecting" && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center bg-zinc-950/80 p-3 text-white">
            <div className="w-full max-w-xs text-center">
              <p aria-live="polite" className="text-sm font-semibold">{loading.label}…</p>
              <div role="progressbar" aria-label="Live video connection"
                aria-valuemin={0} aria-valuemax={loading.total} aria-valuenow={loading.index}
                aria-valuetext={loading.label} className="mt-3 grid grid-flow-col auto-cols-fr gap-1">
                {Array.from({length: loading.total}, (_,index) => (
                  <span key={index} aria-hidden="true" className={`h-1.5 rounded-full ${index < loading.index ? "bg-primary" :
                    index === loading.index ? "bg-primary/80 motion-safe:animate-pulse" : "bg-white/20"}`} />
                ))}
              </div>
              <p className="mt-2 text-xs text-white/75">Step {loading.index + 1} of {loading.total}</p>
            </div>
          </div>
        )}
      </div>
      {compact ? (
        <p role="status" className={notice ? "flo-room-video-notice line-clamp-2 shrink-0 text-xs text-muted-foreground" : "sr-only"}>{status}</p>
      ) : <>
        <p data-room-player-note role="status" className="text-sm text-muted-foreground">{status}</p>
        {showTiming && timing && <details className="rounded-md border px-3 py-2 text-xs text-muted-foreground">
          <summary className="cursor-pointer font-medium">Connection timing · {timing.complete ? "first picture" : "no picture"} · {(timing.totalMs / 1000).toFixed(1)} s</summary>
          <div className="mt-2 space-y-1">{timingDetails}</div>
        </details>}
      </>}
    </div>
  );
}
