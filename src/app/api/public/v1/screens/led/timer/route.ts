import { FLO_BAMA_VENUE_ID } from "@/lib/constants";
import { PUBLIC_NO_STORE, publicJson, publicOptions } from "@/lib/public/http";
import { readPublicLedTimer } from "@/lib/screens/led-timer-data";

export const dynamic = "force-dynamic";

export function OPTIONS() {
  return publicOptions();
}

export async function GET() {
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
