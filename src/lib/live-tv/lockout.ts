import { parseRetryAfterMs } from "@/lib/live-tv/backoff";

/** First guess when the 403 body cannot be read, then 30 minutes, then 2 hours. */
export const LOCKOUT_WAIT_MS = [11 * 60_000, 30 * 60_000, 2 * 60 * 60_000] as const;

export const FLIX_REFRESH_MS = 24 * 60 * 60_000;

const LOCK_ERROR = /^Flix suspended this account until (\d{4}-\d{2}-\d{2}T[0-9:.]+Z)$/;

export type FlixLockBody = {
  blockedUntilMs: number | null;
  reason: string | null;
  error: string | null;
  retryAfterSec: number | null;
};

export function conservativeLockMs(strikes: number): number {
  if (strikes <= 1) return LOCKOUT_WAIT_MS[0];
  if (strikes === 2) return LOCKOUT_WAIT_MS[1];
  return LOCKOUT_WAIT_MS[2];
}

export function parseFlixLockBody(text: string | null | undefined): FlixLockBody | null {
  if (!text) return null;
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const json = JSON.parse(text.slice(start, end + 1)) as {
      blocked_until?: unknown;
      reason?: unknown;
      error?: unknown;
      retry_after?: unknown;
    };
    const rawUntil = Number(json.blocked_until);
    const blockedUntilMs = Number.isFinite(rawUntil) && rawUntil > 0 ? (rawUntil < 1e12 ? rawUntil * 1000 : rawUntil) : null;
    const retry = Number(json.retry_after);
    return {
      blockedUntilMs,
      reason: typeof json.reason === "string" ? json.reason.slice(0, 80) : null,
      error: typeof json.error === "string" ? json.error.slice(0, 80) : null,
      retryAfterSec: Number.isFinite(retry) && retry >= 0 ? retry : null,
    };
  } catch {
    return null;
  }
}

/** A 403 from Flix is a lockout. A readable suspension reason confirms it; an unreadable body still counts. */
export function isFlixSuspension(status: number, body: FlixLockBody | null): boolean {
  if (status !== 403) return false;
  if (!body) return true;
  if (body.reason === "distinct_ip" || body.error === "supporter_token_suspended") return true;
  if (body.blockedUntilMs) return true;
  return true;
}

/**
 * A readable blocked_until wins. Otherwise wait 11 minutes, then 30, then 2 hours.
 * previousStrikes is how many lockouts are already recorded.
 */
export function decideFlixLockout(input: {
  now: number;
  bodyText: string | null;
  retryAfterHeader: string | null;
  previousStrikes: number;
  headerReadable: boolean;
}): { untilMs: number; strikes: number } {
  const strikes = Math.min(20, Math.max(0, input.previousStrikes) + 1);
  const body = parseFlixLockBody(input.bodyText);
  if (body?.blockedUntilMs && body.blockedUntilMs > input.now) {
    return { untilMs: body.blockedUntilMs, strikes };
  }
  let known = 0;
  if (body?.retryAfterSec != null) known = body.retryAfterSec * 1000;
  if (input.headerReadable) {
    const header = parseRetryAfterMs(input.retryAfterHeader, input.now);
    if (header) known = Math.max(known, header);
  }
  const floor = conservativeLockMs(strikes);
  const wait = known > 0 ? Math.min(LOCKOUT_WAIT_MS[2], Math.max(floor, known)) : floor;
  return { untilMs: input.now + wait, strikes };
}

export function lockoutStatus(untilMs: number, timeZone = "UTC"): string {
  const clock = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).format(new Date(untilMs));
  return `Flix suspended this account, retrying at ${clock}`;
}

export function flixLockError(untilMs: number): string {
  return `Flix suspended this account until ${new Date(untilMs).toISOString()}`;
}

export function lockUntilFromError(message: string | null | undefined): number | null {
  if (!message) return null;
  const match = LOCK_ERROR.exec(message.trim());
  if (!match?.[1]) return null;
  const until = Date.parse(match[1]);
  return Number.isFinite(until) ? until : null;
}

/** A provider download is due only when that catalog is empty or at least a day old. */
export function playlistRefreshDue(input: {
  lastRefreshedAt: string | null;
  channelCount: number;
  now: number;
}): boolean {
  if (!input.lastRefreshedAt || input.channelCount <= 0) return true;
  const refreshed = Date.parse(input.lastRefreshedAt);
  if (!Number.isFinite(refreshed)) return true;
  return input.now - refreshed >= FLIX_REFRESH_MS;
}

/** Fields safe to send from the wall. Anything that looks like an address is dropped. */
export function publicLockDetail(text: string | null | undefined): string | null {
  if (!text || /https?:\/\//i.test(text)) return null;
  const body = parseFlixLockBody(text);
  if (!body) return null;
  return JSON.stringify({
    ok: false,
    error: body.error,
    reason: body.reason,
    blocked_until: body.blockedUntilMs ? Math.floor(body.blockedUntilMs / 1000) : null,
    retry_after: body.retryAfterSec,
  });
}
