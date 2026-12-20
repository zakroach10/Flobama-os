import type { ZoomDirection } from "./types";

/** Signed deflection controls motion, not focal length; zero is always idle. */
export function projectZoomRocker(offset: number, travel: number) {
  if (!Number.isFinite(offset) || !Number.isFinite(travel) || travel <= 0) return 0;
  const normalized = Math.max(-1, Math.min(1, offset / travel));
  if (Math.abs(normalized) < .16) return 0;
  return Math.round(normalized * 100);
}

export function zoomRockerMotion(value: number, speeds: readonly number[]): {direction: ZoomDirection; speed: number} | null {
  if (!value || !Number.isFinite(value)) return null;
  const levels = [...new Set(speeds.filter(n => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
  if (!levels.length) return null;
  const strength = Math.min(1, Math.max(0, (Math.abs(value) / 100 - .16) / .84));
  return {direction: value > 0 ? "in" : "out", speed: levels[Math.round(strength * (levels.length - 1))]!};
}
