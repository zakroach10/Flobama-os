import { expect, it, vi } from "vitest";
import {
  ROOM_VIEW_IDLE_MS,
  ROOM_VIEW_LEASE_MS,
  ROOM_VIEW_KEEPALIVE_MS,
  roomViewCanContinue,
  roomViewHostEnabled,
  roomViewDeviceReady,
  FLOBAMA_ROOM_VIEW_PILOT_VENUE,
} from "../src/lib/cameras/room-view-session";
import { createMoveWatchdog } from "../clients/mac-camera-connector/lib/watchdog.mjs";

it("uses ninety minutes of visible-panel inactivity, not ninety seconds", () => {
  const now = Date.parse("2026-12-19T12:00:00Z");
  expect(ROOM_VIEW_IDLE_MS).toBe(5_400_000);
  expect(roomViewCanContinue(true, now, now + 90_000)).toBe(true);
  expect(roomViewCanContinue(true, now, now + ROOM_VIEW_IDLE_MS - 1)).toBe(true);
  expect(roomViewCanContinue(true, now, now + ROOM_VIEW_IDLE_MS)).toBe(false);
  expect(roomViewCanContinue(false, now, now + 1)).toBe(false);
  expect(roomViewCanContinue(true, Number.NaN, now)).toBe(false);
  expect(roomViewCanContinue(true, now + 1, now)).toBe(false);
  expect(ROOM_VIEW_LEASE_MS).toBeLessThan(ROOM_VIEW_IDLE_MS);
  expect(ROOM_VIEW_KEEPALIVE_MS * 2).toBeLessThan(ROOM_VIEW_LEASE_MS);
});

it("sends a real stop callback to each moving source on local block or transport failure", () => {
  vi.useFakeTimers();
  try {
    const stop = vi.fn();
    const watchdog = createMoveWatchdog({ timeoutMs:1200,onFire:stop,log:vi.fn() });
    watchdog.arm("stage");
    watchdog.arm("room");
    watchdog.stopAll();
    watchdog.stopAll();
    vi.advanceTimersByTime(1300);
    expect(stop.mock.calls).toEqual([["stage"],["room"]]);
  } finally { vi.useRealTimers(); }
});

it("keeps the production pilot limited to the FloBama venue", () => {
  expect(roomViewHostEnabled("1", "production")).toBe(false);
  expect(roomViewHostEnabled("1", "production", "unrelated")).toBe(false);
  expect(roomViewHostEnabled(undefined, "production", FLOBAMA_ROOM_VIEW_PILOT_VENUE)).toBe(true);
  expect(roomViewHostEnabled(undefined, "preview")).toBe(false);
  expect(roomViewHostEnabled("1", "preview")).toBe(true);
});

it("shows the pilot only for a recently reachable, opted-in Mac worker", () => {
  expect(roomViewDeviceReady({online:true,revokedAt:null,statusDetail:"Room View ready · Mac 1.4.5"})).toBe(true);
  expect(roomViewDeviceReady({online:false,revokedAt:null,statusDetail:"Room View ready · Mac 1.4.5"})).toBe(false);
  expect(roomViewDeviceReady({online:true,revokedAt:"2026-12-19",statusDetail:"Room View ready · Mac 1.4.5"})).toBe(false);
  expect(roomViewDeviceReady({online:true,revokedAt:null,statusDetail:"Mac 1.4.5"})).toBe(false);
});
