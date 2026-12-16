import { ghlConfigured, ghlFetch, resolveGhlConfig, type GhlDeps } from "@/lib/ghl/client";
import { mapContactFields, unwrapContact } from "@/lib/ghl/contacts";
import { waiverTagSearchValues } from "@/lib/food-challenge/label";
import { contactHasTag, WAIVER_SIGNED_TAG } from "@/lib/food-challenge/tags";

/**
 * Contacts Search and Add Tags are documented with Version: v3.
 * The rest of FloBama OS keeps GHL_API_VERSION (default 2021-07-28) for
 * custom objects and Social Planner. These calls override only themselves.
 */
export const GHL_CONTACTS_API_VERSION = "v3";
export const FOOD_CHALLENGE_SEARCH_PAGE_LIMIT = 100;

export type FoodChallengeContact = {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  tags: string[];
  /** False when the payload had no tags array. Search hits can still be tag-filtered. */
  tagsKnown: boolean;
  opportunityIds: string[];
  locationId: string | null;
};

export function waiverSignedSearchBody(locationId: string, query = "", page = 1) {
  const text = query.replace(/\s+/g, " ").trim().slice(0, 75);
  return {
    locationId,
    page,
    pageLimit: FOOD_CHALLENGE_SEARCH_PAGE_LIMIT,
    ...(text ? { query: text } : {}),
    filters: [
      {
        group: "OR" as const,
        filters: waiverTagSearchValues().map((value) => ({
          field: "tags",
          operator: "eq" as const,
          value,
        })),
      },
    ],
    sort: [{ field: "dateUpdated", direction: "desc" as const }],
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function asString(value: unknown) {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

export function parseFoodChallengeContact(payload: unknown, fallbackId?: string): FoodChallengeContact | null {
  const contact = unwrapContact(payload) ?? asRecord(payload);
  if (!contact) return null;
  const id = asString(contact.id) ?? fallbackId ?? null;
  if (!id) return null;
  const fields = mapContactFields(contact);
  const tagsKnown = Array.isArray(contact.tags);
  const tags = tagsKnown
    ? (contact.tags as unknown[]).filter((tag): tag is string => typeof tag === "string" && tag.trim().length > 0)
    : [];
  const opportunityIds: string[] = [];
  if (Array.isArray(contact.opportunities)) {
    for (const item of contact.opportunities) {
      const row = asRecord(item);
      const opportunityId = asString(row?.id);
      if (opportunityId) opportunityIds.push(opportunityId);
    }
  }
  return {
    id,
    name: fields.name,
    email: fields.email,
    phone: fields.phone,
    tags,
    tagsKnown,
    opportunityIds,
    locationId: asString(contact.locationId ?? contact.location_id),
  };
}

export function extractSearchContacts(payload: unknown): FoodChallengeContact[] {
  const record = asRecord(payload);
  const list = Array.isArray(payload) ? payload : record && Array.isArray(record.contacts) ? record.contacts : [];
  const contacts: FoodChallengeContact[] = [];
  for (const item of list) {
    const contact = parseFoodChallengeContact(item);
    if (contact) contacts.push(contact);
  }
  return contacts;
}

export function extractSearchTotal(payload: unknown) {
  const record = asRecord(payload);
  const total = record?.total;
  return typeof total === "number" && Number.isFinite(total) ? total : null;
}

function locationMatches(contact: FoodChallengeContact, locationId: string) {
  return !contact.locationId || contact.locationId === locationId;
}

function ghlMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

export async function searchWaiverSignedContacts(query = "", deps?: GhlDeps) {
  const config = resolveGhlConfig(deps);
  if (!ghlConfigured(config)) return { ok: false as const, message: "GoHighLevel is not configured." };
  try {
    const payload = await ghlFetch<unknown>(
      "/contacts/search",
      {
        method: "POST",
        body: waiverSignedSearchBody(config.locationId, query),
        version: GHL_CONTACTS_API_VERSION,
      },
      { ...deps, config },
    );
    const contacts = extractSearchContacts(payload).filter((contact) => locationMatches(contact, config.locationId));
    return { ok: true as const, contacts, total: extractSearchTotal(payload) };
  } catch (error) {
    return { ok: false as const, message: ghlMessage(error, "Could not search GoHighLevel contacts.") };
  }
}

export async function getFoodChallengeContact(contactId: string, deps?: GhlDeps) {
  const config = resolveGhlConfig(deps);
  if (!ghlConfigured(config)) return { ok: false as const, message: "GoHighLevel is not configured." };
  try {
    const payload = await ghlFetch<unknown>(
      `/contacts/${encodeURIComponent(contactId)}`,
      { version: GHL_CONTACTS_API_VERSION },
      { ...deps, config },
    );
    const contact = parseFoodChallengeContact(payload, contactId);
    if (!contact) return { ok: false as const, message: "GoHighLevel did not return that contact." };
    if (!locationMatches(contact, config.locationId)) {
      return { ok: false as const, message: "That contact is not in this GoHighLevel location." };
    }
    return { ok: true as const, contact };
  } catch (error) {
    return { ok: false as const, message: ghlMessage(error, "Could not load that GoHighLevel contact.") };
  }
}

export async function addFoodChallengeTag(contactId: string, tag: string, deps?: GhlDeps) {
  const config = resolveGhlConfig(deps);
  if (!ghlConfigured(config)) return { ok: false as const, message: "GoHighLevel is not configured." };
  try {
    await ghlFetch(
      `/contacts/${encodeURIComponent(contactId)}/tags`,
      {
        method: "POST",
        body: { tags: [tag] },
        version: GHL_CONTACTS_API_VERSION,
      },
      { ...deps, config },
    );
    return { ok: true as const };
  } catch (error) {
    return { ok: false as const, message: ghlMessage(error, "Could not add the GoHighLevel tag.") };
  }
}

export function contactShowsWaiverTag(contact: FoodChallengeContact, source: "search" | "direct") {
  if (contact.tagsKnown) return contactHasTag(contact.tags, WAIVER_SIGNED_TAG);
  return source === "search";
}
