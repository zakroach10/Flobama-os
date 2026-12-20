import type { PtzDirection } from "./types";

const CLOCKWISE: readonly PtzDirection[] = [
  "right", "down_right", "down", "down_left", "left", "up_left", "up", "up_right",
];

const DEAD_ZONE = 0.22;

/** Ramp from precise aiming to the selected speed ceiling without changing directions or protocols. */
export function joystickSpeed(strength: number, ceiling: number) {
  if (!Number.isFinite(strength) || strength <= 0 || !Number.isFinite(ceiling) || ceiling < 1) return 0;
  const limit = Math.max(1, Math.min(24, Math.floor(ceiling)));
  return 1 + Math.round((limit - 1) * Math.min(1, strength) ** 1.35);
}

/** Keep the thumb inside the ring and ignore small movements near the center. */
export function projectJoystick(dx: number, dy: number, radius: number) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(radius) || radius <= 0)
    return { x: 0, y: 0, direction: null, strength: 0 };
  const distance = Math.hypot(dx, dy);
  if (distance <= radius * DEAD_ZONE) return { x: 0, y: 0, direction: null, strength: 0 };
  const ratio = Math.min(1, radius / distance);
  const sector = (Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8;
  const strength = Math.min(1, (distance / radius - DEAD_ZONE) / (1 - DEAD_ZONE));
  return { x: dx * ratio, y: dy * ratio, direction: CLOCKWISE[sector]!, strength };
}
