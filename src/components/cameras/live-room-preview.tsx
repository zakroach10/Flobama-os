"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { openLiveRoomAction, pollLiveRoomAction, closeLiveRoomAction, getRoomViewerIceAction } from "@/actions/room-view";
import { openRoomBrowserPeer } from "@/lib/cameras/room-view-browser-peer";
import { ROOM_VIEW_IDLE_MS, ROOM_VIEW_KEEPALIVE_MS, roomViewCanContinue } from "@/lib/cameras/room-view-session";
import { Button } from "@/components/ui/button";
import { createRoomStartupTiming, ROOM_LOADING_STEPS, roomLoadingStep, type RoomStartupSnapshot, type StartupPhase } from "@/lib/cameras/room-startup-timing";

type Active = { peer?: ReturnType<typeof openRoomBrowserPeer>; id?: string; startedAt: number; timing: ReturnType<typeof createRoomStartupTiming>; sawFrame?: boolean; manualPlay?: boolean };

// Local browser timings only. No camera or session data is attached.
function measureStartup(current: Active, step: StartupPhase) {
  const bounds = current.timing.mark(step);
  if (!bounds) return;
  const name = `room-view:${step}`;
  performance.clearMeasures(name);
  performance.measure(name, bounds);
}

export function LiveRoomPreview({ cameraId, title, onLiveChange, autoStart = false }: {
  cameraId: string; title: string; onLiveChange?: (live: boolean, sessionId?: string) => void; autoStart?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const active = useRef<Active | null>(null);
  const lastActivity = useRef(0);
  const [state, setState] = useState<"idle" | "connecting" | "tap-to-play" | "live" | "stopped">("idle");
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
    if (video.current) video.current.srcObject = null;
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
          onTrack(track) {
            if (active.current !== current || !video.current) return;
            video.current.muted = true;
            video.current.defaultMuted = true;
            video.current.playsInline = true;
            video.current.srcObject = new MediaStream([track]);
            playAttachedVideo(current);
          },
          onDisconnected: () => {
            if (active.current === current) end("The live connection was lost. Select Resume to reconnect.");
          },
        });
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
  }, [cameraId,end,playAttachedVideo]);

  useEffect(() => {
    let pollPending = false;
    let lastFrame = 0;
    let frameSession: Active | null = null;
    let frameRequest: number | undefined;
    const el = video.current;
    const view = root.current?.closest("[data-room-view-activity]") ?? root.current;
    const activity = (event: Event) => {
      if (event.isTrusted && active.current && document.visibilityState === "visible") lastActivity.current = Date.now();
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
    const events = ["pointerdown","keydown","wheel"];
    for (const event of events) view?.addEventListener(event,activity);
    document.addEventListener("visibilitychange",hidden);
    window.addEventListener("pagehide",leave);
    return () => {
      if (frameRequest !== undefined) el?.cancelVideoFrameCallback(frameRequest);
      el?.removeEventListener("playing",fallbackFrame);
      el?.removeEventListener("timeupdate",fallbackFrame);
      window.clearInterval(health);
      window.clearInterval(refresh);
      for (const event of events) view?.removeEventListener(event,activity);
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

  return (
    <div ref={root} className="space-y-3">
      <div className="flex flex-wrap justify-between gap-2">
        <h3 className="font-semibold">Room View · {title}</h3>
        {state === "tap-to-play" ? (
          <div className="flex gap-2">
            <Button type="button" onClick={() => { if (active.current) { active.current.manualPlay = true; playAttachedVideo(active.current); } }}>Play video</Button>
            <Button type="button" variant="outline" onClick={() => end()}>Stop Live View</Button>
          </div>
        ) : state === "live" || state === "connecting"
          ? <Button type="button" variant="outline" onClick={() => end()}>Stop Live View</Button>
          : <Button type="button" onClick={start}>{state === "stopped" ? "Resume Live View" : "Start Live View"}</Button>}
      </div>
      <div className="relative">
        <video ref={video} aria-label={`Room View of ${title}`} muted playsInline autoPlay className="aspect-video w-full bg-black object-contain" />
        {state === "connecting" && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 grid place-items-center p-3 text-white">
            <div className="w-full max-w-xs rounded-md bg-black/70 px-3 py-2 text-center">
              <p className="text-sm font-medium">{loading.label}…</p>
              <div className="mt-2 grid grid-cols-5 gap-1 rounded-sm">
                {ROOM_LOADING_STEPS.map((step, index) => (
                  <span key={step} className={`h-1.5 rounded-full ${index < loading.index ? "bg-white" :
                    index === loading.index ? "bg-white/80 motion-safe:animate-pulse" : "bg-white/20"}`} />
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
      <p role="status" className="text-sm text-muted-foreground">
        {notice || (state === "live" ? "Live · no audio or recording" :
          state === "connecting" ? `${loading.label}…` : `Stops after ${ROOM_VIEW_IDLE_MS / 60000} idle minutes or when this tab is hidden.`)}
      </p>
      {timing && (
        <details className="rounded-md border px-3 py-2 text-xs text-muted-foreground">
          <summary className="cursor-pointer font-medium">
            Connection timing · {timing.complete ? "first picture" : "no picture"} · {(timing.totalMs / 1000).toFixed(1)} s
          </summary>
          <dl className="mt-2 space-y-1">
            {timing.phases.map(({ label, ms }) => (
              <div key={label} className="flex justify-between gap-2">
                <dt>{label}</dt><dd className="shrink-0 tabular-nums">{ms === null ? "Not completed" : `${(ms / 1000).toFixed(1)} s`}</dd>
              </div>
            ))}
          </dl>
          {timing.manualPlay && <p className="mt-2">Includes time before Play was tapped.</p>}
          <p className="mt-2">Measured from Room View start on this device. Nothing is uploaded.</p>
        </details>
      )}
    </div>
  );
}
