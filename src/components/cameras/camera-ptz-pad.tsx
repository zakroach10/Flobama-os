"use client";

import { useEffect, useId, useRef, useState, type PointerEventHandler, type PointerEvent as ReactPointerEvent } from "react";
import { SquareIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { createLatestPtzInput } from "@/lib/cameras/latest-ptz-input";
import { projectZoomRocker, zoomRockerMotion } from "@/lib/cameras/zoom-rocker";
import { joystickSpeed, projectJoystick } from "@/lib/cameras/joystick";
import { playPtzHaptic } from "@/lib/cameras/ptz-haptics";
import { Label } from "@/components/ui/label";
import type { CameraCommandKind, PtzDirection, ZoomDirection } from "@/lib/cameras/types";

type CommandPayload =
  | { direction: PtzDirection; speed: number }
  | { direction: ZoomDirection; speed: number }
  | { presetId: string; label?: string }
  | { direction: "near" | "far" | "auto" }
  | Record<string, never>
  | undefined;

const ROOM_HOLD_SAMPLE_MS = 200;
const ROOM_HOLD_LIMIT_MS = 10_000;
const KEY_DIR: Record<string, PtzDirection | undefined> = { ArrowLeft:"left", ArrowRight:"right", ArrowUp:"up", ArrowDown:"down" };

const DIRS: Array<
  | { key: "center"; label: string; aria: string }
  | { key: PtzDirection; label: string; aria: string }
> = [
  { key: "up_left", label: "↖", aria: "Pan up left" },
  { key: "up", label: "↑", aria: "Tilt up" },
  { key: "up_right", label: "↗", aria: "Pan up right" },
  { key: "left", label: "←", aria: "Pan left" },
  { key: "center", label: "·", aria: "Idle" },
  { key: "right", label: "→", aria: "Pan right" },
  { key: "down_left", label: "↙", aria: "Pan down left" },
  { key: "down", label: "↓", aria: "Tilt down" },
  { key: "down_right", label: "↘", aria: "Pan down right" },
];

export function CameraPtzPad({
  speed,
  speeds,
  presets,
  supportsZoom,
  supportsFocus,
  supportsPresetSave,
  disabled,
  roomView,
  fastRoom,
  joystick,
  onActiveChange,
  onSpeedChange,
  onCommand,
  onStop,
  onRelease,
  releaseDisabled,
}: {
  speed: number;
  speeds: number[];
  presets: Array<{ id: string; label: string }>;
  supportsZoom: boolean;
  supportsFocus: boolean;
  supportsPresetSave: boolean;
  disabled?: boolean;
  roomView?: boolean;
  fastRoom?: boolean;
  joystick?: boolean;
  onActiveChange?: (active: boolean) => void;
  onSpeedChange: (speed: number) => void;
  onCommand: (kind: CameraCommandKind, payload?: CommandPayload, sampledAt?: number) => void | Promise<void>;
  onStop: () => void | Promise<void>;
  onRelease: () => void | Promise<void>;
  releaseDisabled?: boolean;
}) {
  const holding = useRef(false);
  const [thumb, setThumb] = useState({ x:0, y:0 });
  const drag = useRef<Pick<ReturnType<typeof projectJoystick>, "direction" | "strength"> | null>(null);
  const lastDrag = useRef<{ direction: PtzDirection; speed: number } | null>(null);
  const lastSpeedPulseAt = useRef(-Infinity);
  const keyHeld = useRef<string | null>(null);
  const speedLabel = useId();
  const [presetDialog,setPresetDialog] = useState(false);
  const [zoomPosition, setZoomPosition] = useState(0);
  const zoomMotion = useRef<ReturnType<typeof zoomRockerMotion>>(null);
  const zoomLevels = [...new Set(speeds)].sort((a, b) => a - b);
  const speedIndex = Math.max(0, zoomLevels.indexOf(speed));
  const activePointer = useRef<number | null>(null);
  const roomInput = useRef<ReturnType<typeof createLatestPtzInput> | null>(null);
  const input = roomInput.current ?? (roomInput.current = createLatestPtzInput());

  const repeat = useRef<ReturnType<typeof setInterval> | null>(null);
  const callbacks = useRef({ onStop, onCommand, speed });
  useEffect(() => { callbacks.current = { onStop, onCommand, speed }; }, [onStop, onCommand, speed]);

  function clearHold() {
    if (repeat.current !== null) clearInterval(repeat.current);
    repeat.current = null;
    activePointer.current = null;
    keyHeld.current = null;
    drag.current = null;
    lastDrag.current = null;
    zoomMotion.current = null;
    if (joystick) {
      setThumb({ x:0, y:0 });
      setZoomPosition(0);
    }
    const wasHolding = holding.current;
    holding.current = false;
    if (wasHolding) onActiveChange?.(false);
    return wasHolding;
  }

  useEffect(() => {
    if (!roomView && !joystick) return;
    const stopHold = () => {
      if (clearHold()) input.release(() => callbacks.current.onStop());
    };
    const dropHidden = () => { if (document.hidden) stopHold(); };
    const endPointer = (event: PointerEvent) => {
      if (event.pointerId !== activePointer.current) return;
      if (event.type === "pointerup" && (drag.current?.direction || zoomMotion.current)) playPtzHaptic("neutral");
      stopHold();
    };
    document.addEventListener("visibilitychange", dropHidden);
    window.addEventListener("pagehide", stopHold);
    // Capture terminal events even if Safari didn't capture the pointer or
    // the finger was released over a different control.
    window.addEventListener("pointerup", endPointer, true);
    window.addEventListener("pointercancel", endPointer, true);
    return () => {
      stopHold();
      document.removeEventListener("visibilitychange", dropHidden);
      window.removeEventListener("pagehide", stopHold);
      window.removeEventListener("pointerup", endPointer, true);
      window.removeEventListener("pointercancel", endPointer, true);
    };
  }, [input, roomView, joystick, onActiveChange]);
  useEffect(() => {
    if (disabled && clearHold() && (roomView || joystick)) input.release(() => callbacks.current.onStop());
  }, [disabled, input, roomView, joystick]);

  function releaseMotion() {
    if (roomView || joystick) input.release(() => callbacks.current.onStop());
    else void onStop();
  }

  function beginMotion(kind: "ptz_move" | "ptz_zoom", payload: CommandPayload) {
    holding.current = true;
    onActiveChange?.(true);
    if (!roomView) { void onCommand(kind, payload); return; }
    const startedAt = performance.now();
    const sample = () => {
      if (!holding.current) return;
      // Bound even a gesture whose release event the browser lost.
      if (document.hidden || performance.now() - startedAt >= ROOM_HOLD_LIMIT_MS) { endMove(); return; }
      const sampledAt = Date.now();
      input.move(sampledAt, () => callbacks.current.onCommand(kind, payload, sampledAt));
    };
    sample();
    // The camera watchdog only sustains motion while fresh samples arrive.
    // The coalescer allows one in flight and only the latest waiting sample.
    repeat.current = setInterval(sample, fastRoom ? 100 : ROOM_HOLD_SAMPLE_MS);
  }

  function beginMove(direction: PtzDirection) {
    if (!disabled) beginMotion("ptz_move", { direction, speed });
  }

  function endMove(feedback = false) {
    const wasDeflected = drag.current?.direction || zoomMotion.current || keyHeld.current;
    if (clearHold()) {
      if (feedback && wasDeflected) playPtzHaptic("neutral");
      releaseMotion();
    }
  }

  function stopNow() {
    clearHold();
    releaseMotion();
    playPtzHaptic("stop");
  }

  function updateSpeed(next: number) {
    if (next === speed) return;
    const now = performance.now();
    if (now - lastSpeedPulseAt.current >= 65) {
      lastSpeedPulseAt.current = now;
      playPtzHaptic("speed");
    }
    onSpeedChange(next);
  }

  function beginZoom(direction: ZoomDirection) {
    if (!disabled && supportsZoom) beginMotion("ptz_zoom", { direction, speed });
  }

  function bindHold(
    begin: () => void,
  ): {
    onPointerDown: PointerEventHandler<HTMLButtonElement>;
    onPointerUp: PointerEventHandler<HTMLButtonElement>;
    onPointerCancel: PointerEventHandler<HTMLButtonElement>;
    onPointerLeave: PointerEventHandler<HTMLButtonElement>;
  } {
    return {
      onPointerDown: (event) => {
        if (disabled || activePointer.current !== null || (event.pointerType === "mouse" && event.button !== 0)) return;
        // iOS Safari: prevent synthetic mouse events + scrolling while holding.
        event.preventDefault();
        activePointer.current = event.pointerId;
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          /* some WebKits throw if capture is unsupported mid-gesture */
        }
        begin();
      },
      onPointerUp: (event) => {
        if (activePointer.current != null && event.pointerId !== activePointer.current) return;
        endMove();
      },
      onPointerCancel: (event) => {
        if (activePointer.current != null && event.pointerId !== activePointer.current) return;
        endMove();
      },
      // Do NOT use onLostPointerCapture — iOS fires it immediately after
      // setPointerCapture and would stop the move before it starts.
      onPointerLeave: (event) => {
        // Only end if we never captured (desktop mouse leave without capture).
        if (activePointer.current == null) endMove();
        else if (event.pointerType === "mouse" && !event.buttons) endMove();
      },
    };
  }

  function sampleDrag() {
    const projection = drag.current;
    const previous = lastDrag.current;
    const direction = projection?.direction;
    const speed = joystickSpeed(projection?.strength ?? 0, callbacks.current.speed);
    if (!direction || !speed) {
      lastDrag.current = null;
      if (previous) releaseMotion();
      return;
    }
    if (!roomView && previous?.direction === direction && previous.speed === speed) return;
    const command = { direction, speed };
    lastDrag.current = command;
    const sampledAt = Date.now();
    input.move(sampledAt, () => callbacks.current.onCommand("ptz_move", command, roomView ? sampledAt : undefined));
  }

  function positionDrag(event: ReactPointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const p = projectJoystick(event.clientX - box.left - box.width / 2, event.clientY - box.top - box.height / 2, Math.min(box.width, box.height) * 0.34);
    const wasDeflected = Boolean(drag.current?.direction);
    drag.current = p;
    setThumb({ x:p.x, y:p.y });
    if (wasDeflected !== Boolean(p.direction)) playPtzHaptic(p.direction ? "engage" : "neutral");
    // Direction changes respond immediately. Speed-only changes ride the
    // existing bounded sample timer instead of sending on every pointer event.
    if ((lastDrag.current?.direction ?? null) !== p.direction) sampleDrag();
  }

  function startDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (disabled || holding.current || activePointer.current!==null || (event.pointerType==="mouse" && event.button!==0)) return;
    event.preventDefault();
    activePointer.current=event.pointerId;
    holding.current=true;
    onActiveChange?.(true);
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* window still catches release */ }
    const startedAt=performance.now();
    positionDrag(event);
    repeat.current=setInterval(()=>{
      if (document.hidden || performance.now()-startedAt>=ROOM_HOLD_LIMIT_MS) { endMove(); return; }
      sampleDrag();
    },fastRoom ? 100 : ROOM_HOLD_SAMPLE_MS);
  }

  function setZoomDeflection(value: number) {
    const previous = zoomMotion.current;
    const next = zoomRockerMotion(value, zoomLevels);
    setZoomPosition(value);
    zoomMotion.current = next;
    if (Boolean(previous) !== Boolean(next)) playPtzHaptic(next ? "engage" : "neutral");
    if (previous && (!next || previous.direction !== next.direction)) releaseMotion();
    if (next && (!previous || !roomView)) sampleZoomRocker();
  }

  function sampleZoomRocker() {
    const command = zoomMotion.current;
    if (!command) return;
    const sampledAt = Date.now();
    input.move(sampledAt, () => callbacks.current.onCommand("ptz_zoom", command, roomView ? sampledAt : undefined));
  }

  function beginZoomRocker() {
    holding.current = true;
    onActiveChange?.(true);
    const startedAt = performance.now();
    repeat.current = setInterval(() => {
      if (document.hidden || performance.now() - startedAt >= ROOM_HOLD_LIMIT_MS) { endMove(); return; }
      if (roomView) sampleZoomRocker();
    }, fastRoom ? 100 : ROOM_HOLD_SAMPLE_MS);
  }

  function positionZoom(event: ReactPointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    setZoomDeflection(projectZoomRocker(box.top + box.height / 2 - event.clientY, box.height * .39));
  }

  const rocker = supportsZoom && (
    <div className="flo-room-zoom" aria-label="Zoom controls">
      <span className="text-xs font-medium text-muted-foreground">Zoom</span>
      <div
        role="slider" tabIndex={disabled ? -1 : 0} aria-disabled={disabled || undefined}
        aria-label="Zoom rocker" aria-valuemin={-100} aria-valuemax={100} aria-valuenow={zoomPosition}
        aria-valuetext={zoomPosition === 0 ? "Stopped" : `Zoom ${zoomPosition > 0 ? "in" : "out"} ${Math.abs(zoomPosition)} percent`}
        aria-orientation="vertical"
        className="flo-room-zoom-rocker relative touch-none select-none outline-none focus-visible:ring-2 focus-visible:ring-ring aria-disabled:opacity-45"
        onPointerDown={event => {
          if (disabled || holding.current || activePointer.current !== null || (event.pointerType === "mouse" && event.button !== 0)) return;
          event.preventDefault();
          activePointer.current = event.pointerId;
          try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* Window catches release. */ }
          beginZoomRocker();
          positionZoom(event);
        }}
        onPointerMove={event => { if (event.pointerId === activePointer.current && holding.current) positionZoom(event); }}
        onPointerUp={event => { if (event.pointerId === activePointer.current) endMove(true); }}
        onPointerCancel={event => { if (event.pointerId === activePointer.current) endMove(); }}
        onKeyDown={event => {
          if (event.key === "Escape") { endMove(); return; }
          if (disabled || holding.current || !["ArrowUp", "ArrowDown", "+", "-"].includes(event.key)) return;
          event.preventDefault();
          keyHeld.current = event.key;
          beginZoomRocker();
          setZoomDeflection(event.key === "ArrowUp" || event.key === "+" ? 55 : -55);
        }}
        onKeyUp={event => { if (event.key === keyHeld.current) { event.preventDefault(); endMove(true); } }}
        onBlur={() => { if (keyHeld.current) endMove(); }}
      >
        <span aria-hidden="true" className="flo-room-zoom-plus">+</span>
        <span aria-hidden="true" className="flo-room-zoom-minus">−</span>
        <span aria-hidden="true" className="flo-room-zoom-thumb" style={{top:`${50 - .32 * zoomPosition}%`}} />
      </div>
    </div>
  );

  const stick = (
          <div
            role="group" aria-label="Pan and tilt joystick. Drag or use arrow keys." aria-disabled={disabled || undefined}
            tabIndex={disabled ? -1 : 0}
            className="flo-fitted-joystick relative size-28 shrink-0 touch-none select-none rounded-full border border-border bg-muted/40 shadow-inner outline-none focus-visible:ring-2 focus-visible:ring-ring aria-disabled:opacity-45 min-[390px]:size-32 sm:size-40"
            style={{touchAction:"none",WebkitUserSelect:"none",WebkitTouchCallout:"none"}}
            onContextMenu={(event)=>event.preventDefault()}
            onPointerDown={startDrag}
            onPointerMove={(event)=>{if(event.pointerId===activePointer.current && holding.current)positionDrag(event);}}
            onPointerUp={(event)=>{if(event.pointerId===activePointer.current)endMove(true);}}
            onPointerCancel={(event)=>{if(event.pointerId===activePointer.current)endMove();}}
            onKeyDown={(event)=>{
              const direction=KEY_DIR[event.key];
              if(event.key==="Escape"){endMove();return;}
              if(!direction || disabled)return;
              event.preventDefault();
              if(holding.current || event.repeat)return;
              keyHeld.current=event.key;
              playPtzHaptic("engage");
              beginMove(direction);
            }}
            onKeyUp={(event)=>{if(event.key===keyHeld.current){event.preventDefault();endMove(true);}}}
            onBlur={()=>{if(keyHeld.current)endMove();}}
          >
            <span aria-hidden="true" className="flo-fitted-joystick-ring pointer-events-none absolute inset-6 rounded-full border border-border/60" />
            <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-1 text-center text-sm text-muted-foreground">↑</span>
            <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-1 text-center text-sm text-muted-foreground">↓</span>
            <span aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-sm text-muted-foreground">←</span>
            <span aria-hidden="true" className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-sm text-muted-foreground">→</span>
            <span aria-hidden="true" className="flo-fitted-joystick-thumb pointer-events-none absolute left-1/2 top-1/2 size-12 rounded-full border border-primary/40 bg-primary/15 shadow-sm"
              style={{transform:`translate(calc(-50% + ${thumb.x}px), calc(-50% + ${thumb.y}px))`}}>
              <span className="absolute inset-[35%] rounded-full bg-primary" />
            </span>
          </div>
  );
  const zoom = (supportsZoom ? (
          <div className="flex flex-col gap-2" style={{ touchAction: "none" }}>
            <button
              type="button"
              aria-label="Zoom in"
              disabled={disabled}
              className="min-h-14 min-w-16 touch-none rounded-md border bg-muted/40 text-lg font-semibold disabled:opacity-40 active:bg-muted"
              style={{ touchAction: "none", WebkitUserSelect: "none", WebkitTouchCallout: "none" }}
              {...bindHold(() => beginZoom("in"))}
            >
              +
            </button>
            <button
              type="button"
              aria-label="Zoom out"
              disabled={disabled}
              className="min-h-14 min-w-16 touch-none rounded-md border bg-muted/40 text-lg font-semibold disabled:opacity-40 active:bg-muted"
              style={{ touchAction: "none", WebkitUserSelect: "none", WebkitTouchCallout: "none" }}
              {...bindHold(() => beginZoom("out"))}
            >
              −
            </button>
          </div>
        ) : null);
  if (joystick) return (
    <div className="flo-fitted-ptz" onContextMenu={(event)=>event.preventDefault()}>
      <label className="flo-fitted-speed min-w-0" htmlFor={speedLabel}>
        <span className="flex justify-between gap-2 text-xs font-semibold text-muted-foreground">
          <span>Movement speed</span><span className="tabular-nums text-primary">{speed}</span>
        </span>
        <input type="range" id={speedLabel} value={speedIndex} min={0} max={Math.max(0, zoomLevels.length - 1)}
          step={1} aria-valuetext={String(speed)} disabled={disabled || zoomLevels.length < 2}
          onChange={event => updateSpeed(zoomLevels[Number(event.target.value)] ?? speed)}
          className="h-9 w-full min-w-0 accent-primary" />
        <span aria-hidden="true" className="flo-room-control-hint flex justify-between text-[11px] text-muted-foreground"><span>Precise</span><span>Fast</span></span>
      </label>
      <div className="flo-fitted-ptz-aim">
        <div className="flo-room-stick">{stick}</div>
        {rocker}
      </div>
      <p aria-hidden="true" className="flo-room-control-hint col-span-2 text-center text-xs text-muted-foreground">
        Drag to move · Release to center
      </p>
      <div className="flo-room-ptz-actions">
        <Button type="button" variant="destructive" disabled={disabled} className="flo-room-ptz-stop min-h-11 min-w-0 px-2 text-sm font-semibold" onClick={stopNow}>
          <SquareIcon aria-hidden="true" className="size-3 fill-current" /> Stop
        </Button>
        <Button type="button" variant="outline" aria-label="Release camera control" disabled={releaseDisabled} className="min-h-11 min-w-0 px-2 text-sm font-semibold"
          onClick={()=>{endMove();void onRelease();}}>Release control</Button>
      </div>
      {supportsFocus ? (
          <Dialog open={presetDialog} onOpenChange={setPresetDialog}>
            <DialogTrigger render={<Button type="button" variant="outline" disabled={disabled} className="col-span-2 min-h-11 min-w-0 px-2" />}>Focus</DialogTrigger>
            <DialogContent>
              <DialogTitle>Camera focus</DialogTitle>
              <div className="flex flex-wrap gap-2">
                {(["near","far","auto"] as const).map(direction=><Button key={direction} type="button" variant="outline" disabled={disabled}
                  onClick={()=>void onCommand("ptz_focus",{direction})}>{direction==="auto"?"Auto focus":`Focus ${direction}`}</Button>)}
              </div>
            </DialogContent>
          </Dialog>
        ):null}
    </div>
  );


  return (
    <div className="space-y-4" onContextMenu={roomView ? (event) => event.preventDefault() : undefined}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <Label htmlFor={speedLabel}>Movement speed</Label>
          <select
            id={speedLabel}
            className="flex h-11 min-w-[7rem] rounded-md border bg-background px-3 text-base sm:h-10 sm:text-sm"
            value={speed}
            disabled={disabled}
            onChange={(event) => updateSpeed(Number(event.target.value))}
          >
            {speeds.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </div>
        <Button
          type="button"
          variant="destructive"
          className="min-h-12 min-w-[8rem] text-base font-semibold"
          disabled={disabled}
          onClick={stopNow}
        >
          Stop
        </Button>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 sm:gap-4">
        <div
          className="grid grid-cols-3 gap-2 select-none"
          onContextMenu={(event) => event.preventDefault()}
          style={{ touchAction: "none" }}
        >
          {DIRS.map((dir) => {
            if (dir.key === "center") {
              return (
                <div
                  key={dir.key}
                  className="flex min-h-14 items-center justify-center rounded-md border border-dashed text-muted-foreground sm:min-h-14"
                >
                  PTZ
                </div>
              );
            }
            const direction = dir.key;
            return (
              <button
                key={direction}
                type="button"
                aria-label={dir.aria}
                disabled={disabled}
                className="min-h-14 touch-none rounded-md border bg-muted/40 text-xl font-semibold disabled:opacity-40 active:bg-muted"
                style={{ touchAction: "none", WebkitUserSelect: "none", WebkitTouchCallout: "none" }}
                {...bindHold(() => beginMove(direction))}
              >
                {dir.label}
              </button>
            );
          })}
        </div>

        {zoom}
      </div>

      {presets.length > 0 ? (
        <div className="space-y-2">
          <Label>Presets</Label>
          <div className="flex flex-wrap gap-2">
            {presets.map((preset) => (
              <Button
                key={preset.id}
                type="button"
                size="sm"
                variant="outline"
                className="min-h-11"
                disabled={disabled}
                onClick={() => void onCommand("ptz_preset_recall", { presetId: preset.id })}
              >
                {preset.label}
              </Button>
            ))}
            {supportsPresetSave ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="min-h-11"
                disabled={disabled}
                onClick={() =>
                  void onCommand("ptz_preset_save", {
                    presetId: presets[0]?.id ?? "1",
                    label: presets[0]?.label ?? "Preset 1",
                  })
                }
              >
                Save current
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {supportsFocus ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="min-h-11"
            disabled={disabled}
            onClick={() => void onCommand("ptz_focus", { direction: "near" })}
          >
            Focus near
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="min-h-11"
            disabled={disabled}
            onClick={() => void onCommand("ptz_focus", { direction: "far" })}
          >
            Focus far
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="min-h-11"
            disabled={disabled}
            onClick={() => void onCommand("ptz_focus", { direction: "auto" })}
          >
            Auto focus
          </Button>
        </div>
      ) : null}

      <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={() => { endMove(); void onRelease(); }}>
        Release control
      </Button>
    </div>
  );
}
