import type { PtzDirection } from "./types";

const CLOCKWISE: readonly PtzDirection[] = [
  "right", "down_right", "down", "down_left", "left", "up_left", "up", "up_right",
];

/** Keep the thumb inside the ring and ignore small movements near the center. */
export function projectJoystick(dx: number, dy: number, radius: number) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(radius) || radius <= 0)
    return { x: 0, y: 0, direction: null };
  const distance = Math.hypot(dx, dy);
  if (distance < radius * 0.22) return { x: 0, y: 0, direction: null };
  const ratio = Math.min(1, radius / distance);
  const sector = (Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8;
  return { x: dx * ratio, y: dy * ratio, direction: CLOCKWISE[sector]! };
}
