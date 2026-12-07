import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { authorizeVenueSettings } from "@/lib/auth/permissions";
import type { AlertMemory, RunnerCandidate } from "@/lib/runner-alerts/evaluate";
import {
  RUNNER_HEARTBEAT_INTERVAL_MS,
  RUNNER_OFFLINE_AFTER_MS,
  evaluateRunner,
  freshestSeenAt,
  isRunnerOnline,
} from "@/lib/runner-alerts/evaluate";
import { buildRunnerAlertPayload, formatChicagoClock, formatOfflineDuration } from "@/lib/runner-alerts/message";
import { isMissingRunnerAlertRelation } from "@/lib/runner-alerts/settings";
import {
  deliverRunnerAlertTest,
  isDiscordWebhookUrl,
  parseWebhookUrls,
  redactWebhookUrl,
  retryDelayMs,
  shouldAbandonAttempt,
  validateRunnerAlertSettings,
  webhookRequestBody,
} from "@/lib/runner-alerts/webhook";
import { runRunnerAlertCycle, type DeliveryRecord, type RunnerAlertStore, type WatchDevice } from "@/lib/runner-alerts/cycle";

const LAST_SEEN = "2026-12-07T08:57:00.000Z";
const DISCORD_URL = "https://discord.com/api/webhooks/123456789012345678/super-secret-token";
const GENERIC_URL = "https://hooks.example.com/services/T00/B00/SECRET";
const VENUE_ID = "11111111-1111-4111-8111-111111111111";

function device(overrides: Partial<RunnerCandidate> = {}): RunnerCandidate {
  return {
    id: "device-1",
    kind: "led_runner",
    revokedAt: null,
    label: "FloBama Local Runner",
    hostname: "Barts-Mac-mini.local",
    appVersion: "1.3.1",
    lastSeenAt: LAST_SEEN,
    reportedAt: LAST_SEEN,
    ...overrides,
  };
}

type StoredDelivery = DeliveryRecord & {
  status: "pending" | "sending" | "delivered" | "abandoned";
  nextAttemptAt: string;
  lastError: string | null;
  lastAttemptAt: string | null;
  createdAt: string;
};

class MemoryStore implements RunnerAlertStore {
  devices: WatchDevice[] = [];
  memories = new Map<string, AlertMemory>();
  deliveries: StoredDelivery[] = [];
  private seq = 1;

  async listWatchDevices() {
    return this.devices;
  }

  async listMemories(deviceIds: string[]) {
    const map = new Map<string, AlertMemory>();
    for (const id of deviceIds) {
      const memory = this.memories.get(id);
      if (memory) map.set(id, memory);
    }
    return map;
  }

  async saveMemory(input: { deviceId: string; venueId: string; memory: AlertMemory }) {
    this.memories.set(input.deviceId, input.memory);
  }

  async recordTransition(input: Parameters<RunnerAlertStore["recordTransition"]>[0]) {
    for (const draft of input.deliveries) {
      const exists = this.deliveries.some(
        (row) => row.dedupeKey === draft.dedupeKey && row.webhookUrl === draft.webhookUrl,
      );
      if (exists) continue;
      this.deliveries.push({
        ...draft,
        id: String(this.seq++),
        attemptCount: 0,
        status: "pending",
        nextAttemptAt: input.now,
        lastError: null,
        lastAttemptAt: null,
        createdAt: input.now,
      });
    }
    this.memories.set(input.deviceId, input.memory);
  }

  async reclaimStaleSends(staleBefore: Date) {
    for (const row of this.deliveries) {
      if (row.status === "sending" && row.lastAttemptAt && Date.parse(row.lastAttemptAt) < staleBefore.getTime()) {
        row.status = "pending";
      }
    }
  }

  async claimDueDeliveries(now: Date, limit: number) {
    const due = this.deliveries
      .filter((row) => row.status === "pending" && Date.parse(row.nextAttemptAt) <= now.getTime())
      .sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt))
      .slice(0, limit);
    return due.map((row) => {
      row.status = "sending";
      row.attemptCount += 1;
      row.lastAttemptAt = now.toISOString();
      return {
        id: row.id,
        venueId: row.venueId,
        deviceId: row.deviceId,
        event: row.event,
        dedupeKey: row.dedupeKey,
        webhookUrl: row.webhookUrl,
        payload: row.payload,
        attemptCount: row.attemptCount,
      };
    });
  }

  async markDelivered(id: string) {
    const row = this.deliveries.find((item) => item.id === id && item.status === "sending");
    if (row) row.status = "delivered";
  }

  async markRetry(id: string, input: { nextAttemptAt: string; lastError: string }) {
    const row = this.deliveries.find((item) => item.id === id && item.status === "sending");
    if (!row) return;
    row.status = "pending";
    row.nextAttemptAt = input.nextAttemptAt;
    row.lastError = input.lastError;
  }

  async markAbandoned(id: string, lastError: string) {
    const row = this.deliveries.find((item) => item.id === id && item.status === "sending");
    if (!row) return;
    row.status = "abandoned";
    row.lastError = lastError;
  }
}

function watch(runner: RunnerCandidate, urls = [DISCORD_URL]): WatchDevice {
  return {
    device: runner,
    venueId: VENUE_ID,
    venueName: "FloBama",
    webhookUrls: urls,
  };
}

function jsonFetch(status = 204, body = "nope"): { fetchImpl: typeof fetch; calls: Array<{ url: string; body: Record<string, unknown> }> } {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
    return new Response(status === 204 ? null : body, {
      status,
      headers: { "content-type": "application/json" },
    });
  };
  return { fetchImpl, calls };
}

describe("offline threshold", () => {
  it("waits through a few missed 2-second heartbeats, inside 3 to 5 minutes", () => {
    expect(RUNNER_HEARTBEAT_INTERVAL_MS).toBe(2_000);
    expect(RUNNER_OFFLINE_AFTER_MS).toBeGreaterThanOrEqual(3 * 60 * 1000);
    expect(RUNNER_OFFLINE_AFTER_MS).toBeLessThanOrEqual(5 * 60 * 1000);
    expect(RUNNER_OFFLINE_AFTER_MS).toBe(4 * 60 * 1000);
  });

  it("stays online at exactly 4 minutes and offline one millisecond later", () => {
    const seen = Date.parse(LAST_SEEN);
    expect(isRunnerOnline(LAST_SEEN, new Date(seen + RUNNER_OFFLINE_AFTER_MS))).toBe(true);
    expect(isRunnerOnline(LAST_SEEN, new Date(seen + RUNNER_OFFLINE_AFTER_MS + 1))).toBe(false);
  });

  it("uses the newer of last_seen_at and reported_at", () => {
    const seen = freshestSeenAt({
      lastSeenAt: "2026-12-07T08:50:00.000Z",
      reportedAt: LAST_SEEN,
    });
    expect(seen).toBe(LAST_SEEN);
  });
});

describe("transition detection", () => {
  const offlineNow = new Date(Date.parse(LAST_SEEN) + RUNNER_OFFLINE_AFTER_MS + 1);
  const onlineMemory: AlertMemory = { alertState: "online", offlineSince: null };

  it("does not alert the first time a fresh runner is seen", () => {
    const decision = evaluateRunner({
      device: device(),
      memory: null,
      now: new Date(Date.parse(LAST_SEEN) + 30_000),
    });
    expect(decision.kind).toBe("observe");
    if (decision.kind === "observe") expect(decision.next.alertState).toBe("online");
  });

  it("alerts once when a runner that was online goes quiet", () => {
    const first = evaluateRunner({ device: device(), memory: onlineMemory, now: offlineNow });
    expect(first.kind).toBe("transition");
    if (first.kind !== "transition") return;
    expect(first.event).toBe("runner.offline");
    expect(first.next).toEqual({ alertState: "offline", offlineSince: LAST_SEEN });

    const second = evaluateRunner({ device: device(), memory: first.next, now: new Date(offlineNow.getTime() + 60_000) });
    expect(second.kind).toBe("observe");
  });

  it("sends one recovery with the time since the last heartbeat", () => {
    const backAt = new Date("2026-12-07T10:09:00.000Z");
    const decision = evaluateRunner({
      device: device({ lastSeenAt: backAt.toISOString(), reportedAt: backAt.toISOString() }),
      memory: { alertState: "offline", offlineSince: LAST_SEEN },
      now: backAt,
    });
    expect(decision.kind).toBe("transition");
    if (decision.kind !== "transition") return;
    expect(decision.event).toBe("runner.online");
    expect(decision.offlineForSeconds).toBe(72 * 60);
    expect(formatOfflineDuration(decision.offlineForSeconds)).toBe("1h 12m");

    const again = evaluateRunner({
      device: device({ lastSeenAt: backAt.toISOString(), reportedAt: backAt.toISOString() }),
      memory: decision.next,
      now: new Date(backAt.getTime() + 5_000),
    });
    expect(again.kind).toBe("observe");
  });

  it("ignores revoked devices, other kinds, and runners that never checked in", () => {
    expect(
      evaluateRunner({
        device: device({ revokedAt: "2026-12-07T07:00:00.000Z" }),
        memory: onlineMemory,
        now: offlineNow,
      }).kind,
    ).toBe("ignore");
    expect(
      evaluateRunner({
        device: device({ kind: "vertical_kiosk" }),
        memory: onlineMemory,
        now: offlineNow,
      }).kind,
    ).toBe("ignore");
    expect(
      evaluateRunner({
        device: device({ kind: "production_runner", lastSeenAt: null, reportedAt: null }),
        memory: null,
        now: offlineNow,
      }).kind,
    ).toBe("ignore");
    expect(
      evaluateRunner({
        device: device({ lastSeenAt: null, reportedAt: null }),
        memory: null,
        now: offlineNow,
      }).kind,
    ).toBe("ignore");
  });
});

describe("alert payload", () => {
  it("reads as a Discord message and carries the generic event fields in Central Time", () => {
    const now = new Date(Date.parse(LAST_SEEN) + RUNNER_OFFLINE_AFTER_MS + 1);
    const payload = buildRunnerAlertPayload({
      event: "runner.offline",
      venueName: "FloBama",
      label: "FloBama Local Runner",
      hostname: "Barts-Mac-mini.local",
      appVersion: "1.3.1",
      lastSeenAt: LAST_SEEN,
      offlineForSeconds: 240,
      now,
    });
    expect(formatChicagoClock(LAST_SEEN)).toBe("2:57 AM CT");
    expect(payload).toEqual({
      event: "runner.offline",
      venue: "FloBama",
      device_label: "FloBama Local Runner",
      hostname: "Barts-Mac-mini.local",
      app_version: "1.3.1",
      last_seen_at: LAST_SEEN,
      offline_for_seconds: 240,
      timestamp: now.toISOString(),
      content: ":red_circle: FloBama Local Runner (Barts-Mac-mini) went offline. Last seen 2:57 AM CT.",
    });

    const discordBody = webhookRequestBody(DISCORD_URL, payload);
    const genericBody = webhookRequestBody(GENERIC_URL, payload);
    expect(discordBody).toMatchObject(payload);
    expect(discordBody.allowed_mentions).toEqual({ parse: [] });
    expect(genericBody).toEqual(payload);
    expect(genericBody).not.toHaveProperty("allowed_mentions");
    expect(isDiscordWebhookUrl(DISCORD_URL)).toBe(true);
    expect(isDiscordWebhookUrl("https://discord.com.evil.example/api/webhooks/123/token")).toBe(false);
    expect(isDiscordWebhookUrl("http://discord.com/api/webhooks/123/token")).toBe(false);
  });

  it("says how long the runner was down when it recovers", () => {
    const payload = buildRunnerAlertPayload({
      event: "runner.online",
      venueName: "FloBama",
      label: "FloBama Local Runner",
      hostname: "Barts-Mac-mini.local",
      appVersion: "1.3.1",
      lastSeenAt: "2026-12-07T10:09:00.000Z",
      offlineForSeconds: 72 * 60,
      now: new Date("2026-12-07T10:09:00.000Z"),
    });
    expect(payload.event).toBe("runner.online");
    expect(payload.content).toBe(":green_circle: FloBama Local Runner is back online after 1h 12m.");
    expect(payload.offline_for_seconds).toBe(72 * 60);
  });
});

describe("runner alert cycle", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("sends one offline alert, does not repeat it, then sends one recovery", async () => {
    const store = new MemoryStore();
    const runner = device();
    store.devices = [watch(runner, [DISCORD_URL, GENERIC_URL])];
    const { fetchImpl, calls } = jsonFetch();
    const seen = Date.parse(LAST_SEEN);

    const fresh = await runRunnerAlertCycle(store, { now: new Date(seen + 60_000), fetchImpl });
    expect(fresh.transitions).toBe(0);
    expect(calls).toHaveLength(0);
    expect(store.memories.get(runner.id)?.alertState).toBe("online");

    const offlineAt = new Date(seen + RUNNER_OFFLINE_AFTER_MS + 1);
    const offline = await runRunnerAlertCycle(store, { now: offlineAt, fetchImpl });
    expect(offline.transitions).toBe(1);
    expect(offline.delivered).toBe(2);
    expect(calls).toHaveLength(2);
    expect(calls.map((call) => call.url).sort()).toEqual([DISCORD_URL, GENERIC_URL].sort());
    expect(calls.find((call) => call.url === DISCORD_URL)?.body).toMatchObject({
      event: "runner.offline",
      content: ":red_circle: FloBama Local Runner (Barts-Mac-mini) went offline. Last seen 2:57 AM CT.",
      allowed_mentions: { parse: [] },
    });
    expect(calls.find((call) => call.url === GENERIC_URL)?.body).not.toHaveProperty("allowed_mentions");

    const repeat = await runRunnerAlertCycle(store, { now: new Date(offlineAt.getTime() + 60_000), fetchImpl });
    expect(repeat.transitions).toBe(0);
    expect(calls).toHaveLength(2);

    const backAt = new Date("2026-12-07T10:09:00.000Z");
    runner.lastSeenAt = backAt.toISOString();
    runner.reportedAt = backAt.toISOString();
    const recovery = await runRunnerAlertCycle(store, { now: backAt, fetchImpl });
    expect(recovery.transitions).toBe(1);
    expect(recovery.delivered).toBe(2);
    expect(calls).toHaveLength(4);
    expect(calls[2]?.body.content).toBe(":green_circle: FloBama Local Runner is back online after 1h 12m.");
    expect(calls[3]?.body.content).toBe(calls[2]?.body.content);
  });

  it("does not alert a revoked runner that stopped checking in", async () => {
    const store = new MemoryStore();
    store.devices = [
      watch(device({ id: "revoked", revokedAt: "2026-12-07T07:00:00.000Z" })),
      watch(device({ id: "kiosk", kind: "vertical_kiosk" })),
    ];
    store.memories.set("revoked", { alertState: "online", offlineSince: null });
    const { fetchImpl, calls } = jsonFetch();
    const summary = await runRunnerAlertCycle(store, {
      now: new Date(Date.parse(LAST_SEEN) + RUNNER_OFFLINE_AFTER_MS + 1),
      fetchImpl,
    });
    expect(summary.transitions).toBe(0);
    expect(calls).toHaveLength(0);
    expect(store.deliveries).toHaveLength(0);
  });

  it("retries a failed webhook with backoff and does not open a second alert", async () => {
    const store = new MemoryStore();
    store.devices = [watch(device())];
    store.memories.set("device-1", { alertState: "online", offlineSince: null });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    let status = 500;
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      calls.push(url);
      if (status === 204) return new Response(null, { status: 204 });
      return new Response(`failed ${DISCORD_URL}`, { status });
    };
    const offlineAt = new Date(Date.parse(LAST_SEEN) + RUNNER_OFFLINE_AFTER_MS + 1);

    const first = await runRunnerAlertCycle(store, { now: offlineAt, fetchImpl });
    expect(first.failed).toBe(1);
    expect(first.transitions).toBe(1);
    expect(store.memories.get("device-1")?.alertState).toBe("offline");
    expect(store.deliveries[0]?.status).toBe("pending");
    expect(Date.parse(store.deliveries[0]?.nextAttemptAt ?? "") - offlineAt.getTime()).toBe(retryDelayMs(1));

    const tooSoon = await runRunnerAlertCycle(store, { now: new Date(offlineAt.getTime() + 30_000), fetchImpl });
    expect(tooSoon.transitions).toBe(0);
    expect(calls).toHaveLength(1);

    status = 204;
    const retryAt = new Date(Date.parse(store.deliveries[0]?.nextAttemptAt ?? "") + 1);
    const retried = await runRunnerAlertCycle(store, { now: retryAt, fetchImpl });
    expect(retried.delivered).toBe(1);
    expect(retried.transitions).toBe(0);
    expect(calls).toHaveLength(2);
    expect(store.deliveries[0]?.status).toBe("delivered");

    const logged = JSON.stringify(errors.mock.calls);
    expect(logged).not.toContain("super-secret-token");
    expect(logged).toContain(redactWebhookUrl(DISCORD_URL));
  });

  it("stops after the attempt cap", async () => {
    const store = new MemoryStore();
    store.devices = [watch(device())];
    store.memories.set("device-1", { alertState: "online", offlineSince: null });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchImpl: typeof fetch = async () => new Response("no", { status: 500 });
    let now = new Date(Date.parse(LAST_SEEN) + RUNNER_OFFLINE_AFTER_MS + 1);
    for (let attempt = 0; attempt < 6; attempt += 1) {
      await runRunnerAlertCycle(store, { now, fetchImpl });
      const row = store.deliveries[0];
      expect(row).toBeTruthy();
      if (row?.status === "abandoned") break;
      now = new Date(Date.parse(row?.nextAttemptAt ?? "") + 1);
    }
    expect(store.deliveries[0]?.status).toBe("abandoned");
    expect(shouldAbandonAttempt(store.deliveries[0]?.attemptCount ?? 0)).toBe(true);
    const callsBefore = 6;
    await runRunnerAlertCycle(store, { now: new Date(now.getTime() + 60 * 60_000), fetchImpl });
    expect(store.deliveries[0]?.attemptCount).toBe(callsBefore);
  });
});

describe("send test button", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("posts a test message to each webhook and reports a failure without the secret", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      calls.push({ url, body });
      if (url === GENERIC_URL) return new Response("nope", { status: 502 });
      return new Response(null, { status: 204 });
    };

    const result = await deliverRunnerAlertTest({
      webhookUrlsRaw: `${DISCORD_URL}\n${GENERIC_URL}`,
      venueName: "FloBama",
      now: new Date("2026-12-07T09:00:00.000Z"),
      fetchImpl,
    });

    expect(result.ok).toBe(false);
    expect(result.message).toContain("Sent to 1 of 2");
    expect(result.message).not.toContain("super-secret-token");
    expect(result.message).not.toContain("SECRET");
    expect(calls).toHaveLength(2);
    expect(calls[0]?.body).toMatchObject({
      event: "runner.test",
      venue: "FloBama",
      content: ":white_check_mark: FloBama Local Runner alerts are connected. This is a test.",
      timestamp: "2026-12-07T09:00:00.000Z",
      allowed_mentions: { parse: [] },
    });
    expect(calls[1]?.body).toMatchObject({ event: "runner.test", content: expect.stringContaining("test") });
    expect(calls[1]?.body).not.toHaveProperty("allowed_mentions");
    expect(JSON.stringify(errors.mock.calls)).not.toContain("SECRET");
  });

  it("rejects private and non-https urls before posting", async () => {
    const fetchImpl: typeof fetch = async () => {
      throw new Error("should not post");
    };
    expect((await deliverRunnerAlertTest({ webhookUrlsRaw: "", venueName: "FloBama", fetchImpl })).ok).toBe(false);
    expect(
      (await deliverRunnerAlertTest({ webhookUrlsRaw: "http://example.com/hook", venueName: "FloBama", fetchImpl })).message,
    ).toMatch(/https/);
    expect(parseWebhookUrls("https://localhost/hook").ok).toBe(false);
    expect(parseWebhookUrls("https://192.168.1.9/hook").ok).toBe(false);
    const parsed = parseWebhookUrls(`${DISCORD_URL}\n${DISCORD_URL}/`);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.urls).toEqual([DISCORD_URL]);
    expect(validateRunnerAlertSettings({ enabled: true, webhookUrlsRaw: "" }).ok).toBe(false);
    expect(validateRunnerAlertSettings({ enabled: false, webhookUrlsRaw: "" })).toEqual({
      ok: true,
      enabled: false,
      urls: [],
    });
  });
});

describe("runner alert admin gate", () => {
  it("allows admins and refuses other staff roles", () => {
    expect(authorizeVenueSettings("admin")).toEqual({ allowed: true });
    for (const role of ["manager", "viewer", "server", "interactor"] as const) {
      const decision = authorizeVenueSettings(role);
      expect(decision.allowed).toBe(false);
      if (!decision.allowed) expect(decision.reason).toMatch(/admin/i);
    }
  });
});

describe("runner alert migration", () => {
  const sql = readFileSync("supabase/migrations/20261207000075_runner_offline_alerts.sql", "utf8");

  it("keeps webhook URLs admin-only and the queue off staff roles", () => {
    expect(sql).toMatch(/enable row level security/);
    expect(sql).toMatch(/force row level security/);
    expect(sql).toMatch(/revoke all on public\.runner_alert_settings from anon, public, authenticated/);
    expect(sql).toMatch(/revoke all on public\.runner_alert_state from anon, public, authenticated/);
    expect(sql).toMatch(/revoke all on public\.runner_alert_deliveries from anon, public, authenticated/);
    expect(sql).toMatch(/grant select, insert, update on public\.runner_alert_settings to authenticated/);
    expect(sql).not.toMatch(/grant .+ on public\.runner_alert_deliveries/i);
    expect(sql).not.toMatch(/grant .+ on public\.runner_alert_state/i);
    expect(sql).toMatch(/has_venue_role\(venue_id, array\['admin'\]::public\.staff_role\[\]\)/);
    expect(sql).not.toMatch(/runner_alert_deliveries for select/);
    expect(sql).toMatch(/offline_alerted_at/);
    expect(sql).toMatch(/alert_state/);
    expect(isMissingRunnerAlertRelation('relation "public.runner_alert_settings" does not exist')).toBe(true);
    expect(
      isMissingRunnerAlertRelation("Could not find the table 'public.runner_alert_settings' in the schema cache"),
    ).toBe(true);
  });
});
