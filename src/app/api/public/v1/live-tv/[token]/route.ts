import { NextResponse } from "next/server";
import { loadPublicPlayback } from "@/lib/live-tv/admin-data";
import { attachSubtitleHrefs } from "@/lib/live-tv/selection";
import { liveTvChannelParam, normalizeLiveTvToken, verifyLiveTvShareToken } from "@/lib/live-tv/share";
import { createServiceRoleClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request, context: { params: Promise<{ token: string }> }) {
  const { token: rawToken } = await context.params;
  const token = normalizeLiveTvToken(rawToken);
  const verified = verifyLiveTvShareToken(token);
  if (!verified.ok) return NextResponse.json({ error: "Unknown display." }, { status: 404 });
  const admin = createServiceRoleClient();
  if (!admin) return NextResponse.json({ error: "Live TV is not configured." }, { status: 503 });
  const channelId = liveTvChannelParam(new URL(request.url).searchParams.get("channel"));
  const mute = new URL(request.url).searchParams.get("mute") === "1";
  const frame = await loadPublicPlayback(admin, verified.venueId, channelId, mute);
  if (!frame.ok) return NextResponse.json({ error: frame.message }, { status: 500 });
  const response = NextResponse.json({ state: attachSubtitleHrefs(frame.state, token) });
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
