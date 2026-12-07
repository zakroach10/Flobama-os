import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/database.types";
import type { AlertMemory } from "@/lib/runner-alerts/evaluate";
import { parseStoredPayload, type RunnerWebhookPayload } from "@/lib/runner-alerts/message";
import type { DeliveryRecord, RunnerAlertStore, WatchDevice } from "@/lib/runner-alerts/cycle";

type Admin = SupabaseClient<Database>;

function asJson(value: RunnerWebhookPayload): Json {
  return JSON.parse(JSON.stringify(value)) as Json;
}

function memoryFromRow(row: { alert_state: string; offline_since: string | null }): AlertMemory {
  const alertState = row.alert_state === "online" || row.alert_state === "offline" ? row.alert_state : "unknown";
  return { alertState, offlineSince: row.offline_since };
}

export function createRunnerAlertStore(admin: Admin): RunnerAlertStore {
  return {
    async listWatchDevices() {
      const { data: settings, error: settingsError } = await admin
        .from("runner_alert_settings")
        .select("venue_id, webhook_urls")
        .eq("enabled", true);
      if (settingsError) throw new Error(settingsError.message);

      const enabled = (settings ?? []).filter((row) => row.webhook_urls.length > 0);
      if (!enabled.length) return [];

      const venueIds = enabled.map((row) => row.venue_id);
      const urlsByVenue = new Map(enabled.map((row) => [row.venue_id, row.webhook_urls]));

      const [{ data: venues, error: venueError }, { data: devices, error: deviceError }] = await Promise.all([
        admin.from("venues").select("id, name").in("id", venueIds),
        admin
          .from("display_devices")
          .select("id, venue_id, label, kind, hostname, app_version, last_seen_at, revoked_at")
          .in("venue_id", venueIds)
          .eq("kind", "led_runner")
          .is("revoked_at", null),
      ]);
      if (venueError) throw new Error(venueError.message);
      if (deviceError) throw new Error(deviceError.message);

      const runners = devices ?? [];
      if (!runners.length) return [];

      const { data: statuses, error: statusError } = await admin
        .from("display_device_status")
        .select("device_id, reported_at")
        .in(
          "device_id",
          runners.map((device) => device.id),
        );
      if (statusError) throw new Error(statusError.message);

      const reportedAt = new Map((statuses ?? []).map((status) => [status.device_id, status.reported_at]));
      const venueName = new Map((venues ?? []).map((venue) => [venue.id, venue.name]));

      const watches: WatchDevice[] = [];
      for (const device of runners) {
        const webhookUrls = urlsByVenue.get(device.venue_id) ?? [];
        if (!webhookUrls.length) continue;
        watches.push({
          venueId: device.venue_id,
          venueName: venueName.get(device.venue_id) || "FloBama",
          webhookUrls,
          device: {
            id: device.id,
            kind: device.kind,
            revokedAt: device.revoked_at,
            label: device.label,
            hostname: device.hostname,
            appVersion: device.app_version,
            lastSeenAt: device.last_seen_at,
            reportedAt: reportedAt.get(device.id) ?? null,
          },
        });
      }
      return watches;
    },

    async listMemories(deviceIds) {
      const map = new Map<string, AlertMemory>();
      if (!deviceIds.length) return map;
      const { data, error } = await admin
        .from("runner_alert_state")
        .select("device_id, alert_state, offline_since")
        .in("device_id", deviceIds);
      if (error) throw new Error(error.message);
      for (const row of data ?? []) map.set(row.device_id, memoryFromRow(row));
      return map;
    },

    async saveMemory(input) {
      const { error } = await admin.from("runner_alert_state").upsert(
        {
          device_id: input.deviceId,
          venue_id: input.venueId,
          alert_state: input.memory.alertState,
          offline_since: input.memory.offlineSince,
        },
        { onConflict: "device_id" },
      );
      if (error) throw new Error(error.message);
    },

    async recordTransition(input) {
      if (input.deliveries.length) {
        const { error } = await admin.from("runner_alert_deliveries").upsert(
          input.deliveries.map((delivery) => ({
            venue_id: delivery.venueId,
            device_id: delivery.deviceId,
            event: delivery.event,
            dedupe_key: delivery.dedupeKey,
            webhook_url: delivery.webhookUrl,
            payload: asJson(delivery.payload),
            status: "pending" as const,
            next_attempt_at: input.now,
          })),
          { onConflict: "dedupe_key,webhook_url", ignoreDuplicates: true },
        );
        if (error) throw new Error(error.message);
      }

      const { error } = await admin.from("runner_alert_state").upsert(
        {
          device_id: input.deviceId,
          venue_id: input.venueId,
          alert_state: input.memory.alertState,
          offline_since: input.memory.offlineSince,
          ...(input.offlineAlertedAt ? { offline_alerted_at: input.offlineAlertedAt } : {}),
          ...(input.onlineAlertedAt ? { online_alerted_at: input.onlineAlertedAt } : {}),
        },
        { onConflict: "device_id" },
      );
      if (error) throw new Error(error.message);
    },

    async reclaimStaleSends(staleBefore) {
      const { error } = await admin
        .from("runner_alert_deliveries")
        .update({ status: "pending" })
        .eq("status", "sending")
        .lt("last_attempt_at", staleBefore.toISOString());
      if (error) throw new Error(error.message);
    },

    async claimDueDeliveries(now, limit) {
      const { data, error } = await admin
        .from("runner_alert_deliveries")
        .select("id, venue_id, device_id, event, dedupe_key, webhook_url, payload, attempt_count")
        .eq("status", "pending")
        .in("event", ["runner.offline", "runner.online"])
        .lte("next_attempt_at", now.toISOString())
        .order("created_at", { ascending: true })
        .limit(limit);
      if (error) throw new Error(error.message);

      const claimed: DeliveryRecord[] = [];
      for (const row of data ?? []) {
        const payload = parseStoredPayload(row.payload);
        if (!payload || (row.event !== "runner.offline" && row.event !== "runner.online")) {
          await admin
            .from("runner_alert_deliveries")
            .update({ status: "abandoned", last_error: "Stored payload was not a runner alert." })
            .eq("id", row.id)
            .eq("status", "pending");
          console.error("runner alert delivery abandoned", { id: row.id, reason: "invalid payload" });
          continue;
        }
        const nextAttempt = row.attempt_count + 1;
        const { data: updated, error: updateError } = await admin
          .from("runner_alert_deliveries")
          .update({
            status: "sending",
            attempt_count: nextAttempt,
            last_attempt_at: now.toISOString(),
          })
          .eq("id", row.id)
          .eq("status", "pending")
          .select("id, venue_id, device_id, event, dedupe_key, webhook_url, payload, attempt_count")
          .maybeSingle();
        if (updateError) throw new Error(updateError.message);
        if (!updated || (updated.event !== "runner.offline" && updated.event !== "runner.online")) continue;
        const stored = parseStoredPayload(updated.payload) ?? payload;
        claimed.push({
          id: updated.id,
          venueId: updated.venue_id,
          deviceId: updated.device_id,
          event: updated.event,
          dedupeKey: updated.dedupe_key,
          webhookUrl: updated.webhook_url,
          payload: stored,
          attemptCount: updated.attempt_count,
        });
      }
      return claimed;
    },

    async markDelivered(id, at) {
      const { error } = await admin
        .from("runner_alert_deliveries")
        .update({ status: "delivered", delivered_at: at, last_error: null })
        .eq("id", id)
        .eq("status", "sending");
      if (error) throw new Error(error.message);
    },

    async markRetry(id, input) {
      const { error } = await admin
        .from("runner_alert_deliveries")
        .update({
          status: "pending",
          next_attempt_at: input.nextAttemptAt,
          last_error: input.lastError.slice(0, 500),
        })
        .eq("id", id)
        .eq("status", "sending");
      if (error) throw new Error(error.message);
    },

    async markAbandoned(id, lastError) {
      const { error } = await admin
        .from("runner_alert_deliveries")
        .update({ status: "abandoned", last_error: lastError.slice(0, 500) })
        .eq("id", id)
        .eq("status", "sending");
      if (error) throw new Error(error.message);
    },
  };
}
