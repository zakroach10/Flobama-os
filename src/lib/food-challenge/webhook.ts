import { createHash, timingSafeEqual } from "node:crypto";
import { foodChallengeParticipantName } from "@/lib/food-challenge/label";
import { contactHasTag, WAIVER_SIGNED_TAG } from "@/lib/food-challenge/tags";

export type WaiverSignalDraft = {
  ghlContactId: string;
  participantName: string;
  email: string | null;
  phone: string | null;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function asString(value: unknown) {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

export function foodChallengeWebhookSecret() {
  const value = process.env.GHL_FOOD_CHALLENGE_WEBHOOK_SECRET;
  if (!value || !value.trim()) return null;
  return value.trim();
}

/** Fail closed. Compares hashes so the lengths of the header and secret do not leak. */
export function foodChallengeWebhookAuthorized(header: string | null, secret: string | null) {
  if (!header || !secret) return false;
  const left = createHash("sha256").update(secret).digest();
  const right = createHash("sha256").update(header).digest();
  return timingSafeEqual(left, right);
}

function readTags(value: unknown): string[] | null {
  if (Array.isArray(value)) {
    return value.filter((tag): tag is string => typeof tag === "string");
  }
  if (typeof value === "string") {
    const parts = value
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    return parts;
  }
  return null;
}

function nestedContact(payload: Record<string, unknown>) {
  return asRecord(payload.contact) ?? asRecord(payload.customData) ?? asRecord(payload.data) ?? payload;
}

/**
 * Accepts the workflow webhook body documented in docs/food-challenge.md and a few
 * shapes GHL's custom webhook action actually sends (camelCase, snake_case, nested contact).
 */
export function parseWaiverSignedWebhook(
  payload: unknown,
  expectedLocationId: string | null,
): { ok: true; signal: WaiverSignalDraft } | { ok: false; status: number; message: string } {
  const root = asRecord(payload);
  if (!root) return { ok: false, status: 400, message: "Webhook body must be a JSON object." };
  const contact = nestedContact(root);
  const location =
    asString(root.locationId) ??
    asString(root.location_id) ??
    asString(asRecord(root.location)?.id) ??
    asString(contact.locationId) ??
    asString(contact.location_id);
  if (expectedLocationId && location && location !== expectedLocationId) {
    return { ok: false, status: 422, message: "Webhook location does not match GHL_LOCATION_ID." };
  }

  const contactId =
    asString(contact.id) ??
    asString(contact.contactId) ??
    asString(contact.contact_id) ??
    asString(root.contactId) ??
    asString(root.contact_id);
  if (!contactId || contactId.length > 80) {
    return { ok: false, status: 400, message: "Webhook is missing a GoHighLevel contact id." };
  }

  const tags = readTags(contact.tags ?? root.tags);
  if (tags && !contactHasTag(tags, WAIVER_SIGNED_TAG)) {
    return {
      ok: false,
      status: 422,
      message: "Webhook tags do not include Waiver Signed. This endpoint ignores other tags.",
    };
  }

  const first = asString(contact.firstName ?? contact.first_name);
  const last = asString(contact.lastName ?? contact.last_name);
  const combined = [first, last].filter(Boolean).join(" ");
  const name =
    combined ||
    asString(contact.name) ||
    asString(contact.fullName) ||
    asString(contact.full_name) ||
    asString(contact.contactName) ||
    asString(root.name) ||
    "";

  return {
    ok: true,
    signal: {
      ghlContactId: contactId,
      participantName: name ? foodChallengeParticipantName(name) : "",
      email: asString(contact.email ?? root.email),
      phone: asString(contact.phone ?? root.phone),
    },
  };
}
