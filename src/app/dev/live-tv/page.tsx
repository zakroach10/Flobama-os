import { notFound } from "next/navigation";
import { LiveTvStage } from "@/components/live-tv/live-tv-stage";
import { ServerStationLiveTv } from "@/components/server-station/live-tv";
import type { PublicLiveTvState } from "@/lib/live-tv/selection";

export const dynamic = "force-dynamic";

const wall = {
  connected: true,
  link: "agent" as const,
  currentlyPlaying: "House lights",
  offlineReason: null,
  activationSource: null,
  protectedMode: false,
};

const onAir: PublicLiveTvState = {
  revision: "fixture",
  playing: true,
  muted: false,
  volume: 1,
  showChannelBug: true,
  proxyEnabled: false,
  channel: {
    id: "news",
    name: "News Network",
    groupTitle: "News",
    logoUrl: null,
    streamUrl: "",
    kind: "hls",
    youtubeId: null,
    subtitles: [],
    mustProxy: false,
    nowTitle: "Evening Desk",
    nextTitle: "Nightly",
    fallbackUrls: [],
  },
};

/**
 * Local-only Live TV screens. Set LIVE_TV_UI_PREVIEW=1.
 * Fixture channels only. No playlist, login, or stream address is included.
 */
export default async function LiveTvPreviewPage({
  searchParams,
}: {
  searchParams: Promise<{ frame?: string }>;
}) {
  if (process.env.LIVE_TV_UI_PREVIEW !== "1") notFound();
  const { frame } = await searchParams;
  if (frame === "standby" || frame === "on-air") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#07090d]">
        <LiveTvStage
          initial={frame === "on-air" ? onAir : { ...onAir, playing: false, channel: null }}
          pollPath="/api/public/v1/live-tv/fixture"
          background="solid"
          forceMute={frame === "on-air"}
          proxyToken="fixture"
          pinnedChannelId={null}
          preview={frame}
        />
      </main>
    );
  }
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-8 bg-[#100e0c] p-4">
      <ServerStationLiveTv
        actorName="Preview"
        wall={wall}
        fixture={{
          playing: true,
          selectedChannelId: "news",
          selectedName: "News Network",
          groups: [
            { title: "News", count: 1 },
            { title: "Sports", count: 2 },
          ],
          channels: [
            {
              id: "news",
              name: "News Network",
              groupTitle: "News",
              favorite: true,
              nowTitle: "Evening Desk",
              nextTitle: "Nightly",
              nowStop: null,
              nextStart: null,
              playbackCode: null,
            },
            {
              id: "sports",
              name: "Sports One",
              groupTitle: "Sports",
              favorite: false,
              nowTitle: "Kickoff",
              nextTitle: "Highlights",
              nowStop: null,
              nextStart: null,
              playbackCode: "codec",
            },
            {
              id: "blocked",
              name: "Premium Movie",
              groupTitle: "Movies",
              favorite: false,
              nowTitle: null,
              nextTitle: null,
              nowStop: null,
              nextStart: null,
              playbackCode: "drm",
            },
          ],
        }}
      />
    </main>
  );
}
