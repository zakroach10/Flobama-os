import { createHmac, timingSafeEqual } from "node:crypto";
import { getCronSecret, getServiceRoleKey } from "@/lib/env";
import { desktopPermissions } from "@/lib/auth/desktop-permissions";
import type { StaffContext } from "@/lib/auth/staff";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getServerStationSettings } from "@/lib/server-station/settings";
import { FLO_BAMA_VENUE_ID } from "@/lib/constants";

const DOMAIN = "flobama.desktop.session.v1:";
export const DESKTOP_GRANT_MS = 120_000;
export const validDesktopChallenge = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

export async function desktopActor(context: Extract<StaffContext, { status: "ok" }>) {
  if (context.venue.id !== FLO_BAMA_VENUE_ID) return null;
  const client = await createServerSupabaseClient();
  const { settings, missingTable, error } = client && context.menus.includes("server")
    ? await getServerStationSettings(client, context.venue.id)
    : { settings: null, missingTable: true, error: null };
  return {
    userId: context.userId,
    name: (context.profile?.display_name || context.email || "Staff").slice(0, 120),
    role: context.role,
    ...desktopPermissions(context.role, context.menus, !missingTable && !error && settings ? settings.menus_enabled : null),
  };
}
export type DesktopActor = NonNullable<Awaited<ReturnType<typeof desktopActor>>>;
type Grant = { challenge: string; actor: DesktopActor; exp: number };
const secret = () => getCronSecret() || getServiceRoleKey();
function sign(body: string, key: string) {
  return createHmac("sha256", key).update(DOMAIN + body).digest("base64url");
}
export function issueDesktopGrant(actor: DesktopActor, challenge: string, key = secret(), now = Date.now()) {
  if (!key || !validDesktopChallenge(challenge)) return null;
  const body = Buffer.from(JSON.stringify({ challenge, actor, exp: now + DESKTOP_GRANT_MS })).toString("base64url");
  return body + "." + sign(body, key);
}
export function verifyDesktopGrant(token: unknown, challenge: unknown, key = secret(), now = Date.now()): Grant | null {
  if (!key || !validDesktopChallenge(challenge) || typeof token !== "string" || token.length > 3000) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, signature] = parts;
  const lhs = Buffer.from(signature), rhs = Buffer.from(sign(body, key));
  if (lhs.length !== rhs.length || !timingSafeEqual(lhs, rhs)) return null;
  try {
    const grant = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Grant;
    if (grant.challenge !== challenge || !Number.isSafeInteger(grant.exp) || grant.exp <= now || grant.exp > now + DESKTOP_GRANT_MS || !grant.actor?.userId) return null;
    return grant;
  } catch { return null; }
}
