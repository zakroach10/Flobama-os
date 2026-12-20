"use client";

import Link from "next/link";
import { Camera, ChevronDown } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { issueCameraCommandAction } from "@/actions/cameras";
import { Button } from "@/components/ui/button";
import { SharedRoomPreview } from "@/components/cameras/shared-room-preview";
import type { DashboardRoomSource } from "@/lib/cameras/dashboard-room-view";

export type DashboardRoomCamera = DashboardRoomSource & {
  presets?: { id: string; label: string }[];
  externalControlsOn?: boolean;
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
        <span className="text-xs text-muted-foreground">Stops after an hour of inactivity</span>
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
  const onLiveChange = useCallback((live: boolean, id?: string) => {
    setSessionId(live ? id ?? null : null);
  }, []);

  async function recall(preset: { id: string; label: string }) {
    if (!sessionId || !camera.externalControlsOn || inFlight.current || document.hidden) return;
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

  return (
    <>
      <div className="flo-dashboard-video w-full">
        <SharedRoomPreview cameraId={camera.id} title={camera.title} embedded autoStart
          onLiveChange={onLiveChange}
          headerActions={<Link href="/cameras" className="inline-flex min-h-10 items-center text-xs font-medium text-primary underline-offset-4 hover:underline sm:min-h-7">Open Room Cam</Link>} />
      </div>
      {presets.length > 0 && (
        <section aria-label="Camera presets" className="space-y-1.5">
          <h3 className="text-xs font-semibold">Camera presets</h3>
          <div className="flex flex-wrap gap-1.5">
            {presets.map((preset) => (
              <Button key={preset.id} type="button" variant="outline" size="sm"
                className="min-h-11 max-w-full whitespace-normal text-left sm:min-h-9"
                disabled={!sessionId || !camera.externalControlsOn || pending !== null}
                onClick={() => void recall(preset)}>
                {pending === preset.id ? "Sending…" : preset.label}
              </Button>
            ))}
          </div>
          <p role="status" className="text-xs text-muted-foreground">
            {!camera.externalControlsOn ? "Camera controls are off at the booth. Open Room Cam for control options."
              : !sessionId ? "Presets unlock when live video starts."
              : notice?.sessionId === sessionId ? notice.message : null}
          </p>
        </section>
      )}
    </>
  );
}
