"use client";

import Link from "next/link";
import { Camera, ChevronDown } from "lucide-react";
import { useState } from "react";
import { LiveRoomPreview } from "@/components/cameras/live-room-preview";
import type { DashboardRoomSource } from "@/lib/cameras/dashboard-room-view";

export function DashboardRoomView({ cameras }: { cameras: DashboardRoomSource[] }) {
  const [open, setOpen] = useState(true);
  const [selectedId, setSelectedId] = useState("");
  const selected = cameras.find((camera) => camera.id === selectedId) ?? cameras[0];

  if (!selected) {
    return (
      <section aria-label="Room View" className="flex shrink-0 flex-wrap items-center gap-2 rounded-xl border bg-card px-3 py-2">
        <Camera className="size-4 text-muted-foreground" aria-hidden="true" />
        <h2 className="text-sm font-semibold">Room View</h2>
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
        <span className="text-sm font-semibold">Room View</span>
        <span className="text-xs text-muted-foreground">Live camera · 1 hour idle timeout</span>
        <ChevronDown className="ml-auto size-4 text-muted-foreground group-open:rotate-180" aria-hidden="true" />
      </summary>
      {open ? (
        <div className="min-w-0 space-y-2 border-t p-2.5 sm:space-y-3 sm:p-3">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            {cameras.length > 1 ? (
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
            ) : null}
            <Link href="/cameras" className="ml-auto inline-flex min-h-10 items-center text-xs font-medium text-primary underline-offset-4 hover:underline sm:min-h-7">
              Open Room Cam
            </Link>
          </div>
          <div className="w-full max-w-xl">
            <LiveRoomPreview key={selected.id} cameraId={selected.id} title={selected.title} autoStart />
          </div>
        </div>
      ) : null}
    </details>
  );
}
