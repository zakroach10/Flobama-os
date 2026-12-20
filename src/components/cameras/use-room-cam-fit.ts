"use client";

import { useLayoutEffect, useRef } from "react";

export function roomCamFit(height: number) {
  return height < 260 ? "tight" : height < 360 ? "compact" : "normal";
}

/** Measure the space left by the app header, presets, and dock, not the device height. */
export function useRoomCamFit(active: boolean, cameraId: string | null) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const stage = ref.current;
    if (!active || !cameraId || !stage) return;
    const update = () => {
      const height = Math.round(stage.getBoundingClientRect().height);
      if (height <= 0) return;
      stage.style.setProperty("--room-stage-height", `${height}px`);
      stage.dataset.roomFit = roomCamFit(height);
    };
    update();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", update);
      return () => window.removeEventListener("resize", update);
    }
    const observer = new ResizeObserver(update);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [active, cameraId]);
  return ref;
}
