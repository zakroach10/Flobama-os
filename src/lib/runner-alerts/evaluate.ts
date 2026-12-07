/**
 * The Local Runner loop sleeps `heartbeatMs` (default 2000) after each check-in.
 * That loop also scans recordings and syncs the catalog, so one cycle can run
 * much longer than 2 seconds. Alerting on a few missed 2-second beats would
 * page Discord during a slow scan.
 *
 * 4 minutes is about 120 nominal heartbeats: past a stalled loop, inside the
 * requested 3–5 minute window, and just after the 3-minute staff UI stale mark
 * (`DISPLAY_DEVICE_STALE_MS`) so a brief blip can show in the UI without a webhook.
 */
export const RUNNER_HEARTBEAT_INTERVAL_MS = 2_000;
export const RUNNER_OFFLINE_AFTER_MS = 4 * 60 * 1000;

export type AlertPhase = "unknown" | "online" | "offline";

export type AlertMemory = {
  alertState: AlertPhase;
  offlineSince: string | null;
};

export type RunnerCandidate = {
  id: string;
  kind: string;
  revokedAt: string | null;
  label: string;
  hostname: string | null;
  appVersion: string | null;
  lastSeenAt: string | null;
  reportedAt: string | null;
};

export type TransitionDecision =
  | { kind: "ignore" }
  | { kind: "observe"; next: AlertMemory }
  | {
      kind: "transition";
      event: "runner.offline" | "runner.online";
      next: AlertMemory;
      lastSeenAt: string;
      offlineForSeconds: number;
      /** Previous offline_since, used to dedupe the matching recovery alert. */
      outageSince: string;
    };

export function toIsoTimestamp(value: string | null | undefined): string | null {
  if (!value) return null;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString();
}

/** Heartbeat time is the later of last_seen_at and display_device_status.reported_at. */
export function freshestSeenAt(device: Pick<RunnerCandidate, "lastSeenAt" | "reportedAt">): string | null {
  const stamps = [toIsoTimestamp(device.lastSeenAt), toIsoTimestamp(device.reportedAt)].filter(
    (value): value is string => Boolean(value),
  );
  if (!stamps.length) return null;
  stamps.sort((left, right) => Date.parse(right) - Date.parse(left));
  return stamps[0] ?? null;
}

export function isRunnerOnline(
  seenAt: string | null,
  now: Date,
  offlineAfterMs = RUNNER_OFFLINE_AFTER_MS,
): boolean {
  if (!seenAt) return false;
  const seen = Date.parse(seenAt);
  if (Number.isNaN(seen)) return false;
  return now.getTime() - seen <= offlineAfterMs;
}

function secondsBetween(earlierIso: string, later: Date): number {
  const earlier = Date.parse(earlierIso);
  if (Number.isNaN(earlier)) return 0;
  return Math.max(0, Math.round((later.getTime() - earlier) / 1000));
}

/**
 * One decision per check. Revoked devices and anything that is not an LED
 * Local Runner are ignored. A runner that has never checked in is ignored.
 * The first time we see a fresh heartbeat we remember "online" and stay quiet.
 * Going quiet fires runner.offline once. Coming back fires runner.online once.
 */
export function evaluateRunner(input: {
  device: RunnerCandidate;
  memory: AlertMemory | null;
  now: Date;
  offlineAfterMs?: number;
}): TransitionDecision {
  const { device } = input;
  if (device.revokedAt) return { kind: "ignore" };
  if (device.kind !== "led_runner") return { kind: "ignore" };

  const seenAt = freshestSeenAt(device);
  if (!seenAt) return { kind: "ignore" };

  const memory = input.memory;
  const online = isRunnerOnline(seenAt, input.now, input.offlineAfterMs);
  const phase = memory?.alertState ?? "unknown";

  if (online) {
    if (phase === "offline") {
      const outageSince = memory?.offlineSince ?? seenAt;
      return {
        kind: "transition",
        event: "runner.online",
        lastSeenAt: seenAt,
        offlineForSeconds: secondsBetween(outageSince, input.now),
        outageSince,
        next: { alertState: "online", offlineSince: null },
      };
    }
    return { kind: "observe", next: { alertState: "online", offlineSince: null } };
  }

  if (phase === "offline") {
    return {
      kind: "observe",
      next: { alertState: "offline", offlineSince: memory?.offlineSince ?? seenAt },
    };
  }

  return {
    kind: "transition",
    event: "runner.offline",
    lastSeenAt: seenAt,
    offlineForSeconds: secondsBetween(seenAt, input.now),
    outageSince: seenAt,
    next: { alertState: "offline", offlineSince: seenAt },
  };
}

export function memoriesEqual(current: AlertMemory | null, next: AlertMemory): boolean {
  if (!current) return false;
  return current.alertState === next.alertState && current.offlineSince === next.offlineSince;
}
