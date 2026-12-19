/** Room View's preview is explicit and ends if the viewer goes away. */
export const ROOM_VIEW_IDLE_MS = 90 * 60_000;
export const ROOM_VIEW_LEASE_MS = 60_000;
export const ROOM_VIEW_KEEPALIVE_MS = 20_000;

export function roomViewCanContinue(visible: boolean, lastActivity: number, now: number) {
  return visible && Number.isFinite(lastActivity) && now >= lastActivity &&
    now - lastActivity < ROOM_VIEW_IDLE_MS;
}

/** Production staging: only an explicitly enabled non-production host may serve camera sessions. */
export function roomViewHostEnabled(flag: string | undefined, deployment: string | undefined) {
  return flag === "1" && deployment !== "production";
}
