import { NextResponse } from "next/server";
import { normalizeLiveTvToken, verifyLiveTvShareToken } from "@/lib/live-tv/share";
import { createServiceRoleClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const CODES = new Set(["mixed-content", "drm", "unsupported", "codec", "proxied"]);

export async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
  const { token: rawToken } = await context.params;
  const token = normalizeLiveTvToken(rawToken);
  const verified = verifyLiveTvShareToken(token);
  if (!verified.ok) return NextResponse.json({ ok: false }, { status: 404 });
  let body: { channelId?: unknown; code?: unknown } = {};
  try {
    body = (await request.json()) as { channelId?: unknown; code?: unknown };
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  const channelId = typeof body.channelId === "string" ? body.channelId : "";
  const code = typeof body.code === "string" ? body.code : "";
  if (!/^[0-9a-f-]{36}$/i.test(channelId) || !CODES.has(code)) {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  const admin = createServiceRoleClient();
  if (!admin) return NextResponse.json({ ok: false }, { status: 503 });
  const owned = await admin
    .from("live_tv_channels" as never)
    .select("id")
    .eq("id", channelId)
    .eq("venue_id", verified.venueId)
    .maybeSingle();
  if (owned.error || !owned.data) return NextResponse.json({ ok: false }, { status: 404 });
  const updated = await admin
    .from("live_tv_channels" as never)
    .update({ playback_code: code } as never)
    .eq("id", channelId)
    .eq("venue_id", verified.venueId);
  if (updated.error && code === "proxied" && /playback_code/i.test(updated.error.message)) {
    await admin
      .from("live_tv_channels" as never)
      .update({ playback_code: "mixed-content" } as never)
      .eq("id", channelId)
      .eq("venue_id", verified.venueId);
  }
  return NextResponse.json({ ok: true });
}
