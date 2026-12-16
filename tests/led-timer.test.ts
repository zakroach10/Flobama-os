import { describe, expect, it } from "vitest";
import {
  formatLedTimerClock,
  formatLedTimerSeconds,
  ledTimerClockSeconds,
  ledTimerDisplayMs,
  ledTimerDurationMs,
  ledTimerElapsedMs,
  ledTimerFinished,
  ledTimerFromRow,
  ledTimerIsNewer,
  ledTimerShouldReturnToHouse,
  ledTimerUnusedMs,
  parseLedTimerSnapshot,
  type LedTimerSnapshot,
} from "@/lib/screens/led-timer";

function timer(overrides: Partial<LedTimerSnapshot> = {}): LedTimerSnapshot {
  return {
    active: true,
    mode: "countdown",
    label: "Last call",
    durationMs: 5 * 60_000,
    startedAt: "2026-12-16T18:00:00.000Z",
    accumulatedPausedMs: 0,
    pausedAt: null,
    updatedAt: "2026-12-16T18:00:00.000Z",
    ...overrides,
  };
}

const start = Date.parse("2026-12-16T18:00:00.000Z");

describe("LED wall timer clock", () => {
  it("holds a countdown at its full length for the first second", () => {
    const row = timer();
    expect(formatLedTimerClock(row, start)).toBe("5:00");
    expect(formatLedTimerClock(row, start + 999)).toBe("5:00");
    expect(formatLedTimerClock(row, start + 1000)).toBe("4:59");
  });

  it("shows 0:00 and a finished state at zero without going negative", () => {
    const row = timer({ durationMs: 5_000 });
    expect(ledTimerDisplayMs(row, start + 4_001)).toBe(999);
    expect(formatLedTimerClock(row, start + 4_001)).toBe("0:01");
    expect(ledTimerFinished(row, start + 4_001)).toBe(false);
    expect(formatLedTimerClock(row, start + 5_000)).toBe("0:00");
    expect(ledTimerFinished(row, start + 5_000)).toBe(true);
    expect(ledTimerDisplayMs(row, start + 20_000)).toBe(0);
    expect(formatLedTimerClock(row, start + 20_000)).toBe("0:00");
    expect(ledTimerFinished(row, start + 20_000)).toBe(true);
  });

  it("freezes while paused and continues after the paused gap", () => {
    const running = timer({ mode: "stopwatch", durationMs: 0 });
    expect(ledTimerElapsedMs(running, start + 10_000)).toBe(10_000);
    const paused = timer({
      mode: "stopwatch",
      durationMs: 0,
      pausedAt: new Date(start + 10_000).toISOString(),
    });
    expect(ledTimerElapsedMs(paused, start + 25_000)).toBe(10_000);
    expect(formatLedTimerClock(paused, start + 25_000)).toBe("0:10");
    const resumed = timer({
      mode: "stopwatch",
      durationMs: 0,
      accumulatedPausedMs: 15_000,
      pausedAt: null,
    });
    expect(ledTimerElapsedMs(resumed, start + 30_000)).toBe(15_000);
    expect(formatLedTimerClock(resumed, start + 30_000)).toBe("0:15");
  });

  it("formats an hour-long stopwatch", () => {
    const row = timer({ mode: "stopwatch", durationMs: 0 });
    expect(ledTimerClockSeconds(row, start + 3_661_000)).toBe(3661);
    expect(formatLedTimerSeconds(3661)).toBe("1:01:01");
    expect(formatLedTimerClock(row, start)).toBe("0:00");
    expect(ledTimerFinished(row, start + 3_661_000)).toBe(false);
  });

  it("maps a database row and ignores a missing one", () => {
    expect(ledTimerFromRow(null).active).toBe(false);
    const parsed = parseLedTimerSnapshot({
      active: true,
      mode: "stopwatch",
      label: "  Happy   hour ",
      durationMs: 60_000,
      startedAt: "2026-12-16T18:00:00.000Z",
      accumulatedPausedMs: 0,
      pausedAt: null,
      updatedAt: "2026-12-16T18:00:01.000Z",
    });
    expect(parsed.label).toBe("Happy hour");
    expect(parsed.mode).toBe("stopwatch");
    expect(ledTimerDurationMs(1, 5)).toBe(65_000);
    expect(ledTimerDurationMs(10, 0)).toBe(600_000);
  });

  it("returns a finished countdown to house ads after two minutes at zero", () => {
    const row = timer({ durationMs: 60_000 });
    const finishedAt = start + 60_000;
    expect(ledTimerUnusedMs(row, finishedAt + 30_000)).toBe(30_000);
    expect(ledTimerShouldReturnToHouse(row, finishedAt + 119_000)).toBe(false);
    expect(ledTimerShouldReturnToHouse(row, finishedAt + 120_000)).toBe(true);
  });

  it("returns a paused timer to house ads after two minutes", () => {
    const pausedAt = new Date(start + 10_000).toISOString();
    const row = timer({ mode: "stopwatch", durationMs: 0, pausedAt });
    expect(ledTimerShouldReturnToHouse(row, start + 10_000 + 119_000)).toBe(false);
    expect(ledTimerShouldReturnToHouse(row, start + 10_000 + 120_000)).toBe(true);
  });

  it("leaves a running countdown or stopwatch on the wall", () => {
    expect(ledTimerUnusedMs(timer(), start + 30_000)).toBeNull();
    expect(ledTimerShouldReturnToHouse(timer(), start + 60_000)).toBe(false);
    const stopwatch = timer({ mode: "stopwatch", durationMs: 0 });
    expect(ledTimerShouldReturnToHouse(stopwatch, start + 30 * 60_000)).toBe(false);
    expect(ledTimerShouldReturnToHouse(timer({ active: false }), start + 10 * 60_000)).toBe(false);
  });

  it("keeps an older poll from rewinding a newer control", () => {
    const older = timer({ updatedAt: "2026-12-16T18:00:00.000Z" });
    const newer = timer({ updatedAt: "2026-12-16T18:00:02.000Z", pausedAt: "2026-12-16T18:00:02.000Z" });
    expect(ledTimerIsNewer(newer, older)).toBe(true);
    expect(ledTimerIsNewer(older, newer)).toBe(false);
  });
});
