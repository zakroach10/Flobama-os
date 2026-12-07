import type { RunnerWebhookPayload } from "@/lib/runner-alerts/message";
import { buildRunnerTestPayload } from "@/lib/runner-alerts/message";

export const RUNNER_ALERT_MAX_URLS = 8;
export const RUNNER_ALERT_MAX_ATTEMPTS = 6;
export const RUNNER_ALERT_FETCH_TIMEOUT_MS = 5_000;

const DISCORD_WEBHOOK_HOSTS = new Set([
  "discord.com",
  "www.discord.com",
  "discordapp.com",
  "www.discordapp.com",
  "canary.discord.com",
  "ptb.discord.com",
]);

/**
 * Discord staff (discord-api-docs#5744) confirmed execute-webhook ignores
 * unknown JSON fields instead of returning 400. A probe of an unknown webhook
 * id returns 10015 before the body is validated, so that statement is the check.
 * Every receiver therefore gets `content` plus the generic event fields.
 * Discord URLs also get `allowed_mentions` so a device label cannot ping anyone.
 */
export function isDiscordWebhookUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return false;
    if (url.username || url.password) return false;
    if (!DISCORD_WEBHOOK_HOSTS.has(url.hostname.toLowerCase())) return false;
    const path = url.pathname.replace(/\/+$/, "");
    return /^\/api\/webhooks\/\d+\/[^/]+$/.test(path);
  } catch {
    return false;
  }
}

export function webhookRequestBody(url: string, payload: RunnerWebhookPayload): Record<string, unknown> {
  if (isDiscordWebhookUrl(url)) {
    return { ...payload, allowed_mentions: { parse: [] } };
  }
  return { ...payload };
}

export function redactWebhookUrl(raw: string): string {
  try {
    const url = new URL(raw);
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts[0] === "api" && parts[1] === "webhooks" && parts.length >= 4) {
      return `${url.origin}/api/webhooks/${parts[2]}/…`;
    }
    if (parts.length === 0) return url.origin;
    return `${url.origin}/${parts[0]}/…`;
  } catch {
    return "invalid-webhook-url";
  }
}

export function redactSecrets(text: string): string {
  const redacted = text.replace(
    /https?:\/\/[^\s"'\\<>]+/gi,
    (match) => redactWebhookUrl(match.replace(/[),.;]+$/, "")),
  );
  return redacted.slice(0, 300);
}

export function retryDelayMs(attemptCount: number): number {
  const step = Math.min(Math.max(attemptCount, 1), 8);
  return Math.min(60_000 * 2 ** (step - 1), 30 * 60_000);
}

export function shouldAbandonAttempt(attemptCount: number): boolean {
  return attemptCount >= RUNNER_ALERT_MAX_ATTEMPTS;
}

export function nextRetryAt(now: Date, attemptCount: number, retryAfterSeconds?: number | null): Date {
  const planned = retryDelayMs(attemptCount);
  const hinted =
    retryAfterSeconds != null && Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
      ? retryAfterSeconds * 1000
      : 0;
  return new Date(now.getTime() + Math.min(Math.max(planned, hinted), 30 * 60_000));
}

function isBlockedWebhookHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.+$/, "");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host === "metadata.google.internal"
  ) {
    return true;
  }
  const ip = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  if (ip.includes(":")) {
    return ip === "::1" || ip.startsWith("fc") || ip.startsWith("fd") || ip.startsWith("fe80:");
  }
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!match) return false;
  const parts = match.slice(1).map(Number);
  if (parts.some((part) => part > 255)) return true;
  const a = parts[0] ?? 0;
  const b = parts[1] ?? 0;
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

export function canonicalWebhookUrl(raw: string): string {
  const url = new URL(raw);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  return `${url.origin}${path}${url.search}`;
}

export function parseWebhookUrls(
  raw: string,
): { ok: true; urls: string[] } | { ok: false; message: string } {
  const pieces = raw
    .split(/[\n,]+/)
    .map((piece) => piece.trim())
    .filter(Boolean);
  if (pieces.length > RUNNER_ALERT_MAX_URLS) {
    return { ok: false, message: `Add at most ${RUNNER_ALERT_MAX_URLS} webhook URLs.` };
  }
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const piece of pieces) {
    if (piece.length > 500) return { ok: false, message: "A webhook URL is too long." };
    if (/\s/.test(piece)) return { ok: false, message: "Webhook URLs cannot contain spaces." };
    let parsed: URL;
    try {
      parsed = new URL(piece);
    } catch {
      return { ok: false, message: "Enter https webhook URLs, one per line." };
    }
    if (parsed.protocol !== "https:") {
      return { ok: false, message: "Webhook URLs must start with https://." };
    }
    if (parsed.username || parsed.password) {
      return { ok: false, message: "Webhook URLs cannot include a username or password." };
    }
    if (isBlockedWebhookHost(parsed.hostname)) {
      return { ok: false, message: "Webhook URLs must be public https addresses." };
    }
    const canonical = canonicalWebhookUrl(piece);
    if (seen.has(canonical)) continue;
    seen.add(canonical);
    urls.push(canonical);
  }
  return { ok: true, urls };
}

export function validateRunnerAlertSettings(input: {
  enabled: boolean;
  webhookUrlsRaw: string;
}): { ok: true; enabled: boolean; urls: string[] } | { ok: false; message: string } {
  const parsed = parseWebhookUrls(input.webhookUrlsRaw);
  if (!parsed.ok) return parsed;
  if (input.enabled && parsed.urls.length === 0) {
    return { ok: false, message: "Add a webhook URL before turning alerts on." };
  }
  return { ok: true, enabled: input.enabled, urls: parsed.urls };
}

export type WebhookPostResult =
  | { ok: true; status: number }
  | { ok: false; status: number | null; error: string; retryAfterSeconds: number | null };

function retryAfterSeconds(response: Response): number | null {
  const header = response.headers.get("retry-after");
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return seconds;
  const date = Date.parse(header);
  if (Number.isNaN(date)) return null;
  return Math.max(0, (date - Date.now()) / 1000);
}

export async function postRunnerWebhook(
  url: string,
  payload: RunnerWebhookPayload,
  fetchImpl: typeof fetch = fetch,
): Promise<WebhookPostResult> {
  const body = webhookRequestBody(url, payload);
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
      redirect: "manual",
      signal: AbortSignal.timeout(RUNNER_ALERT_FETCH_TIMEOUT_MS),
    });
    if (response.status >= 200 && response.status < 300) return { ok: true, status: response.status };
    const text = await response.text().catch(() => "");
    const error = redactSecrets(text.trim() || `HTTP ${response.status}`);
    return {
      ok: false,
      status: response.status,
      error: error || `HTTP ${response.status}`,
      retryAfterSeconds: retryAfterSeconds(response),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Webhook request failed.";
    return { ok: false, status: null, error: redactSecrets(message), retryAfterSeconds: null };
  }
}

export async function deliverRunnerAlertTest(input: {
  webhookUrlsRaw: string;
  venueName: string;
  now?: Date;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; message: string }> {
  const parsed = parseWebhookUrls(input.webhookUrlsRaw);
  if (!parsed.ok) return parsed;
  if (parsed.urls.length === 0) return { ok: false, message: "Add at least one https webhook URL." };

  const now = input.now ?? new Date();
  const payload = buildRunnerTestPayload(input.venueName, now);
  const fetchImpl = input.fetchImpl ?? fetch;
  const results = await Promise.all(
    parsed.urls.map(async (url) => {
      const result = await postRunnerWebhook(url, payload, fetchImpl);
      return { url, result };
    }),
  );

  const failed = results.filter((entry) => !entry.result.ok);
  for (const entry of failed) {
    if (entry.result.ok) continue;
    console.error("runner alert test webhook failed", {
      target: redactWebhookUrl(entry.url),
      status: entry.result.status,
      error: entry.result.error,
    });
  }

  if (failed.length === 0) {
    const count = results.length;
    return {
      ok: true,
      message: count === 1 ? "Test message sent." : `Test message sent to ${count} webhooks.`,
    };
  }

  const detail = failed
    .map((entry) => {
      const failure = entry.result;
      if (failure.ok) return redactWebhookUrl(entry.url);
      const status = failure.status ? `HTTP ${failure.status}` : failure.error;
      return `${redactWebhookUrl(entry.url)} (${status})`;
    })
    .join("; ");
  const sent = results.length - failed.length;
  if (sent === 0) return { ok: false, message: `Test message failed. ${detail}` };
  return { ok: false, message: `Sent to ${sent} of ${results.length} webhooks. Failed: ${detail}` };
}
