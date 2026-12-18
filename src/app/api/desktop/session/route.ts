import { NextResponse } from "next/server";
import { getStaffContext } from "@/lib/auth/staff";
import { desktopActor, issueDesktopGrant, validDesktopChallenge } from "@/lib/auth/desktop-session";

export const dynamic = "force-dynamic";
const respond = (body: object, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin || !request.headers.get("content-type")?.startsWith("application/json")) return respond({ error: "Same-origin requests only." }, 403);
  const body = await request.json().catch(() => null);
  if (!validDesktopChallenge(body?.challenge)) return respond({ error: "Invalid desktop challenge." }, 400);
  const context = await getStaffContext();
  if (context.status !== "ok") return respond({ error: "Sign in to FloBama OS." }, context.status === "unauthenticated" ? 401 : 403);
  const actor = await desktopActor(context);
  const grant = actor && issueDesktopGrant(actor, body.challenge);
  if (!grant) return respond({ error: "Desktop access is unavailable." }, 403);
  return respond({ grant });
}
