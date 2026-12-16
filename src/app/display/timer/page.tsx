import { LedTimerStage } from "@/components/screens/led-timer-takeover";
import { FLO_BAMA_VENUE_ID } from "@/lib/constants";
import { readPublicLedTimer } from "@/lib/screens/led-timer-data";

export const dynamic = "force-dynamic";

/** OBS browser source for the Timer scene. Black until a timer is active. */
export default async function TimerDisplayPage() {
  const { timer } = await readPublicLedTimer(FLO_BAMA_VENUE_ID);
  return <LedTimerStage initial={timer} />;
}
