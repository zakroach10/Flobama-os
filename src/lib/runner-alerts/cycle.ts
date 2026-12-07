import {
  evaluateRunner,
  memoriesEqual,
  type AlertMemory,
  type RunnerCandidate,
} from "@/lib/runner-alerts/evaluate";
import { buildRunnerAlertPayload, parseStoredPayload, type RunnerWebhookPayload } from "@/lib/runner-alerts/message";
import {
  nextRetryAt,
  postRunnerWebhook,
  redactSecrets,
  redactWebhookUrl,
  shouldAbandonAttempt,
} from "@/lib/runner-alerts/webhook";

export type WatchDevice = {
  device: RunnerCandidate;
  venueId: string;
  venueName: string;
  webhookUrls: string[];
};

export type DeliveryDraft = {
  venueId: string;
  deviceId: string;
  event: "runner.offline" | "runner.online";
  dedupeKey: string;
  webhookUrl: string;
  payload: RunnerWebhookPayload;
};

export type DeliveryRecord = DeliveryDraft & {
  id: string;
  attemptCount: number;
};

export type RunnerAlertStore = {
  listWatchDevices(): Promise<WatchDevice[]>;
  listMemories(deviceIds: string[]): Promise<Map<string, AlertMemory>>;
  saveMemory(input: { deviceId: string; venueId: string; memory: AlertMemory }): Promise<void>;
  recordTransition(input: {
    deviceId: string;
    venueId: string;
    memory: AlertMemory;
    now: string;
    offlineAlertedAt?: string;
    onlineAlertedAt?: string;
    deliveries: DeliveryDraft[];
  }): Promise<void>;
  reclaimStaleSends(staleBefore: Date): Promise<void>;
  claimDueDeliveries(now: Date, limit: number): Promise<DeliveryRecord[]>;
  markDelivered(id: string, at: string): Promise<void>;
  markRetry(id: string, input: { nextAttemptAt: string; lastError: string }): Promise<void>;
  markAbandoned(id: string, lastError: string): Promise<void>;
};

export type RunnerAlertCycleSummary = {
  checked: number;
  transitions: number;
  delivered: number;
  failed: number;
  abandoned: number;
  errors: string[];
};

const SEND_LIMIT = 10;
const STALE_SEND_MS = 2 * 60 * 1000;

function clipError(error: unknown): string {
  const message = error instanceof Error ? error.message : "Runner alert step failed.";
  return redactSecrets(message);
}

export async function runRunnerAlertCycle(
  store: RunnerAlertStore,
  options: { now?: Date; fetchImpl?: typeof fetch } = {},
): Promise<RunnerAlertCycleSummary> {
  const now = options.now ?? new Date();
  const fetchImpl = options.fetchImpl ?? fetch;
  const summary: RunnerAlertCycleSummary = {
    checked: 0,
    transitions: 0,
    delivered: 0,
    failed: 0,
    abandoned: 0,
    errors: [],
  };

  const devices = await store.listWatchDevices();
  summary.checked = devices.length;
  const memories = await store.listMemories(devices.map((watch) => watch.device.id));

  for (const watch of devices) {
    try {
      if (watch.webhookUrls.length === 0) continue;
      const memory = memories.get(watch.device.id) ?? null;
      const decision = evaluateRunner({ device: watch.device, memory, now });
      if (decision.kind === "ignore") continue;
      if (decision.kind === "observe") {
        if (!memoriesEqual(memory, decision.next)) {
          await store.saveMemory({
            deviceId: watch.device.id,
            venueId: watch.venueId,
            memory: decision.next,
          });
          memories.set(watch.device.id, decision.next);
        }
        continue;
      }

      const payload = buildRunnerAlertPayload({
        event: decision.event,
        venueName: watch.venueName,
        label: watch.device.label,
        hostname: watch.device.hostname,
        appVersion: watch.device.appVersion,
        lastSeenAt: decision.lastSeenAt,
        offlineForSeconds: decision.offlineForSeconds,
        now,
      });
      const dedupeKey = `${watch.device.id}:${decision.event}:${decision.outageSince}`;
      await store.recordTransition({
        deviceId: watch.device.id,
        venueId: watch.venueId,
        memory: decision.next,
        now: now.toISOString(),
        offlineAlertedAt: decision.event === "runner.offline" ? now.toISOString() : undefined,
        onlineAlertedAt: decision.event === "runner.online" ? now.toISOString() : undefined,
        deliveries: watch.webhookUrls.map((webhookUrl) => ({
          venueId: watch.venueId,
          deviceId: watch.device.id,
          event: decision.event,
          dedupeKey,
          webhookUrl,
          payload,
        })),
      });
      memories.set(watch.device.id, decision.next);
      summary.transitions += 1;
    } catch (error) {
      const message = clipError(error);
      summary.errors.push(message);
      console.error("runner alert transition failed", { deviceId: watch.device.id, error: message });
    }
  }

  try {
    await store.reclaimStaleSends(new Date(now.getTime() - STALE_SEND_MS));
  } catch (error) {
    const message = clipError(error);
    summary.errors.push(message);
    console.error("runner alert reclaim failed", message);
  }

  let claimed: DeliveryRecord[] = [];
  try {
    claimed = await store.claimDueDeliveries(now, SEND_LIMIT);
  } catch (error) {
    const message = clipError(error);
    summary.errors.push(message);
    console.error("runner alert claim failed", message);
    return summary;
  }

  await Promise.all(
    claimed.map(async (delivery) => {
      try {
        const payload = parseStoredPayload(delivery.payload);
        if (!payload) {
          await store.markAbandoned(delivery.id, "Stored payload was not a runner alert.");
          summary.abandoned += 1;
          return;
        }
        const result = await postRunnerWebhook(delivery.webhookUrl, payload, fetchImpl);
        if (result.ok) {
          await store.markDelivered(delivery.id, now.toISOString());
          summary.delivered += 1;
          return;
        }
        console.error("runner alert webhook failed", {
          event: payload.event,
          deviceId: delivery.deviceId,
          target: redactWebhookUrl(delivery.webhookUrl),
          status: result.status,
          attempt: delivery.attemptCount,
          error: result.error,
        });
        if (shouldAbandonAttempt(delivery.attemptCount)) {
          await store.markAbandoned(delivery.id, result.error);
          summary.abandoned += 1;
          return;
        }
        const next = nextRetryAt(now, delivery.attemptCount, result.retryAfterSeconds);
        await store.markRetry(delivery.id, { nextAttemptAt: next.toISOString(), lastError: result.error });
        summary.failed += 1;
      } catch (error) {
        const message = clipError(error);
        summary.errors.push(message);
        summary.failed += 1;
        console.error("runner alert delivery update failed", {
          deviceId: delivery.deviceId,
          target: redactWebhookUrl(delivery.webhookUrl),
          error: message,
        });
      }
    }),
  );

  return summary;
}
