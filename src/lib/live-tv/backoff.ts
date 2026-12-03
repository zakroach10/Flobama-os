/** Wait at least Retry-After, otherwise exponential backoff with jitter. Never returns 0. */
export function retryDelayMs(
  attempt: number,
  retryAfter: string | null,
  random = Math.random(),
  now = Date.now(),
): number {
  const exp = Math.min(60_000, 1000 * 2 ** Math.max(0, Math.min(attempt, 6)));
  const jitter = Math.floor(Math.max(0, Math.min(random, 0.999)) * exp * 0.25);
  const computed = exp + jitter;
  const honored = parseRetryAfterMs(retryAfter, now);
  if (honored == null) return computed;
  return Math.max(honored, computed);
}

export function parseRetryAfterMs(header: string | null, now = Date.now()): number | null {
  if (!header) return null;
  const trimmed = header.trim();
  if (!trimmed) return null;
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(120_000, Math.round(seconds * 1000));
  const date = Date.parse(trimmed);
  if (Number.isFinite(date)) return Math.min(120_000, Math.max(0, date - now));
  return null;
}

export function isSlowDownStatus(status: number | null): boolean {
  return status === 429 || (status != null && status >= 500);
}

/**
 * One in-flight playlist fetch. A 429 stays on the same host and waits.
 * Other failures may move to the next host, still after a delay.
 */
export function nextUpstreamPlan(input: {
  status: number | null;
  attempt: number;
  hostsLeft: number;
  retryAfter: string | null;
  random?: number;
  now?: number;
}): { action: "retry-same" | "next-host" | "stop"; delayMs: number } {
  if (input.status === 403 || input.attempt >= 4) return { action: "stop", delayMs: 0 };
  const delayMs = retryDelayMs(input.attempt, input.retryAfter, input.random, input.now);
  if (isSlowDownStatus(input.status)) return { action: "retry-same", delayMs };
  if (input.hostsLeft > 1) return { action: "next-host", delayMs };
  return { action: "stop", delayMs: 0 };
}

/** Failed loopback probes back off so a missing relay is not polled every second. */
export function relayProbeDelayMs(failures: number, random = Math.random()): number {
  const exp = Math.min(5 * 60_000, 5_000 * 2 ** Math.max(0, Math.min(failures, 6) - 1));
  const jitter = Math.floor(Math.max(0, Math.min(random, 0.999)) * exp * 0.25);
  return Math.max(5_000, exp + jitter);
}

export function rateLimitStatus(seconds: number): string {
  const wait = Math.max(1, Math.ceil(seconds));
  return `Flix is rate limiting this channel, retrying in ${wait}s`;
}
