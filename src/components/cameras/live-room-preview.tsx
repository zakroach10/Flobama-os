"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { openLiveRoomAction, pollLiveRoomAction, closeLiveRoomAction } from "@/actions/room-view";
import { openRoomBrowserPeer } from "@/lib/cameras/room-view-browser-peer";
import { ROOM_VIEW_IDLE_MS, ROOM_VIEW_KEEPALIVE_MS, roomViewCanContinue } from "@/lib/cameras/room-view-session";
import { Button } from "@/components/ui/button";

type Active = { peer: ReturnType<typeof openRoomBrowserPeer>; id?: string; startedAt: number };
export function LiveRoomPreview({ cameraId, title, onLiveChange, autoStart = false }: {
  cameraId: string; title: string; onLiveChange?: (live: boolean) => void; autoStart?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const active = useRef<Active | null>(null);
  const lastActivity = useRef(0);
  const [state, setState] = useState<"idle" | "connecting" | "live" | "stopped">("idle");
  const [notice, setNotice] = useState("");

  const end = useCallback((message = "") => {
    const current = active.current;
    active.current = null;
    if (current) {
      current.peer.close();
      if (current.id) void closeLiveRoomAction(current.id).catch(() => {});
    }
    if (video.current) video.current.srcObject = null;
    setNotice(message);
    setState(message ? "stopped" : "idle");
  }, []);

  useEffect(() => {
    onLiveChange?.(state === "live");
    return () => onLiveChange?.(false);
  }, [state, onLiveChange]);

  const start = useCallback(() => {
    if (document.visibilityState !== "visible" || active.current) return;
    lastActivity.current = Date.now();
    setState("connecting");
    setNotice("");
    let current: Active;
    let peer: Active["peer"];
    try { peer = openRoomBrowserPeer({
      onTrack(track) {
        if (active.current !== current || !video.current) return;
        video.current.srcObject = new MediaStream([track]);
        void video.current.play().catch(() => { if (active.current === current) end("The browser stopped playback."); });
      },
      onDisconnected: () => { if (active.current === current) end("The live connection was lost."); },
    });
    } catch { end("This browser could not open live video."); return; }
    current = { peer, startedAt: Date.now() };
    active.current = current;
    void (async () => {
      try {
        const offerSdp = await peer.offer();
        if (active.current !== current) return;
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
        const deadline = Date.now() + 18_000;
        while (active.current === current && Date.now() < deadline) {
          const answer = await pollLiveRoomAction(current.id);
          if (active.current !== current) return;
          if (!answer.ok) { end(answer.message); return; }
          if (answer.answerSdp) { await peer.accept(answer.answerSdp); return; }
          await new Promise((resolve) => setTimeout(resolve, 650));
        }
        if (active.current === current) end("The camera Mac didn’t answer on this network.");
      } catch {
        if (active.current === current) end("Could not start live video. Check the venue network.");
      }
    })();
  }, [cameraId,end]);

  useEffect(() => {
    let pollPending = false;
    let lastFrame = 0;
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
      if (!active.current) { lastFrame = 0; return; }
      const now = Date.now();
      if (!roomViewCanContinue(document.visibilityState === "visible", lastActivity.current, now)) {
        end("Paused after one hour without activity.");
      } else if (now - (lastFrame || active.current.startedAt) > (lastFrame ? 5500 : 25_000)) {
        end("No fresh camera frames.");
      }
    }, 1000);
    if (el && typeof el.requestVideoFrameCallback === "function") {
      const frame = () => {
        if (active.current) { lastFrame = Date.now(); setState("live"); }
        frameRequest = el.requestVideoFrameCallback(frame);
      };
      frameRequest = el.requestVideoFrameCallback(frame);
    }
    const events = ["pointerdown","keydown","wheel"];
    for (const event of events) view?.addEventListener(event,activity);
    document.addEventListener("visibilitychange",hidden);
    window.addEventListener("pagehide",leave);
    return () => {
      if (frameRequest !== undefined) el?.cancelVideoFrameCallback(frameRequest);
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
        {state === "live" || state === "connecting"
          ? <Button type="button" variant="outline" onClick={() => end()}>Stop Live View</Button>
          : <Button type="button" onClick={start}>{state === "stopped" ? "Resume Live View" : "Start Live View"}</Button>}
      </div>
      <video ref={video} aria-label={`Room View of ${title}`} muted playsInline className="aspect-video w-full bg-black object-contain" />
      <p role="status" className="text-sm text-muted-foreground">
        {notice || (state === "live" ? "Live on the venue network · no audio or recording" :
          state === "connecting" ? "Connecting to the venue Mac…" : `Stops after ${ROOM_VIEW_IDLE_MS / 60000} idle minutes or when this tab is hidden.`)}
      </p>
    </div>
  );
}
