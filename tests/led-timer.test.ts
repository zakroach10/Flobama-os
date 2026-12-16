import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LedTimerFace } from "@/components/screens/led-timer-takeover";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { foodChallengeWonLabel } from "@/lib/food-challenge/label";
import type { ServerStationActor } from "@/lib/server-station/context";
import { retireUnusedLedTimerWith } from "@/lib/screens/led-timer-idle";
import { writeLedWallTimerControl, writeLedWallTimerStart } from "@/lib/screens/led-timer-write";
import {
  LED_TIMER_WON_HOLD_MS,
  LED_TIMER_WON_PHRASE,
  formatLedTimerClock,
  formatLedTimerSeconds,
  isLedTimerWonHold,
  ledTimerClockSeconds,
  ledTimerDisplayMs,
  ledTimerDurationMs,
  ledTimerElapsedMs,
  ledTimerFinished,
  ledTimerFromRow,
  ledTimerIsNewer,
  ledTimerShouldReturnToHouse,
  ledTimerStationStatus,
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

  it("keeps a Won screen up for 60 seconds, then returns it to house ads", () => {
    const won = timer({
      label: foodChallengeWonLabel("Alex Rivera"),
      durationMs: LED_TIMER_WON_HOLD_MS,
    });
    expect(isLedTimerWonHold(won)).toBe(true);
    expect(won.label).toContain(LED_TIMER_WON_PHRASE);
    expect(ledTimerStationStatus(won, start + 1_000)).toBe("Won — on the wall for one minute");
    expect(ledTimerShouldReturnToHouse(won, start + LED_TIMER_WON_HOLD_MS - 1)).toBe(false);
    expect(ledTimerShouldReturnToHouse(won, start + LED_TIMER_WON_HOLD_MS)).toBe(true);
    const paused = timer({
      label: won.label,
      durationMs: LED_TIMER_WON_HOLD_MS,
      pausedAt: new Date(start + 1_000).toISOString(),
    });
    expect(ledTimerShouldReturnToHouse(paused, start + LED_TIMER_WON_HOLD_MS - 1)).toBe(false);
    expect(ledTimerShouldReturnToHouse(paused, start + LED_TIMER_WON_HOLD_MS)).toBe(true);
    const ordinary = timer({ label: "Last call", durationMs: LED_TIMER_WON_HOLD_MS });
    expect(isLedTimerWonHold(ordinary)).toBe(false);
    expect(ledTimerShouldReturnToHouse(ordinary, start + LED_TIMER_WON_HOLD_MS)).toBe(false);
    expect(ledTimerShouldReturnToHouse(ordinary, start + LED_TIMER_WON_HOLD_MS + 120_000)).toBe(true);
    expect(isLedTimerWonHold(timer({ ...won, active: false }))).toBe(false);
    expect(ledTimerShouldReturnToHouse(timer({ ...won, active: false }), start + 10 * 60_000)).toBe(false);
  });

  it("keeps an older poll from rewinding a newer control", () => {
    const older = timer({ updatedAt: "2026-12-16T18:00:00.000Z" });
    const newer = timer({ updatedAt: "2026-12-16T18:00:02.000Z", pausedAt: "2026-12-16T18:00:02.000Z" });
    expect(ledTimerIsNewer(newer, older)).toBe(true);
    expect(ledTimerIsNewer(older, newer)).toBe(false);
  });

  it("renders a Won screen without a clock, and a normal countdown with one", () => {
    const won = timer({
      label: foodChallengeWonLabel("Alex Rivera"),
      durationMs: LED_TIMER_WON_HOLD_MS,
    });
    const wonHtml = renderToStaticMarkup(createElement(LedTimerFace, { timer: won, nowMs: start + 1_000, variant: "wall" }));
    expect(wonHtml).toContain('data-won-hold="true"');
    expect(wonHtml).toContain(">Won<");
    expect(wonHtml).toContain("Alex Rivera won the FloBama Food Challenge");
    expect(wonHtml).not.toContain("0:59");
    expect(wonHtml).not.toContain("Time");

    const clockHtml = renderToStaticMarkup(createElement(LedTimerFace, { timer: timer(), nowMs: start, variant: "wall" }));
    expect(clockHtml).toContain("5:00");
    expect(clockHtml).not.toContain("data-won-hold");
  });

  it("teaches the local wall player the same Won screen", () => {
    const player = readFileSync(path.join(process.cwd(), "clients/local-runner/wall-player/player.js"), "utf8");
    expect(player).toContain("function isLedTimerWonHold");
    expect(player).toContain(`const LED_TIMER_WON_HOLD_MS = ${LED_TIMER_WON_HOLD_MS};`);
    expect(player).toContain(`const LED_TIMER_WON_PHRASE = "${LED_TIMER_WON_PHRASE}";`);
    expect(player).toContain('headline.textContent = "WON"');
  });
});

const VENUE = "11111111-1111-4111-8111-111111111111";

type TimerRow = {
  active: boolean;
  mode: string;
  label: string;
  duration_ms: number;
  started_at: string | null;
  accumulated_paused_ms: number;
  paused_at: string | null;
  updated_at: string | null;
};

function wonRow(): TimerRow {
  return {
    active: true,
    mode: "countdown",
    label: foodChallengeWonLabel("Alex Rivera"),
    duration_ms: LED_TIMER_WON_HOLD_MS,
    started_at: "2026-12-16T18:00:00.000Z",
    accumulated_paused_ms: 0,
    paused_at: null,
    updated_at: "2026-12-16T18:00:00.000Z",
  };
}

function timerDb(initial: TimerRow | null) {
  let row = initial ? { ...initial } : null;
  function from(table: string) {
    const query: {
      action: "select" | "update" | "upsert" | "insert";
      payload: Record<string, unknown> | null;
      filters: Record<string, unknown>;
    } = { action: "select", payload: null, filters: {} };
    const run = async () => {
      if (table !== "led_wall_timers") return { data: null, error: null };
      if (query.action === "select") return { data: row ? { ...row } : null, error: null };
      if (query.action === "update") {
        if (!row) return { data: null, error: null };
        if (query.filters.active === true && row.active !== true) return { data: null, error: null };
        row = { ...row, ...(query.payload as Partial<TimerRow>), updated_at: "2026-12-16T18:01:00.000Z" };
        return { data: null, error: null };
      }
      row = {
        active: false,
        mode: "countdown",
        label: "",
        duration_ms: 0,
        started_at: null,
        accumulated_paused_ms: 0,
        paused_at: null,
        updated_at: "2026-12-16T18:01:00.000Z",
        ...(row ?? {}),
        ...(query.payload as Partial<TimerRow>),
      };
      return { data: null, error: null };
    };
    const chain = {
      select() {
        query.action = "select";
        return chain;
      },
      update(payload: Record<string, unknown>) {
        query.action = "update";
        query.payload = payload;
        return chain;
      },
      upsert(payload: Record<string, unknown>) {
        query.action = "upsert";
        query.payload = payload;
        return chain;
      },
      insert(payload: Record<string, unknown>) {
        query.action = "insert";
        query.payload = payload;
        return chain;
      },
      eq(column: string, value: unknown) {
        query.filters[column] = value;
        return chain;
      },
      maybeSingle() {
        return run();
      },
      then(resolve: (value: { data: unknown; error: null }) => unknown, reject?: (reason: unknown) => unknown) {
        return run().then(resolve, reject);
      },
    };
    return chain;
  }
  return {
    client: { from } as unknown as SupabaseClient<Database>,
    current: () => row,
  };
}

const actor: ServerStationActor = {
  userId: null,
  displayName: "Sam",
  role: "server",
  deviceId: null,
};

describe("Won screen retirement and override", () => {
  it("leaves the Won screen active until 60 seconds, then clears it", async () => {
    const early = timerDb(wonRow());
    const kept = await retireUnusedLedTimerWith(early.client, VENUE, new Date(start + LED_TIMER_WON_HOLD_MS - 1));
    expect(kept).toBe(false);
    expect(early.current()?.active).toBe(true);

    const due = timerDb(wonRow());
    const retired = await retireUnusedLedTimerWith(due.client, VENUE, new Date(start + LED_TIMER_WON_HOLD_MS));
    expect(retired).toBe(true);
    expect(due.current()).toMatchObject({
      active: false,
      started_at: null,
      paused_at: null,
      accumulated_paused_ms: 0,
    });
  });

  it("lets Stop and a new timer replace the Won screen", async () => {
    const stopped = timerDb(wonRow());
    const stop = await writeLedWallTimerControl(stopped.client, { venueId: VENUE, actor, action: "stop" });
    expect(stop.ok).toBe(true);
    expect(stop.timer?.active).toBe(false);
    expect(isLedTimerWonHold(stop.timer!)).toBe(false);
    expect(stopped.current()?.active).toBe(false);

    const replaced = timerDb(wonRow());
    const startTimer = await writeLedWallTimerStart(replaced.client, {
      venueId: VENUE,
      actor,
      mode: "countdown",
      label: "Last call",
      durationMs: 5 * 60_000,
    });
    expect(startTimer.ok).toBe(true);
    expect(startTimer.timer?.active).toBe(true);
    expect(startTimer.timer?.label).toBe("Last call");
    expect(startTimer.timer?.durationMs).toBe(5 * 60_000);
    expect(isLedTimerWonHold(startTimer.timer!)).toBe(false);
    expect(ledTimerShouldReturnToHouse(startTimer.timer!, Date.now() + 60_000)).toBe(false);
  });
});
