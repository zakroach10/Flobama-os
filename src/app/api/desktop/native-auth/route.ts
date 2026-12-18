import { NextResponse } from "next/server";
import { z } from "zod";
import { createNativeSupabaseClient, withDesktopAccessToken } from "@/lib/auth/desktop-request";
import { getStaffContext } from "@/lib/auth/staff";
import { desktopActor, issueDesktopGrant, validDesktopChallenge } from "@/lib/auth/desktop-session";

export const dynamic = "force-dynamic";
const respond = (body: object, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
const input = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("login"), email: z.string().email().max(254), password: z.string().min(1).max(1024), challenge: z.string() }),
  z.object({ operation: z.literal("refresh"), refreshToken: z.string().min(1).max(8192), challenge: z.string() }),
  z.object({ operation: z.literal("logout"), refreshToken: z.string().min(1).max(8192) }),
]);
export async function POST(request: Request) {
  // Native clients send no browser Origin. Never accept a cross-origin browser login.
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return respond({ ok: false, message: "Invalid origin." }, 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return respond({ ok: false, message: "Invalid request." }, 400);
  const raw = await request.text().catch(() => "");
  if (raw.length > 15000) return respond({ ok: false, message: "Request too large." }, 413);
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return respond({ ok: false, message: "Invalid request." }, 400); }
  const parsed = input.safeParse(body);
  if (!parsed.success) return respond({ ok: false, message: "Check your sign-in details." }, 400);
  const op = parsed.data;
  if (op.operation !== "logout" && !validDesktopChallenge(op.challenge)) return respond({ ok: false, message: "Invalid local challenge." }, 400);
  const client = createNativeSupabaseClient();
  if (!client) return respond({ ok: false, message: "Authentication is unavailable." }, 503);
  const result = op.operation === "login"
    ? await client.auth.signInWithPassword({ email: op.email, password: op.password })
    : await client.auth.refreshSession({ refresh_token: op.refreshToken });
  if (result.error || !result.data.session) {
    const status = result.error?.status;
    // Keep the keychain item on temporary auth/network/server failures.
    if (status === 429 || !status || status >= 500) return respond({ ok: false, message: "Sign-in service temporarily unavailable. Retry." }, 503);
    return respond({ ok: false, message: "Sign-in expired or credentials are incorrect." }, 401);
  }
  if (op.operation === "logout") {
    const { error } = await client.auth.signOut({ scope: "local" });
    return error ? respond({ ok: false, message: "Could not revoke session." }, 503) : respond({ ok: true });
  }
  const session = result.data.session;
  const resolved = await withDesktopAccessToken(session.access_token, async () => {
    const context = await getStaffContext();
    if (context.status === "error" || context.status === "unconfigured") return { unavailable: true as const };
    return { unavailable: false as const, actor: context.status === "ok" ? await desktopActor(context) : null };
  });
  if (resolved.unavailable) {
    // A refresh may already have rotated the token. Keep the new refresh
    // credential while withholding authorization and all venue controls.
    return respond({ ok: false, message: "Staff permissions could not be checked. Retry saved sign-in.", refreshToken: session.refresh_token }, 503);
  }
  const actor=resolved.actor;
  if (!actor) {
    await client.auth.signOut({ scope: "local" });
    return respond({ ok: false, message: "This account does not have FloBama OS staff access." }, 403);
  }
  const grant = issueDesktopGrant(actor, op.challenge);
  if (!grant) return respond({ ok: false, message: "Desktop authorization unavailable." }, 503);
  // Auth tokens are returned only over HTTPS to the native window. Refresh
  // token is stored in macOS Keychain; neither token is sent to local HTML.
  return respond({ ok: true, accessToken: session.access_token, refreshToken: session.refresh_token, expiresAt: session.expires_at, grant, actor });
}
