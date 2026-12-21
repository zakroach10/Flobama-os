import type { WeekSlideDay } from "@/lib/screens/week";

export const SOCIAL_LINEUP_NAME_LIMIT = 64;
export const SOCIAL_LINEUP_INFO_LIMIT = 54;
const PAGE_ROW_LIMIT = 8;
const EDIT_LIMIT = 120;

export type SocialLineupEdit = { id: string; name?: string; info?: string; hideDetails?: true };

function printable(value: unknown, limit: number, bytesMax: number) {
  if (typeof value !== "string") return undefined;
  const cleaned = value.replace(/[\uD800-\uDFFF]/gu, "\uFFFD").replace(/\s+/gu, " ").replace(/[\p{Cc}\p{Cf}]/gu, "").trim();
  let output = "";
  let bytes = 0;
  const encoder = new TextEncoder();
  for (const character of Array.from(cleaned).slice(0, limit)) {
    bytes += encoder.encode(character).length;
    if (bytes > bytesMax) break;
    output += character;
  }
  return output.trim() || undefined;
}

export function cleanSocialLineup(value: unknown, limit = EDIT_LIMIT): SocialLineupEdit[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.slice(0, limit).flatMap((raw: unknown) => {
    if (!raw || typeof raw !== "object" || !("id" in raw) || typeof raw.id !== "string"
      || !/^[A-Za-z0-9-]{1,48}$/.test(raw.id) || raw.id.startsWith("closed-") || raw.id.startsWith("art-") || seen.has(raw.id)) return [];
    seen.add(raw.id);
    const name = printable("name" in raw ? raw.name : undefined, SOCIAL_LINEUP_NAME_LIMIT, 80);
    const info = printable("info" in raw ? raw.info : undefined, SOCIAL_LINEUP_INFO_LIMIT, 68);
    const hideDetails = ("hideDetails" in raw && raw.hideDetails === true) ? true as const : undefined;
    return name || info || hideDetails ? [{ id: raw.id, name, info, hideDetails }] : [];
  });
}

export function readSocialPageLineup(value: string | null) {
  if (!value || value.length > 2300) return [];
  try { return cleanSocialLineup(JSON.parse(value), PAGE_ROW_LIMIT); } catch { return []; }
}

export function serializeSocialPageLineup(value: unknown) {
  const edits = cleanSocialLineup(value, PAGE_ROW_LIMIT);
  return edits.length ? JSON.stringify(edits) : undefined;
}

export function socialLineupForPage(days: WeekSlideDay[], edits: readonly SocialLineupEdit[]) {
  const ids = new Set(days.flatMap((day) => day.events.map((event) => event.id)));
  return edits.filter((edit) => ids.has(edit.id));
}
