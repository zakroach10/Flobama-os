import { notFound } from "next/navigation";
import { LiveTvStage } from "@/components/live-tv/live-tv-stage";
import { loadPublicPlayback } from "@/lib/live-tv/admin-data";
import { attachSubtitleHrefs, type PublicLiveTvState } from "@/lib/live-tv/selection";
import {
  liveTvBackground,
  liveTvChannelParam,
  liveTvPollPath,
  normalizeLiveTvToken,
  verifyLiveTvShareToken,
} from "@/lib/live-tv/share";
import { createServiceRoleClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const DEMO_STREAM = "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4";

function demoState(): PublicLiveTvState {
  return {
    revision: "demo",
    playing: true,
    muted: false,
    volume: 1,
    showChannelBug: true,
    proxyEnabled: false,
    channel: {
      id: "00000000-0000-4000-8000-000000000001",
      name: "Test stream",
      groupTitle: "Demo",
      logoUrl: null,
      streamUrl: DEMO_STREAM,
      kind: "file",
      youtubeId: null,
      subtitles: [],
      mustProxy: false,
      nowTitle: "Flower",
      nextTitle: "Still frame",
      fallbackUrls: [],
    },
  };
}

export default async function LiveTvDisplayPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ bg?: string; mute?: string; channel?: string; demo?: string }>;
}) {
  const { token: rawToken } = await params;
  const token = normalizeLiveTvToken(rawToken);
  const verified = verifyLiveTvShareToken(token);
  if (!verified.ok) notFound();

  const query = await searchParams;
  const background = liveTvBackground(query.bg);
  const forceMute = query.mute === "1";
  const channelId = liveTvChannelParam(query.channel);
  const pollPath = liveTvPollPath(token, channelId);

  if (process.env.NODE_ENV !== "production" && query.demo === "1") {
    const initial = demoState();
    if (forceMute) initial.muted = true;
    return (
      <LiveTvStage
        initial={initial}
        pollPath={pollPath}
        background={background}
        forceMute={forceMute}
        proxyToken={token}
        pinnedChannelId={channelId}
        lockDemo
      />
    );
  }

  const admin = createServiceRoleClient();
  if (!admin) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-[#07090d] px-8 text-center">
        <p className="text-2xl font-semibold">Live TV is not configured.</p>
      </div>
    );
  }
  const frame = await loadPublicPlayback(admin, verified.venueId, channelId, forceMute);
  if (!frame.ok) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-[#07090d] px-8 text-center">
        <p className="text-2xl font-semibold">Live TV is unavailable.</p>
      </div>
    );
  }
  return (
    <LiveTvStage
      initial={attachSubtitleHrefs(frame.state, token)}
      pollPath={pollPath}
      background={background}
      forceMute={forceMute}
      proxyToken={token}
      pinnedChannelId={channelId}
    />
  );
}
