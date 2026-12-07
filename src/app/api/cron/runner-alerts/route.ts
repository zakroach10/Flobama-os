import { NextResponse } from "next/server";
import { RUNNER_ALERTS_SQL } from "@/lib/constants";
import { getCronSecret } from "@/lib/env";
import { runRunnerAlertCycle } from "@/lib/runner-alerts/cycle";
import { isMissingRunnerAlertRelation } from "@/lib/runner-alerts/settings";
import { createRunnerAlertStore } from "@/lib/runner-alerts/supabase";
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
    const summary = await runRunnerAlertCycle(createRunnerAlertStore(admin));
    return NextResponse.json({ ok: true, ...summary });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Runner alert check failed.";
    if (isMissingRunnerAlertRelation(message)) {
      console.warn(`runner alerts skipped; apply ${RUNNER_ALERTS_SQL}`);
      return NextResponse.json({ ok: true, skipped: "runner alert tables are not migrated yet" });
    }
    console.error("runner alert cron failed", message);
    return NextResponse.json({ ok: false, error: "Runner alert check failed." }, { status: 500 });
  }
}
