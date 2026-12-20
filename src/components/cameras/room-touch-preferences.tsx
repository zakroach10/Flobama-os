"use client";

import { useSyncExternalStore } from "react";

const KEY = "flobama.room-cam.touch.v1";
const CHANGE = "flobama-room-touch-preferences";
let memory = "";
const DEFAULT = { leftHanded: false, speed: 8 };

function getSnapshot() {
  try { return memory || window.localStorage.getItem(KEY) || ""; }
  catch { return memory; }
}
function subscribe(callback: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === KEY) { memory = ""; callback(); }
  };
  window.addEventListener(CHANGE, callback);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE, callback);
    window.removeEventListener("storage", onStorage);
  };
}

export function parseRoomTouchPreferences(raw: string) {
  try {
    const value: unknown = JSON.parse(raw);
    if (value && typeof value === "object") {
      const { leftHanded, speed } = value as Record<string, unknown>;
      return {
        leftHanded: leftHanded === true,
        speed: typeof speed === "number" && Number.isInteger(speed) && speed >= 1 && speed <= 100 ? speed : DEFAULT.speed,
      };
    }
  } catch { /* Unsupported or missing saved preferences use defaults. */ }
  return DEFAULT;
}

function write(next: ReturnType<typeof parseRoomTouchPreferences>) {
  const raw = JSON.stringify(next);
  try { window.localStorage.setItem(KEY, raw); memory = ""; }
  catch { memory = raw; }
  window.dispatchEvent(new Event(CHANGE));
}

export function useRoomTouchPreferences() {
  const raw = useSyncExternalStore(subscribe, getSnapshot, () => "");
  const preferences = parseRoomTouchPreferences(raw);
  return {
    ...preferences,
    setLeftHanded: (leftHanded: boolean) => write({ ...parseRoomTouchPreferences(getSnapshot()), leftHanded }),
    setPreferredSpeed: (speed: number) => write({ ...parseRoomTouchPreferences(getSnapshot()), speed }),
  };
}

export function RoomTouchPreferences() {
  const { leftHanded, setLeftHanded } = useRoomTouchPreferences();
  return <section className="rounded-xl border bg-card p-4">
    <h2 className="font-semibold">Room Cam controls</h2>
    <label className="mt-2 flex min-h-11 items-center justify-between gap-3 text-sm">
      <span>
        <span className="block font-medium">Left-handed layout</span>
        <span className="block text-muted-foreground">Move the zoom rocker to the left on this device.</span>
      </span>
      <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={leftHanded}
        onChange={event => setLeftHanded(event.target.checked)} />
    </label>
  </section>;
}
