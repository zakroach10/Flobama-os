import { NextResponse } from "next/server";
import { verifyDesktopGrant } from "@/lib/auth/desktop-session";

export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  const options = { headers: { "Cache-Control": "no-store" } };
  if (!request.headers.get("content-type")?.startsWith("application/json")) return NextResponse.json({ error: "Invalid request." }, { ...options, status: 400 });
  const body = await request.json().catch(() => null);
  const verified = verifyDesktopGrant(body?.grant, body?.challenge);
  if (!verified) return NextResponse.json({ error: "Desktop authorization expired or invalid." }, { ...options, status: 401 });
  return NextResponse.json({ actor: verified.actor, expiresAt: verified.exp }, options);
}
