import { describe, expect, it } from "vitest";
import {
  BOOTH_REVERSED_PAN, nativeVelocity, roomQueueDisposition,
  ROOM_CONTROL_POLL_MS,
} from "../clients/mac-camera-connector/lib/room-ptz.mjs";

const sample = (kind: string, direction: string, at: number) => ({
  kind, payload: { direction, speed: 12 }, expiresAt: new Date(at + 2500).toISOString(),
});

describe("Room View camera controls", () => {
  it("corrects only the booth camera horizontal axis, including diagonals", () => {
    expect(nativeVelocity(sample("ptz_move", "left", 0), BOOTH_REVERSED_PAN)).toBe("move 0.5 0 0");
    expect(nativeVelocity(sample("ptz_move", "up_right", 0), BOOTH_REVERSED_PAN)).toBe("move -0.5 0.5 0");
    expect(nativeVelocity(sample("ptz_move", "down_left", 0), BOOTH_REVERSED_PAN)).toBe("move 0.5 -0.5 0");
    expect(nativeVelocity(sample("ptz_move", "left", 0), "other camera")).toBe("move -0.5 0 0");
    expect(nativeVelocity(sample("ptz_zoom", "in", 0), BOOTH_REVERSED_PAN)).toBe("move 0 0 0.5");
  });
  it("does not execute movement that a stop or newer move superseded", () => {
    const left = sample("ptz_move", "left", 1000);
    const right = sample("ptz_move", "right", 1100);
    const stop = sample("ptz_stop", "", 1150);
    expect(roomQueueDisposition(left, right, 1190)).toBe("expired");
    expect(roomQueueDisposition(right, right, 1190)).toBeNull();
    expect(roomQueueDisposition(right, stop, 1190)).toBe("expired");
    expect(roomQueueDisposition(stop, stop, 1190)).toBeNull();
  });
  it("drops delayed motion but honors an unexpired stop and keeps polls bounded", () => {
    const move = sample("ptz_move", "left", 1000);
    const stop = sample("ptz_stop", "", 1000);
    expect(roomQueueDisposition(move, move, 1901)).toBe("expired");
    expect(roomQueueDisposition(stop, stop, 2000)).toBeNull();
    expect(roomQueueDisposition(stop, stop, 3500)).toBe("expired");
    expect(ROOM_CONTROL_POLL_MS).toBe(200);
  });
});

it("does not reset a movement's age when a delayed browser request enters the queue",()=>{
 const move = { ...sample("ptz_move","left",2200), payload:{direction:"left",speed:12,roomSampleAt:1000} };
 expect(roomQueueDisposition(move,move,2300)).toBeNull();
 expect(roomQueueDisposition(move,move,2800)).toBe("expired");
});

it("rejects a stale booth queue even if the total gesture age is otherwise allowed",()=>{
 const move = { ...sample("ptz_move","left",1500), payload:{direction:"left",speed:12,roomSampleAt:1400} };
 expect(roomQueueDisposition(move,move,2399)).toBeNull();
 expect(roomQueueDisposition(move,move,2400)).toBe("expired");
});
