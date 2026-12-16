import { NextResponse } from "next/server";
import { FLO_BAMA_VENUE_ID } from "@/lib/constants";
import { getCronSecret } from "@/lib/env";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { runLedWallAutomation } from "@/lib/screens/led-wall-automation";
import { retireUnusedLedTimer } from "@/lib/screens/led-timer-idle";
import { revalidatePath } from "next/cache";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function authorized(request: Request) {
  const secret = getCronSecret();
  const header = request.headers.get("authorization");
  if (secret && header === `Bearer ${secret}`) return true;
  // Vercel Cron sets this header; external clients cannot spoof it on Vercel.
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
    const { runServerStationMaintenance } = await import("@/actions/server-station");
    const maintenance = await runServerStationMaintenance(FLO_BAMA_VENUE_ID);
    const timerRetired = await retireUnusedLedTimer(FLO_BAMA_VENUE_ID);
    const result = await runLedWallAutomation(admin, FLO_BAMA_VENUE_ID, new Date());
    if (
      result.adRollReset ||
      result.artistAutoActivated.length > 0 ||
      maintenance.overridesCleared ||
      maintenance.itemsExpired > 0 ||
      timerRetired
    ) {
      revalidatePath("/screens");
      revalidatePath("/server");
      revalidatePath("/display/led");
      revalidatePath("/display/timer");
      revalidatePath("/api/public/v1/screens/led");
      revalidatePath("/api/public/v1/screens/led/timer");
    }
    return NextResponse.json({ ok: true, ...result, serverStation: maintenance, timerRetired });
  } catch (error) {
    const message = error instanceof Error ? error.message : "LED wall automation failed.";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
