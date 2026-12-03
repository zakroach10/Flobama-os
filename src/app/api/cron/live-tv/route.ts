import { NextResponse } from "next/server";
import { getCronSecret } from "@/lib/env";
import { FLO_BAMA_VENUE_ID } from "@/lib/constants";
import { refreshDueLiveTv } from "@/lib/live-tv/refresh";
import { advanceFlixSync } from "@/lib/live-tv/sync";
import { sanitizeErrorMessage } from "@/lib/live-tv/secrets";
import { createServiceRoleClient } from "@/lib/supabase/admin";

// Vercel cron: 20 9 * * * (09:20 UTC, once a day). Not every 15 minutes.
// One stale Flix provider at a time, and none while the account is suspended.

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

function authorized(request: Request) {
  const secret = getCronSecret();
  const header = request.headers.get("authorization");
  if (secret && header === `Bearer ${secret}`) return true;
  if (request.headers.get("x-vercel-cron") === "1") return true;
  return false;
}

export async function GET(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const admin = createServiceRoleClient();
  if (!admin) {
    return NextResponse.json({ error: "Service role is not configured." }, { status: 503 });
  }
  try {
    await advanceFlixSync(admin, FLO_BAMA_VENUE_ID, { budgetMs: 20_000 });
    const result = await refreshDueLiveTv(admin, { budgetMs: 20_000 });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({ ok: false, error: sanitizeErrorMessage(error) }, { status: 500 });
  }
}
