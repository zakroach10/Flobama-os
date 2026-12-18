import { NextResponse } from "next/server";
import { getStaffContext } from "@/lib/auth/staff";
import { desktopActor, issueDesktopGrant, validDesktopChallenge } from "@/lib/auth/desktop-session";
import { desktopBearer, withDesktopAccessToken } from "@/lib/auth/desktop-request";

export const dynamic = "force-dynamic";
const respond = (body: object, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
export async function POST(request: Request) {
  const token = desktopBearer(request);
  const origin = request.headers.get("origin");
  if ((!token && origin !== new URL(request.url).origin) || (origin && origin !== new URL(request.url).origin) || !request.headers.get("content-type")?.startsWith("application/json")) return respond({ error: "Invalid desktop request." }, 403);
  const body = await request.json().catch(() => null);
  if (!validDesktopChallenge(body?.challenge)) return respond({ error: "Invalid desktop challenge." }, 400);
  const authorize = async () => {
    const context = await getStaffContext();
    if (context.status !== "ok") return respond({ error: "Sign in to FloBama OS." }, context.status === "unauthenticated" ? 401 : context.status === "error" || context.status === "unconfigured" ? 503 : 403);
    const actor = await desktopActor(context);
    const grant = actor && issueDesktopGrant(actor, body.challenge);
    if (!grant) return respond({ error: "Desktop access is unavailable." }, 403);
    return respond({ grant });
  };
  return token ? withDesktopAccessToken(token, authorize) : authorize();
}
