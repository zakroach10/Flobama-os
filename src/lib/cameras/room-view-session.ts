/** Room View's preview is explicit and ends if the viewer goes away. */
export const ROOM_VIEW_IDLE_MS = 90 * 60_000;
export const ROOM_VIEW_LEASE_MS = 60_000;
export const ROOM_VIEW_KEEPALIVE_MS = 20_000;
export const ROOM_VIEW_READY_MARKER = "Room View ready";
export function roomViewDeviceReady(device: {online: boolean; revokedAt: string | null; statusDetail?: string | null}) {
  return device.online && !device.revokedAt && Boolean(device.statusDetail?.startsWith(ROOM_VIEW_READY_MARKER+" ·"));
}

export function roomViewCanContinue(visible: boolean, lastActivity: number, now: number) {
  return visible && Number.isFinite(lastActivity) && now >= lastActivity &&
    now - lastActivity < ROOM_VIEW_IDLE_MS;
}

export const FLOBAMA_ROOM_VIEW_PILOT_VENUE = "11111111-1111-4111-8111-111111111111";
/** Production signaling is limited to this venue and still requires its signed-in admin. */
export function roomViewHostEnabled(flag: string | undefined, deployment: string | undefined, venueId?: string | null) {
  if (deployment === "production") return venueId === FLOBAMA_ROOM_VIEW_PILOT_VENUE;
  return flag === "1";
}
