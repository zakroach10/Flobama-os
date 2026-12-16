import { FLO_BAMA_VENUE_ID } from "@/lib/constants";
import { PUBLIC_NO_STORE, publicJson, publicOptions } from "@/lib/public/http";
import { idleLedTimer } from "@/lib/screens/led-timer";
import { readPublicLedTimer } from "@/lib/screens/led-timer-data";
import { retireUnusedLedTimer } from "@/lib/screens/led-timer-idle";

export const dynamic = "force-dynamic";

export function OPTIONS() {
  return publicOptions();
}

export async function GET() {
  const retired = await retireUnusedLedTimer(FLO_BAMA_VENUE_ID);
  if (retired) {
    return publicJson({ serverNow: new Date().toISOString(), timer: idleLedTimer() }, 200, PUBLIC_NO_STORE);
  }
  const result = await readPublicLedTimer(FLO_BAMA_VENUE_ID);
  if (result.error) return publicJson({ error: "Timer unavailable." }, 500, PUBLIC_NO_STORE);
  return publicJson(
    {
      serverNow: new Date().toISOString(),
      timer: result.timer,
    },
    200,
    PUBLIC_NO_STORE,
  );
}
