"use client";

import { useSyncExternalStore } from "react";

const KEY = "flobama-wall-show-obs-tools";
const EVENT = "flobama:wall-obs-tools";
let inMemory = false;

function subscribe(notify: () => void) {
  window.addEventListener(EVENT,notify);
  window.addEventListener("storage",notify);
  return () => {
    window.removeEventListener(EVENT,notify);
    window.removeEventListener("storage",notify);
  };
}

function readVisibility() {
  try { return localStorage.getItem(KEY) === "yes"; } catch { return inMemory; }
}

export function useWallObsVisibility() {
  return useSyncExternalStore(subscribe,readVisibility,()=>false);
}

export function WallObsVisibilityToggle() {
  const show = useWallObsVisibility();
  return (
    <label className="flex min-h-10 cursor-pointer items-center justify-between gap-3 px-2 text-sm font-medium">
      <span>Show OBS tools</span>
      <input type="checkbox" role="switch" checked={show} className="size-4 shrink-0 accent-primary"
        onChange={(event) => {
          inMemory=event.currentTarget.checked;
          try { localStorage.setItem(KEY,inMemory ? "yes" : "no"); } catch { /* still applies in this tab */ }
          window.dispatchEvent(new Event(EVENT));
        }} />
    </label>
  );
}
