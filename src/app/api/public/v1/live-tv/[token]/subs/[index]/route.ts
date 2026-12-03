import { NextResponse } from "next/server";
import { srtToVtt } from "@/lib/live-tv/stremio-protocol";
import { normalizeLiveTvToken, verifyLiveTvShareToken } from "@/lib/live-tv/share";
import { assessUrl, capStream, safeGet } from "@/lib/live-tv/ssrf";
import { createServiceRoleClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_request: Request, context: { params: Promise<{ token: string; index: string }> }) {
  const { token: rawToken, index } = await context.params;
  const token = normalizeLiveTvToken(rawToken);
  const verified = verifyLiveTvShareToken(token);
  const cueIndex = Number(index);
  if (!verified.ok || !Number.isInteger(cueIndex) || cueIndex < 0 || cueIndex > 20) {
    return NextResponse.json({ error: "Unknown subtitle." }, { status: 404 });
  }
  const admin = createServiceRoleClient();
  if (!admin) return NextResponse.json({ error: "Live TV is not configured." }, { status: 503 });
  const { data } = await admin
    .from("live_tv_settings" as never)
    .select("external_subtitles")
    .eq("venue_id", verified.venueId)
    .maybeSingle();
  const cues = (data as { external_subtitles?: unknown } | null)?.external_subtitles;
  const cue = Array.isArray(cues) ? cues[cueIndex] : null;
  const url = cue && typeof cue === "object" ? (cue as { url?: unknown }).url : null;
  if (typeof url !== "string" || !assessUrl(url).ok) {
    return NextResponse.json({ error: "Unknown subtitle." }, { status: 404 });
  }
  try {
    const upstream = await safeGet(url, { timeoutMs: 8000 });
    const chunks: Buffer[] = [];
    for await (const chunk of capStream(upstream.stream, 1_500_000)) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
    }
    const text = srtToVtt(Buffer.concat(chunks).toString("utf8"));
    return new NextResponse(text, {
      headers: {
        "Content-Type": "text/vtt; charset=utf-8",
        "Cache-Control": "private, no-store",
      },
    });
  } catch {
    return NextResponse.json({ error: "Subtitle unavailable." }, { status: 502 });
  }
}
