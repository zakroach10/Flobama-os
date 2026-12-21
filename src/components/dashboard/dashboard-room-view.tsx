"use client";

import Link from "next/link";
import { Camera, ChevronDown, Expand, Minimize } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ComponentProps, type PointerEvent } from "react";
import { issueCameraCommandAction, releaseCameraLeaseAction, renewCameraLeaseAction } from "@/actions/cameras";
import { Button } from "@/components/ui/button";
import { SharedRoomPreview } from "@/components/cameras/shared-room-preview";
import { CameraPtzPad } from "@/components/cameras/camera-ptz-pad";
import { useRoomTileFullscreen } from "./room-tile-fullscreen";
import type { DirectPtzSend } from "@/lib/cameras/room-direct-ptz";
import type { DashboardRoomSource } from "@/lib/cameras/dashboard-room-view";

export type DashboardRoomCamera = DashboardRoomSource & {
  presets?: { id: string; label: string }[];
  externalControlsOn?: boolean;
  movement?: { speeds: number[]; zoom: boolean };
};

export function DashboardRoomView({ cameras }: { cameras: DashboardRoomCamera[] }) {
  const [open, setOpen] = useState(true);
  const [selectedId, setSelectedId] = useState("");
  const selected = cameras.find((camera) => camera.id === selectedId) ?? cameras[0];

  if (!selected) {
    return (
      <section aria-label="Room Cam" className="flex shrink-0 flex-wrap items-center gap-2 rounded-xl border bg-card px-3 py-2">
        <Camera className="size-4 text-muted-foreground" aria-hidden="true" />
        <h2 className="text-sm font-semibold">Room Cam</h2>
        <p className="text-xs text-muted-foreground">No room camera is ready.</p>
        <Link href="/cameras" className="ml-auto inline-flex min-h-10 items-center text-xs font-medium text-primary underline-offset-4 hover:underline sm:min-h-7">
          Cameras
        </Link>
      </section>
    );
  }

  return (
    <details
      className="group min-w-0 shrink-0 rounded-xl border bg-card"
      data-room-view-activity
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 rounded-xl px-3 py-2.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <Camera className="size-4 text-muted-foreground" aria-hidden="true" />
        <span className="text-sm font-semibold">Room Cam</span>
        <ChevronDown className="ml-auto size-4 text-muted-foreground group-open:rotate-180" aria-hidden="true" />
      </summary>
      {open ? (
        <div className="min-w-0 space-y-2 border-t p-2.5 sm:space-y-3 sm:p-3">
          {cameras.length > 1 && (
              <label className="flex items-center gap-2 text-xs font-medium">
                Camera
                <select
                  value={selected.id}
                  onChange={(event) => setSelectedId(event.target.value)}
                  className="min-h-9 max-w-52 rounded-md border bg-background px-2 text-sm"
                >
                  {cameras.map((camera) => <option key={camera.id} value={camera.id}>{camera.title}</option>)}
                </select>
              </label>
          )}
          <DashboardCameraPreview key={selected.id} camera={selected} />
        </div>
      ) : null}
    </details>
  );
}

function DashboardCameraPreview({ camera }: { camera: DashboardRoomCamera }) {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ sessionId: string; message: string } | null>(null);
  const inFlight = useRef(false);
  const presets = camera.presets ?? [];
  const full = useRoomTileFullscreen();
  const direct = useRef<DirectPtzSend | null>(null);
  const [directState, setDirectState] = useState<"none" | "waiting" | "ready">("none");
  const [steering, setSteering] = useState(false);
  const [arming, setArming] = useState(false);
  const [releasing, setReleasing] = useState(false);
  const [acquiredSession, setAcquiredSession] = useState<string | null>(null);
  const session = useRef<string | null>(null);
  const moving = useRef(false);
  const speeds = camera.movement?.speeds.length ? camera.movement.speeds : [8];
  const [speed, setSpeed] = useState(8);
  const activeSpeed = speeds.reduce((best, level) => Math.abs(level - speed) < Math.abs(best - speed) ? level : best);
  const canMove = Boolean(camera.movement && camera.externalControlsOn && sessionId);
  const controlsVisible = full.show || (steering && !full.hidden);
  const movementDisabled = !canMove || directState === "waiting" || pending !== null || releasing ||
    (full.expanded && !controlsVisible);
  const onDirectPtz = useCallback((send: DirectPtzSend | null, ready: boolean) => {
    direct.current = send;
    setDirectState(send ? (ready ? "ready" : "waiting") : "none");
  }, []);
  const onActiveChange = useCallback((active: boolean) => {
    moving.current = active;
    setSteering(active);
  }, []);
  useEffect(() => {
    if (!sessionId || !camera.externalControlsOn || !steering) return;
    // Keep a direct lease alive only while actively steering, never while
    // passively watching a tile or fullscreen feed.
    const timer = window.setInterval(() => {
      if (!document.hidden && moving.current && acquiredSession === sessionId)
        void renewCameraLeaseAction({cameraId:camera.id}).catch(() => {});
    }, 8000);
    return () => window.clearInterval(timer);
  }, [acquiredSession, camera.externalControlsOn, camera.id, sessionId, steering]);
  const onLiveChange = useCallback((live: boolean, id?: string) => {
    const next = live ? id ?? null : null;
    if (next !== session.current) setAcquiredSession(null);
    session.current = next;
    setSessionId(next);
  }, []);

  async function enableMovement() {
    if (!canMove || !sessionId || arming || document.hidden) return;
    setArming(true);
    setNotice(null);
    try {
      const result = await renewCameraLeaseAction({ cameraId: camera.id });
      if (session.current !== sessionId) return;
      if (result.ok) setAcquiredSession(sessionId);
      else setNotice({ sessionId, message: result.message });
    } catch {
      setNotice({ sessionId, message: "Could not enable camera controls." });
    } finally { setArming(false); }
  }

  const command: ComponentProps<typeof CameraPtzPad>["onCommand"] = async (kind, payload, sampledAt) => {
    if (kind !== "ptz_move" && kind !== "ptz_zoom") return;
    if (movementDisabled || !sessionId || session.current !== sessionId || document.hidden) return;
    if (direct.current || directState !== "none") {
      // If the fast link loses its grant, don't queue old movement via a slower route.
      if (direct.current?.(kind, payload)) setAcquiredSession(sessionId);
      return;
    }
    try {
      const result = await issueCameraCommandAction({ cameraId: camera.id, kind, payload }, sampledAt, sessionId);
      if (!result.ok) setNotice({ sessionId, message: result.message });
      else if (result.leaseExpiresAt && session.current === sessionId) setAcquiredSession(sessionId);
    } catch { setNotice({ sessionId, message: "Could not reach camera controls." }); }
  };

  async function stopMovement() {
    if (!camera.externalControlsOn || !sessionId || session.current !== sessionId) return;
    if (direct.current || directState !== "none") {
      direct.current?.("ptz_stop");
      return; // The booth watchdog stops direct motion when freshness is lost.
    }
    try {
      const result = await issueCameraCommandAction({ cameraId: camera.id, kind: "ptz_stop" }, undefined, sessionId);
      if (!result.ok) setNotice({ sessionId, message: result.message });
    } catch { setNotice({ sessionId, message: "Could not reach camera controls." }); }
  }

  async function releaseMovement() {
    if (!canMove || !sessionId || acquiredSession !== sessionId || releasing) return;
    setAcquiredSession(null);
    setReleasing(true);
    try {
      const result = await releaseCameraLeaseAction({ cameraId: camera.id });
      setNotice({ sessionId, message: result.ok ? "Camera control released." : result.message });
    } catch { setNotice({ sessionId, message: "Camera control could not be released. It will time out." }); }
    finally { setReleasing(false); }
  }

  async function recall(preset: { id: string; label: string }) {
    if (!sessionId || !camera.externalControlsOn || inFlight.current || moving.current || releasing || document.hidden) return;
    inFlight.current = true;
    setPending(preset.id);
    setNotice(null);
    try {
      const result = await issueCameraCommandAction({
        cameraId: camera.id,
        kind: "ptz_preset_recall",
        payload: { presetId: preset.id },
      }, undefined, sessionId);
      setNotice({ sessionId, message: result.ok ? `Sent request for ${preset.label}.` : result.message });
    } catch {
      setNotice({ sessionId, message: "Could not send the preset. Try again." });
    } finally {
      inFlight.current = false;
      setPending(null);
    }
  }

  const revealOnInteraction = (event: PointerEvent<HTMLDivElement>) => {
    if (full.expanded && !full.hidden && event.target instanceof Element &&
        !event.target.closest(".flo-dashboard-room-toolbar")) full.reveal();
  };

  return (
    <div ref={full.surface} className="flo-dashboard-room-surface" data-room-expanded={full.expanded || undefined}
      data-controls-visible={controlsVisible || undefined} onPointerMove={revealOnInteraction} onPointerDown={revealOnInteraction}>
      <div className="flo-dashboard-video w-full">
        <SharedRoomPreview cameraId={camera.id} title={camera.title} embedded autoStart showTiming={false}
          onLiveChange={onLiveChange} onDirectPtz={camera.movement ? onDirectPtz : undefined}
          headerActions={<Link href="/cameras" className="inline-flex min-h-10 items-center text-xs font-medium text-primary underline-offset-4 hover:underline sm:min-h-7">Open Room Cam</Link>} />
      </div>
      <div className="flo-dashboard-room-toolbar flex flex-wrap items-center justify-end gap-2">
        {full.expanded ? <>
          <Button type="button" variant="outline" size="sm" onClick={() => full.toggleControls(controlsVisible)}>{controlsVisible ? "Hide controls" : "Show controls"}</Button>
          <Button ref={full.dismiss} type="button" variant="outline" size="sm" onClick={full.exit} aria-label="Exit fullscreen">
            <Minimize aria-hidden="true" /> Exit fullscreen
          </Button>
        </> : (
          <Button ref={full.toggle} type="button" variant="outline" size="sm" onClick={() => void full.enter()}>
            <Expand aria-hidden="true" /> Fullscreen
          </Button>
        )}
      </div>
      {(camera.movement || presets.length > 0) && (
        <div className="flo-dashboard-room-controls min-w-0"
          onPointerEnter={event => full.setHovering(event.pointerType === "mouse")}
          onPointerLeave={() => full.setHovering(false)}
          onFocusCapture={() => full.setFocused(true)}
          onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) full.setFocused(false); }}>
          {camera.movement && (
            <section aria-label="Pan, tilt and zoom" className="flo-dashboard-ptz-pane min-w-0 space-y-1.5">
              <h3 className="text-xs font-semibold">Camera controls</h3>
              {canMove && directState === "waiting" && <Button type="button" variant="outline" size="sm" disabled={arming}
                onClick={() => void enableMovement()}>{arming ? "Enabling…" : "Enable camera controls"}</Button>}
              <CameraPtzPad roomView joystick fastRoom={directState !== "none"} speed={activeSpeed} speeds={speeds}
                presets={[]} supportsZoom={camera.movement.zoom} supportsFocus={false} supportsPresetSave={false}
                disabled={movementDisabled} onActiveChange={onActiveChange} onSpeedChange={setSpeed}
                onCommand={command} onStop={stopMovement} onRelease={releaseMovement}
                releaseDisabled={!canMove || acquiredSession !== sessionId || releasing} />
            </section>
          )}
          {presets.length > 0 && (
            <section aria-label="Camera presets" className="min-w-0 space-y-1.5">
              <h3 className="text-xs font-semibold">Camera presets</h3>
              <div className="flex flex-wrap gap-1.5">
                {presets.map((preset) => (
                  <Button key={preset.id} type="button" variant="outline" size="sm"
                    className="min-h-11 max-w-full whitespace-normal text-left sm:min-h-9"
                    disabled={!sessionId || !camera.externalControlsOn || pending !== null || steering || releasing}
                    onClick={() => void recall(preset)}>
                    {pending === preset.id ? "Sending…" : preset.label}
                  </Button>
                ))}
              </div>
            </section>
          )}
          <p role="status" className="text-xs text-muted-foreground">
            {!camera.externalControlsOn ? "Camera controls are off at the booth. Open Room Cam for control options."
              : !sessionId ? camera.movement ? "Camera controls unlock when live video starts." : "Presets unlock when live video starts."
              : notice?.sessionId === sessionId ? notice.message : null}
          </p>
        </div>
      )}
    </div>
  );
}
