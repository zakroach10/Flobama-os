/**
 * LED wall timer clock.
 * Stored state is a start timestamp, accumulated paused time, and countdown length.
 * Players derive the displayed second locally. Nothing writes this row every tick.
 *
 * The same math is duplicated in clients/local-runner/wall-player/player.js.
 * Keep the two copies in step.
 */

export const LED_TIMER_POLL_PATH = "/api/public/v1/screens/led/timer";
export const LED_TIMER_PRESET_MINUTES = [1, 5, 10, 15] as const;
/** Finished or paused timers return the wall to house ads after this long. */
export const LED_TIMER_UNUSED_RETURN_MS = 2 * 60 * 1000;
/** 12 hours. Matches the database check on duration_ms. */
export const LED_TIMER_MAX_MS = 12 * 60 * 60 * 1000;
/**
 * Food Challenge Won screen. One minute of wall clock, then the same retire
 * path that clears an idle timer. The phrase is the marker in `label` so this
 * needs no new column. Duration must be this value as well, so a normal
 * countdown that happens to mention a win is left alone.
 * The same pair is duplicated in clients/local-runner/wall-player/player.js.
 */
export const LED_TIMER_WON_HOLD_MS = 60_000;
export const LED_TIMER_WON_PHRASE = "won the FloBama Food Challenge";

export type LedTimerMode = "countdown" | "stopwatch";

export type LedTimerSnapshot = {
  active: boolean;
  mode: LedTimerMode;
  label: string;
  durationMs: number;
  startedAt: string | null;
  accumulatedPausedMs: number;
  pausedAt: string | null;
  updatedAt: string | null;
};

export type LedTimerRow = {
  active: boolean;
  mode: string;
  label: string | null;
  duration_ms: number;
  started_at: string | null;
  accumulated_paused_ms: number;
  paused_at: string | null;
  updated_at: string | null;
};

export function idleLedTimer(): LedTimerSnapshot {
  return {
    active: false,
    mode: "countdown",
    label: "",
    durationMs: 0,
    startedAt: null,
    accumulatedPausedMs: 0,
    pausedAt: null,
    updatedAt: null,
  };
}

export function isMissingLedTimerRelation(message: string | null | undefined) {
  return /led_wall_timer/i.test(message ?? "") && /does not exist|schema cache|could not find/i.test(message ?? "");
}

export function cleanLedTimerLabel(value: string) {
  return value.replace(/\s+/g, " ").trim().slice(0, 80);
}

export function ledTimerDurationMs(minutes: number, seconds: number) {
  const safeMinutes = Number.isFinite(minutes) ? Math.max(0, Math.floor(minutes)) : 0;
  const safeSeconds = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return safeMinutes * 60_000 + safeSeconds * 1_000;
}

function finiteNumber(value: unknown) {
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(number) ? number : 0;
}

function isoOrNull(value: unknown) {
  if (typeof value !== "string" || !value) return null;
  return Number.isFinite(Date.parse(value)) ? value : null;
}

export function ledTimerFromRow(row: LedTimerRow | null | undefined): LedTimerSnapshot {
  if (!row) return idleLedTimer();
  const mode: LedTimerMode = row.mode === "stopwatch" ? "stopwatch" : "countdown";
  const durationMs = Math.max(0, Math.min(LED_TIMER_MAX_MS, Math.floor(finiteNumber(row.duration_ms))));
  return {
    active: row.active === true,
    mode,
    label: cleanLedTimerLabel(row.label ?? ""),
    durationMs,
    startedAt: isoOrNull(row.started_at),
    accumulatedPausedMs: Math.max(0, Math.floor(finiteNumber(row.accumulated_paused_ms))),
    pausedAt: isoOrNull(row.paused_at),
    updatedAt: isoOrNull(row.updated_at),
  };
}

export function parseLedTimerSnapshot(value: unknown): LedTimerSnapshot {
  if (!value || typeof value !== "object") return idleLedTimer();
  const row = value as Record<string, unknown>;
  return ledTimerFromRow({
    active: row.active === true,
    mode: typeof row.mode === "string" ? row.mode : "countdown",
    label: typeof row.label === "string" ? row.label : "",
    duration_ms: finiteNumber(row.durationMs),
    started_at: typeof row.startedAt === "string" ? row.startedAt : null,
    accumulated_paused_ms: finiteNumber(row.accumulatedPausedMs),
    paused_at: typeof row.pausedAt === "string" ? row.pausedAt : null,
    updated_at: typeof row.updatedAt === "string" ? row.updatedAt : null,
  });
}

/** Elapsed running time, frozen while paused. Never negative. */
export function ledTimerElapsedMs(timer: LedTimerSnapshot, nowMs: number) {
  if (!timer.startedAt) return 0;
  const start = Date.parse(timer.startedAt);
  if (!Number.isFinite(start)) return 0;
  const end = timer.pausedAt ? Date.parse(timer.pausedAt) : nowMs;
  if (!Number.isFinite(end)) return 0;
  return Math.max(0, end - start - Math.max(0, timer.accumulatedPausedMs));
}

/** Milliseconds shown on the clock. Countdown clamps at 0. */
export function ledTimerDisplayMs(timer: LedTimerSnapshot, nowMs: number) {
  const elapsed = ledTimerElapsedMs(timer, nowMs);
  if (timer.mode === "stopwatch") return elapsed;
  return Math.max(0, timer.durationMs - elapsed);
}

export function ledTimerFinished(timer: LedTimerSnapshot, nowMs: number) {
  return timer.active && timer.mode === "countdown" && ledTimerElapsedMs(timer, nowMs) >= timer.durationMs;
}

/**
 * How long a timer has been sitting unused.
 * A running countdown or stopwatch is in use. A pause, or a countdown left at 0:00, is not.
 */
export function ledTimerUnusedMs(timer: LedTimerSnapshot, nowMs: number) {
  if (!timer.active) return null;
  if (timer.pausedAt) {
    const pausedMs = Date.parse(timer.pausedAt);
    if (!Number.isFinite(pausedMs)) return null;
    return Math.max(0, nowMs - pausedMs);
  }
  if (timer.mode === "countdown" && ledTimerFinished(timer, nowMs)) {
    return Math.max(0, ledTimerElapsedMs(timer, nowMs) - timer.durationMs);
  }
  return null;
}

/**
 * A Food Challenge win replaces the countdown with this hold.
 * Active, countdown, exactly one minute, and the won phrase in the label.
 */
export function isLedTimerWonHold(timer: Pick<LedTimerSnapshot, "active" | "mode" | "label" | "durationMs">) {
  return (
    timer.active === true &&
    timer.mode === "countdown" &&
    timer.durationMs === LED_TIMER_WON_HOLD_MS &&
    timer.label.includes(LED_TIMER_WON_PHRASE)
  );
}

/** Wall-clock age of a Won hold. Pause does not extend the minute. */
export function ledTimerWonHoldElapsedMs(timer: LedTimerSnapshot, nowMs: number) {
  if (!isLedTimerWonHold(timer) || !timer.startedAt) return null;
  const start = Date.parse(timer.startedAt);
  if (!Number.isFinite(start)) return null;
  return Math.max(0, nowMs - start);
}

export function ledTimerShouldReturnToHouse(
  timer: LedTimerSnapshot,
  nowMs: number,
  idleMs = LED_TIMER_UNUSED_RETURN_MS,
) {
  const wonElapsed = ledTimerWonHoldElapsedMs(timer, nowMs);
  if (wonElapsed != null) return wonElapsed >= LED_TIMER_WON_HOLD_MS;
  const unused = ledTimerUnusedMs(timer, nowMs);
  return unused != null && unused >= idleMs;
}

/** Station status line for the live timer, including the one-minute Won hold. */
export function ledTimerStationStatus(timer: LedTimerSnapshot, nowMs: number) {
  if (!timer.active) return "Off the wall";
  if (isLedTimerWonHold(timer)) return "Won — on the wall for one minute";
  if (ledTimerFinished(timer, nowMs)) return "Time's up — still covering the wall";
  if (timer.pausedAt) return timer.mode === "countdown" ? "Countdown paused" : "Stopwatch paused";
  return timer.mode === "countdown" ? "Countdown on the wall" : "Stopwatch on the wall";
}

/**
 * Whole seconds for the face.
 * Countdown ceils so 5:00 holds for the first second and 0:00 appears only at zero.
 * Stopwatch floors so it holds 0:00 for the first second.
 */
export function ledTimerClockSeconds(timer: LedTimerSnapshot, nowMs: number) {
  const ms = ledTimerDisplayMs(timer, nowMs);
  if (timer.mode === "countdown") {
    if (ms <= 0) return 0;
    return Math.ceil(ms / 1000);
  }
  return Math.floor(ms / 1000);
}

export function formatLedTimerSeconds(totalSeconds: number) {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  if (hours > 0) return `${hours}:${pad(minutes)}:${pad(seconds)}`;
  return `${minutes}:${pad(seconds)}`;
}

export function formatLedTimerClock(timer: LedTimerSnapshot, nowMs: number) {
  return formatLedTimerSeconds(ledTimerClockSeconds(timer, nowMs));
}

export function ledTimerIsNewer(next: LedTimerSnapshot, current: LedTimerSnapshot) {
  if (!next.updatedAt) return !current.updatedAt;
  if (!current.updatedAt) return true;
  const nextMs = Date.parse(next.updatedAt);
  const currentMs = Date.parse(current.updatedAt);
  if (!Number.isFinite(nextMs)) return false;
  if (!Number.isFinite(currentMs)) return true;
  return nextMs >= currentMs;
}

/** Adjust client Date.now() onto the server clock sampled at poll time. */
export function ledTimerSkewMs(serverNow: string | null | undefined, clientNow = Date.now()) {
  if (!serverNow) return 0;
  const server = Date.parse(serverNow);
  if (!Number.isFinite(server)) return 0;
  return clientNow - server;
}
