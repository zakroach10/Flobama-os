import { NextResponse } from "next/server";
import { authorizeLiveTv } from "@/lib/auth/permissions";
import { getStaffContext } from "@/lib/auth/staff";
import { liveTvMigrationMessage, isMissingLiveTvRelation } from "@/lib/live-tv/admin-data";
import { refreshLiveTvPlaylist } from "@/lib/live-tv/refresh";
import { sanitizeErrorMessage } from "@/lib/live-tv/secrets";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  const context = await getStaffContext();
  if (context.status !== "ok") {
    return NextResponse.json({ ok: false, message: "Sign in required." }, { status: 401 });
  }
  const allowed = authorizeLiveTv(context.role);
  if (!allowed.allowed) {
    return NextResponse.json({ ok: false, message: allowed.reason }, { status: 403 });
  }
  const supabase = await createServerSupabaseClient();
  if (!supabase) {
    return NextResponse.json({ ok: false, message: "Supabase is not configured." }, { status: 503 });
  }
  let body: { playlistId?: string; resumeToken?: string | null } = {};
  try {
    body = (await request.json()) as { playlistId?: string; resumeToken?: string | null };
  } catch {
    return NextResponse.json({ ok: false, message: "Missing playlist." }, { status: 400 });
  }
  if (!body.playlistId || !/^[0-9a-f-]{36}$/i.test(body.playlistId)) {
    return NextResponse.json({ ok: false, message: "Missing playlist." }, { status: 400 });
  }
  const owned = await supabase
    .from("live_tv_playlists" as never)
    .select("venue_id")
    .eq("id", body.playlistId)
    .maybeSingle();
  const venueId = (owned.data as { venue_id?: string } | null)?.venue_id;
  if (owned.error) {
    return NextResponse.json({ ok: false, message: owned.error.message }, { status: 400 });
  }
  if (venueId !== context.venue.id) {
    return NextResponse.json({ ok: false, message: "Playlist not found." }, { status: 404 });
  }
  const writer = createServiceRoleClient() ?? supabase;
  try {
    const result = await refreshLiveTvPlaylist(writer, body.playlistId, {
      budgetMs: 20000,
      resumeToken: body.resumeToken,
    });
    const status = result.ok ? 200 : isMissingLiveTvRelation(result.message) ? 503 : 400;
    return NextResponse.json(
      result.ok ? result : { ok: false, message: isMissingLiveTvRelation(result.message) ? liveTvMigrationMessage() : result.message },
      { status },
    );
  } catch (error) {
    return NextResponse.json({ ok: false, message: sanitizeErrorMessage(error) }, { status: 500 });
  }
}
