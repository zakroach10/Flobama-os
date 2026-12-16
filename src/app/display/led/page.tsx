import { LedDisplay } from "@/components/screens/led-display";
import { FLO_BAMA_VENUE_ID } from "@/lib/constants";
import { getTriviaPublicUrl } from "@/lib/env";
import { triviaPlayUrl } from "@/lib/public/urls";
import { getPublicDisplayReloadSignal } from "@/lib/queries/display-signals";
import { getPublicLedPlayback } from "@/lib/queries/led-playlists";
import { DEMO_LED_AD_ROLL } from "@/lib/screens/demo";
import { isHostedPublicPlaybackEnabled } from "@/lib/screens/hosted-public-playback";
import { createAnonSupabaseClient } from "@/lib/supabase/anon";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { demoTriviaPodiumWall, demoTriviaQuestionWall, demoTriviaWall } from "@/lib/trivia/demo";
import { buildPublicWallState } from "@/lib/trivia/runtime";
import { demoGuessBubblesWall, demoGuessWinnerWall } from "@/lib/audience/demo";
import { getAudienceWallState } from "@/lib/audience/runtime";
import { LedTimerFace, LedTimerStage } from "@/components/screens/led-timer-takeover";
import { idleLedTimer, type LedTimerSnapshot } from "@/lib/screens/led-timer";
import { readPublicLedTimer } from "@/lib/screens/led-timer-data";

export const dynamic = "force-dynamic";

export default async function LedDisplayPage({
  searchParams,
}: {
  searchParams: Promise<{ demo?: string; phase?: string }>;
}) {
  const params = await searchParams;
  if (process.env.NODE_ENV !== "production" && params.demo === "timer") {
    const now = Date.now();
    const finished = params.phase === "done";
    const preview: LedTimerSnapshot = finished
      ? {
          active: true,
          mode: "countdown",
          label: "Last call",
          durationMs: 60_000,
          startedAt: new Date(now - 60_000).toISOString(),
          accumulatedPausedMs: 0,
          pausedAt: null,
          updatedAt: new Date(now).toISOString(),
        }
      : {
          active: true,
          mode: "countdown",
          label: "Last call",
          durationMs: 5 * 60_000,
          startedAt: new Date(now).toISOString(),
          accumulatedPausedMs: 0,
          pausedAt: new Date(now).toISOString(),
          updatedAt: new Date(now).toISOString(),
        };
    return <LedTimerFace timer={preview} nowMs={now} />;
  }
  if (process.env.NODE_ENV !== "production" && params.demo === "adroll") {
    return (
      <LedDisplay
        initial={null}
        initialPlaylist={DEMO_LED_AD_ROLL}
        initialMode="playlist"
        initialRevision="demo-adroll"
        initialStartedAt={new Date().toISOString()}
        lockPlaylist
      />
    );
  }
  if (process.env.NODE_ENV !== "production" && params.demo === "guess") {
    return (
      <LedDisplay
        initial={null}
        initialAudience={params.phase === "winner" ? demoGuessWinnerWall() : demoGuessBubblesWall()}
        lockAudienceDemo
      />
    );
  }
  if (process.env.NODE_ENV !== "production" && params.demo === "1") {
    const origin = getTriviaPublicUrl();
    const trivia =
      params.phase === "question"
        ? demoTriviaQuestionWall(origin)
        : params.phase === "podium"
          ? demoTriviaPodiumWall(origin)
          : demoTriviaWall(origin);
    return <LedDisplay initial={null} initialTrivia={trivia} lockTriviaDemo />;
  }

  const client = createAnonSupabaseClient();
  const signal = client
    ? (await getPublicDisplayReloadSignal(client, FLO_BAMA_VENUE_ID)).signal
    : {
        reloadNonce: 1,
        reloadRequestedAt: null,
        hostedLedPublicEnabled: true,
        hostedVerticalPublicEnabled: true,
      };

  const timer = client ? (await readPublicLedTimer(FLO_BAMA_VENUE_ID)).timer : idleLedTimer();

  if (!isHostedPublicPlaybackEnabled("led", signal)) {
    // Hosted media stays off. A timer is not a media stream, so this URL can still take over.
    return <LedTimerStage initial={timer} />;
  }

  const playback = client
    ? (await getPublicLedPlayback(client, FLO_BAMA_VENUE_ID)).playback
    : {
        mode: "idle" as const,
        active: null,
        playlist: [],
        playlistId: null,
        startedAt: null,
        revision: "idle",
      };

  let trivia = null;
  let audience = null;
  const admin = createServiceRoleClient();
  if (admin) {
    const wall = await buildPublicWallState(admin, FLO_BAMA_VENUE_ID, (code) =>
      triviaPlayUrl(code, getTriviaPublicUrl()),
    );
    trivia = wall.wall;
    const audienceWall = await getAudienceWallState(admin, FLO_BAMA_VENUE_ID);
    audience = audienceWall.ok ? audienceWall.wall : null;
  }

  return (
    <LedDisplay
      initial={playback.active}
      initialPlaylist={playback.playlist}
      initialMode={playback.mode}
      initialRevision={playback.revision}
      initialStartedAt={playback.startedAt}
      initialReloadNonce={signal.reloadNonce}
      initialTrivia={trivia}
      initialAudience={audience}
      initialTimer={timer}
    />
  );
}
