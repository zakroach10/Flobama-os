import { NextResponse } from "next/server";
import { getCronSecret } from "@/lib/env";
import { refreshDueLiveTv } from "@/lib/live-tv/refresh";
import { sanitizeErrorMessage } from "@/lib/live-tv/secrets";
import { createServiceRoleClient } from "@/lib/supabase/admin";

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
    const result = await refreshDueLiveTv(admin, { budgetMs: 45_000 });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({ ok: false, error: sanitizeErrorMessage(error) }, { status: 500 });
  }
}
