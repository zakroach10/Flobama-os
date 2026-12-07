import { DateTime } from "luxon";
import { DEFAULT_VENUE_TIMEZONE } from "@/lib/constants";

export type RunnerAlertEvent = "runner.offline" | "runner.online";

export type RunnerAlertPayload = {
  event: RunnerAlertEvent;
  venue: string;
  device_label: string;
  hostname: string | null;
  app_version: string | null;
  last_seen_at: string;
  offline_for_seconds: number;
  timestamp: string;
  content: string;
};

export type RunnerTestPayload = {
  event: "runner.test";
  venue: string;
  device_label: null;
  hostname: null;
  app_version: null;
  last_seen_at: null;
  offline_for_seconds: 0;
  timestamp: string;
  content: string;
};

export type RunnerWebhookPayload = RunnerAlertPayload | RunnerTestPayload;

const CHICAGO = "America/Chicago";

export function shortHostname(hostname: string | null | undefined): string | null {
  const trimmed = hostname?.trim().replace(/\.+$/, "") ?? "";
  if (!trimmed) return null;
  return trimmed.replace(/\.local$/i, "");
}

function oneLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** Clock time in America/Chicago, labeled CT. Returns null when the timestamp cannot be read. */
export function formatChicagoClock(iso: string, zone = DEFAULT_VENUE_TIMEZONE): string | null {
  const dt = DateTime.fromISO(iso, { setZone: true }).setZone(zone);
  if (!dt.isValid) return null;
  const suffix = zone === CHICAGO ? "CT" : dt.toFormat("ZZZZ");
  return `${dt.toFormat("h:mm")} ${dt.toFormat("a")} ${suffix}`;
}

export function formatOfflineDuration(seconds: number): string {
  const totalSeconds = Math.max(0, Math.round(seconds));
  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalMinutes < 1) return "under 1m";
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  return `${totalMinutes}m`;
}

export function formatRunnerOfflineMessage(input: {
  label: string;
  hostname: string | null;
  lastSeenAt: string;
}): string {
  const name = oneLine(input.label) || "FloBama Local Runner";
  const host = shortHostname(input.hostname);
  const who = host ? `${name} (${host})` : name;
  const when = formatChicagoClock(input.lastSeenAt);
  const seen = when ? ` Last seen ${when}.` : "";
  return `:red_circle: ${who} went offline.${seen}`;
}

export function formatRunnerOnlineMessage(input: { label: string; offlineForSeconds: number }): string {
  const name = oneLine(input.label) || "FloBama Local Runner";
  return `:green_circle: ${name} is back online after ${formatOfflineDuration(input.offlineForSeconds)}.`;
}

export function buildRunnerAlertPayload(input: {
  event: RunnerAlertEvent;
  venueName: string;
  label: string;
  hostname: string | null;
  appVersion: string | null;
  lastSeenAt: string;
  offlineForSeconds: number;
  now: Date;
}): RunnerAlertPayload {
  const content =
    input.event === "runner.offline"
      ? formatRunnerOfflineMessage({
          label: input.label,
          hostname: input.hostname,
          lastSeenAt: input.lastSeenAt,
        })
      : formatRunnerOnlineMessage({ label: input.label, offlineForSeconds: input.offlineForSeconds });

  return {
    event: input.event,
    venue: oneLine(input.venueName) || "FloBama",
    device_label: oneLine(input.label) || "FloBama Local Runner",
    hostname: input.hostname?.trim() || null,
    app_version: input.appVersion?.trim() || null,
    last_seen_at: input.lastSeenAt,
    offline_for_seconds: Math.max(0, Math.round(input.offlineForSeconds)),
    timestamp: input.now.toISOString(),
    content,
  };
}

export function buildRunnerTestPayload(venueName: string, now: Date): RunnerTestPayload {
  return {
    event: "runner.test",
    venue: oneLine(venueName) || "FloBama",
    device_label: null,
    hostname: null,
    app_version: null,
    last_seen_at: null,
    offline_for_seconds: 0,
    timestamp: now.toISOString(),
    content: ":white_check_mark: FloBama Local Runner alerts are connected. This is a test.",
  };
}

export function parseStoredPayload(value: unknown): RunnerWebhookPayload | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.content !== "string" || record.content.trim() === "") return null;
  if (typeof record.venue !== "string") return null;
  if (typeof record.timestamp !== "string") return null;
  if (record.event === "runner.test") return record as RunnerTestPayload;
  if (record.event !== "runner.offline" && record.event !== "runner.online") return null;
  if (typeof record.device_label !== "string") return null;
  if (typeof record.last_seen_at !== "string") return null;
  if (typeof record.offline_for_seconds !== "number" || !Number.isFinite(record.offline_for_seconds)) return null;
  return record as RunnerAlertPayload;
}
