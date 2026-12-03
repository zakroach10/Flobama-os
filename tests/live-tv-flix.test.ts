import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => undefined, replace: () => undefined }),
  usePathname: () => "/server/tv",
}));
vi.mock("sonner", () => ({
  toast: { error: () => undefined, success: () => undefined },
}));
vi.mock("@/actions/server-station-live-tv", () => ({
  loadServerStationLiveTvAction: vi.fn(),
  playServerStationChannelAction: vi.fn(),
  stopServerStationLiveTvAction: vi.fn(),
  favoriteServerStationChannelAction: vi.fn(),
}));

import { ServerStationLiveTv } from "@/components/server-station/live-tv";
import { LiveTvStage } from "@/components/live-tv/live-tv-stage";
import {
  channelDedupeKey,
  channelNameKey,
  fallbackStreamUrls,
  mergeChannels,
} from "@/lib/live-tv/lineup";
import { nextUpstreamPlan, rateLimitStatus, retryDelayMs } from "@/lib/live-tv/backoff";
import {
  decideFlixLockout,
  flixLockError,
  lockoutStatus,
  lockUntilFromError,
  playlistRefreshDue,
  publicLockDetail,
} from "@/lib/live-tv/lockout";
import { assessBrowserPlayback, chooseRecovery, classifyHlsFailure, nextPlaybackStep, playbackIssueCopy } from "@/lib/live-tv/playback";
import { detectLiveTvRelay, LIVE_TV_RELAY_ORIGINS, resetRelayProbeCache } from "@/lib/live-tv/relay-client";
import { orderPlaybackUrls } from "@/lib/live-tv/lineup";
import { rewritePlaylist, isLoopbackAddress, FLIX_ENTRY_HOSTS } from "../clients/local-runner/lib/hls-relay.mjs";
import { catalogMatchesBrowseType } from "@/lib/live-tv/stremio-browse";
import { FLIX_LIVE_HOSTS, FLIX_PROVIDERS, flixCandidateUrls, flixLiveUrl } from "@/lib/live-tv/flix";
import { wallStreamChoice, type WallStreamChoice } from "@/lib/live-tv/stremio-wall";
import { StationTitles } from "@/components/server-station/station-titles";
import type { PublicLiveTvState } from "@/lib/live-tv/selection";

const wall = {
  connected: true,
  link: "agent" as const,
  currentlyPlaying: "House",
  offlineReason: null,
  activationSource: null,
  protectedMode: false,
};

describe("combined channel list", () => {
  it("merges the same title and keeps a source the browser can play", () => {
    expect(channelNameKey("CNN HD")).toBe("cnn");
    expect(channelNameKey("BBC One (FHD)")).toBe("bbc one");
    expect(channelDedupeKey("HD", "row-1")).toBe("row:row-1");
    expect(channelNameKey("HD")).toBeNull();
    expect(channelNameKey("ΣΚΑΪ HD")).toBe(channelNameKey("σκαϊ"));
    expect(channelNameKey("Новости HD")).toBe(channelNameKey("новости"));
    expect(channelNameKey("الجزيرة الرياضية HD")).toBe(channelNameKey("الجزيرة الرياضية"));
    expect(channelNameKey("新闻频道")).toBe("新闻频道");
    expect(channelNameKey("***")).toBeNull();
    for (const key of ["ΣΚΑΪ HD", "Новости HD", "الجزيرة الرياضية", "新闻频道"]) {
      expect(channelNameKey(key)).not.toBe("");
    }
    const greek = mergeChannels([
      { id: "g1", name: "ΣΚΑΪ HD", playbackCode: "unsupported", sortOrder: 2, favorite: false, groupTitle: "GR" },
      { id: "g2", name: "σκαϊ", playbackCode: null, sortOrder: 4, favorite: true, groupTitle: "GR" },
      { id: "cjk", name: "新闻频道", playbackCode: null, sortOrder: 1, favorite: false, groupTitle: "CN" },
      { id: "cjk2", name: "新闻频道 HD", playbackCode: "codec", sortOrder: 3, favorite: false, groupTitle: "CN" },
    ]);
    expect(greek.map((row) => row.id)).toEqual(["cjk", "g2"]);
    expect(greek.find((row) => row.id === "g2")?.favorite).toBe(true);
    expect(channelNameKey("ΣΚΑΪ HD")).not.toBe("");
    const merged = mergeChannels([
      { id: "b", name: "CNN HD", playbackCode: "unsupported", sortOrder: 2, favorite: false, groupTitle: "News" },
      { id: "a", name: "CNN", playbackCode: null, sortOrder: 5, favorite: true, groupTitle: "USA" },
      { id: "c", name: "ESPN 2", playbackCode: null, sortOrder: 1, favorite: false, groupTitle: "Sports" },
      { id: "d", name: "ESPN 2 HD", playbackCode: "codec", sortOrder: 0, favorite: false, groupTitle: "Sports" },
    ]);
    expect(merged.map((row) => row.id)).toEqual(["c", "a"]);
    expect(merged.find((row) => row.id === "a")?.favorite).toBe(true);
    expect(
      fallbackStreamUrls("https://cdn.example/cnn.m3u8", [
        { streamUrl: "https://cdn.example/cnn.m3u8", playbackCode: null, sortOrder: 1 },
        { streamUrl: "udp://bad", playbackCode: "unsupported", sortOrder: 0 },
        { streamUrl: "https://cdn.example/cnn-alt.m3u8", playbackCode: "codec", sortOrder: 3 },
        { streamUrl: "https://cdn.example/cnn-2.m3u8", playbackCode: null, sortOrder: 4 },
      ]),
    ).toEqual(["https://cdn.example/cnn-2.m3u8", "https://cdn.example/cnn-alt.m3u8"]);
  });
});

describe("mixed-content HLS", () => {
  it("rewrites a redirected playlist whose segments are http", () => {
    const playlist = [
      "#EXTM3U",
      "#EXT-X-KEY:METHOD=AES-128,URI=\"key.key\"",
      "http://185.245.1.237:80/hls/hash/1.ts",
    ].join("\n");
    const finalUrl = "https://vps.example/svt/hls/index.m3u8";
    const rewritten = rewritePlaylist(playlist, finalUrl, (absolute: string) => `relay:${absolute}`);
    expect(rewritten).toContain("relay:http://185.245.1.237/hls/hash/1.ts");
    expect(rewritten).toContain("relay:https://vps.example/svt/hls/key.key");
    expect(rewritten).not.toContain("t=signed");
    expect(classifyHlsFailure("fragLoadError", 0, "http://185.245.1.237/hls/hash/1.ts")).toBe("mixed-content");
    expect(isLoopbackAddress("127.0.0.1")).toBe(true);
    expect(isLoopbackAddress("8.8.8.8")).toBe(false);
    expect(FLIX_ENTRY_HOSTS).toContain("live.flixnest.app");
    expect(chooseRecovery({
      failure: "mixed-content",
      delivery: "direct",
      relayUp: true,
      sourceIndex: 0,
      sourceCount: 2,
    }).action).toBe("relay");
    expect(chooseRecovery({
      failure: "mixed-content",
      delivery: "relay",
      relayUp: false,
      sourceIndex: 0,
      sourceCount: 1,
    }).action).toBe("proxy");
    expect(chooseRecovery({
      failure: "mixed-content",
      delivery: "proxy",
      relayUp: false,
      sourceIndex: 0,
      sourceCount: 1,
    }).label).toContain("Channel unavailable");
    const ordered = orderPlaybackUrls(
      { streamUrl: "https://live.example/a.m3u8", playbackCode: "mixed-content" },
      [{ streamUrl: "https://live.example/b.m3u8", playbackCode: null, sortOrder: 2 }],
    );
    expect(ordered.streamUrl).toBe("https://live.example/b.m3u8");
  });
});

describe("rate limits", () => {
  it("waits on 429 without a second host or a playback mark", () => {
    expect(retryDelayMs(0, "30", 0, 0)).toBe(30_000);
    expect(retryDelayMs(0, null, 0)).toBe(1_000);
    expect(retryDelayMs(2, null, 0)).toBe(4_000);
    expect(rateLimitStatus(4.2)).toBe("Flix is rate limiting this channel, retrying in 5s");
    expect(nextUpstreamPlan({ status: 429, attempt: 0, hostsLeft: 6, retryAfter: "12", random: 0 }).action).toBe("retry-same");
    expect(nextUpstreamPlan({ status: 429, attempt: 0, hostsLeft: 6, retryAfter: null, random: 0 }).delayMs).toBeGreaterThanOrEqual(1_000);
    expect(chooseRecovery({
      failure: "rate-limit",
      delivery: "direct",
      relayUp: false,
      sourceIndex: 0,
      sourceCount: 3,
    }).action).toBe("wait");
    expect(classifyHlsFailure("manifestLoadError", 429, "https://live.example/stream.m3u8")).toBe("rate-limit");
  });

  it("probes 4173 then 4174 once, then stays quiet", async () => {
    resetRelayProbeCache();
    const calls: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      throw new Error("connection refused");
    }) as typeof fetch;
    await detectLiveTvRelay({ now: 1_000, random: 0, fetchImpl });
    await detectLiveTvRelay({ now: 2_000, random: 0, fetchImpl });
    expect(calls).toEqual(LIVE_TV_RELAY_ORIGINS.map((origin) => `${origin}/live-tv/health`));
    expect(calls[0]).toContain(":4173/");
    expect(calls[1]).toContain(":4174/");
    resetRelayProbeCache();
  });
});

describe("Flix suspension", () => {
  const body = JSON.stringify({
    blocked_until: 1_800_000_000,
    error: "supporter_token_suspended",
    ok: false,
    reason: "distinct_ip",
    retry_after: 600,
    strike_count: 1,
  });

  it("uses blocked_until when the body can be read, and a long wait when it cannot", () => {
    const known = decideFlixLockout({
      now: 1_700_000_000_000,
      bodyText: body,
      retryAfterHeader: null,
      previousStrikes: 0,
      headerReadable: false,
    });
    expect(known.untilMs).toBe(1_800_000_000_000);
    expect(known.strikes).toBe(1);
    const hidden = decideFlixLockout({
      now: 0,
      bodyText: null,
      retryAfterHeader: "600",
      previousStrikes: 0,
      headerReadable: false,
    });
    expect(hidden.untilMs).toBe(11 * 60_000);
    const second = decideFlixLockout({
      now: 0,
      bodyText: null,
      retryAfterHeader: null,
      previousStrikes: 1,
      headerReadable: false,
    });
    expect(second.untilMs).toBe(30 * 60_000);
    const capped = decideFlixLockout({
      now: 0,
      bodyText: null,
      retryAfterHeader: null,
      previousStrikes: 4,
      headerReadable: false,
    });
    expect(capped.untilMs).toBe(2 * 60 * 60_000);
    expect(lockoutStatus(Date.UTC(2026, 11, 1, 19, 5), "UTC")).toBe("Flix suspended this account, retrying at 19:05");
    expect(lockUntilFromError(flixLockError(1_800_000_000_000))).toBe(1_800_000_000_000);
    expect(publicLockDetail(body)).not.toMatch(/https?:/);
    expect(publicLockDetail("https://live.example/secret")).toBeNull();
    expect(chooseRecovery({
      failure: "lockout",
      delivery: "direct",
      relayUp: false,
      sourceIndex: 0,
      sourceCount: 4,
      serverProxy: false,
    }).action).toBe("wait");
    expect(classifyHlsFailure("manifestLoadError", 403, "https://live.example/stream.m3u8")).toBe("lockout");
    expect(nextUpstreamPlan({ status: 403, attempt: 0, hostsLeft: 6, retryAfter: "600", random: 0 }).action).toBe("stop");
    expect(playlistRefreshDue({ lastRefreshedAt: new Date(0).toISOString(), channelCount: 10, now: 60 * 60_000 })).toBe(false);
    expect(playlistRefreshDue({ lastRefreshedAt: null, channelCount: 0, now: 0 })).toBe(true);
    expect(playlistRefreshDue({ lastRefreshedAt: new Date(0).toISOString(), channelCount: 10, now: 25 * 60 * 60_000 })).toBe(true);
    expect(chooseRecovery({
      failure: "mixed-content",
      delivery: "direct",
      relayUp: false,
      sourceIndex: 0,
      sourceCount: 2,
      serverProxy: false,
    }).action).toBe("fail");
  });
});

describe("browser playback", () => {
  it("names the reason a stream cannot play and how to recover", () => {
    expect(assessBrowserPlayback("https://cdn.example/live/news.m3u8")).toBeNull();
    expect(assessBrowserPlayback("http://cdn.example/live/news.m3u8")).toBe("mixed-content");
    expect(assessBrowserPlayback("rtmp://cdn.example/live")).toBe("unsupported");
    expect(assessBrowserPlayback("https://cdn.example/live/news.ts")).toBe("unsupported");
    expect(assessBrowserPlayback("https://cdn.example/widevine/stream.m3u8")).toBe("drm");
    expect(assessBrowserPlayback("https://cdn.example/live/hevc.m3u8")).toBe("codec");
    expect(playbackIssueCopy("cors")?.suggestion).toContain("optional proxy");
    expect(nextPlaybackStep({
      failure: "stall",
      strikes: 1,
      sourceIndex: 0,
      sourceCount: 2,
      proxyEnabled: false,
      usingProxy: false,
    }).action).toBe("start-load");
    expect(nextPlaybackStep({
      failure: "stall",
      strikes: 3,
      sourceIndex: 0,
      sourceCount: 2,
      proxyEnabled: false,
      usingProxy: false,
    }).action).toBe("next-source");
    expect(nextPlaybackStep({
      failure: "cors",
      strikes: 1,
      sourceIndex: 0,
      sourceCount: 1,
      proxyEnabled: true,
      usingProxy: false,
    }).action).toBe("proxy");
    expect(nextPlaybackStep({
      failure: "drm",
      strikes: 0,
      sourceIndex: 0,
      sourceCount: 1,
      proxyEnabled: false,
      usingProxy: false,
    }).action).toBe("fail");
    expect(classifyHlsFailure("manifestLoadError", 0)).toBe("cors");
    expect(classifyHlsFailure("bufferAddCodecError", 200)).toBe("codec");
  });
});

describe("Flix-Streams lineup addresses", () => {
  it("builds one live playlist and guide per provider and does not walk other hosts", () => {
    expect(FLIX_LIVE_HOSTS).toHaveLength(6);
    expect(FLIX_PROVIDERS.map((provider) => provider.suffix)).toEqual(["trex", "strong", "dream", "dino", "cloud"]);
    const account = "account";
    const live = flixLiveUrl(FLIX_LIVE_HOSTS[0], account, "strong", "playlist.m3u8");
    const guide = flixLiveUrl(FLIX_LIVE_HOSTS[0], account, "strong", "epg.xml.gz");
    expect(live).toBe("https://live.flixnest.app/u/account.strong/live/playlist.m3u8");
    expect(guide).toBe("https://live.flixnest.app/u/account.strong/live/epg.xml.gz");
    expect(live.includes("password")).toBe(false);
    expect(flixCandidateUrls(live)).toEqual([live]);
    expect(flixCandidateUrls("https://cdn.example/live/news.m3u8")).toEqual(["https://cdn.example/live/news.m3u8"]);
  });
});

describe("Stremio live catalogs", () => {
  it("treats tv, channel, and events catalogs as live", () => {
    expect(catalogMatchesBrowseType({ type: "tv", id: "strong", name: "Live" }, "tv")).toBe(true);
    expect(catalogMatchesBrowseType({ type: "channel", id: "sports", name: "Sports" }, "tv")).toBe(true);
    expect(catalogMatchesBrowseType({ type: "movie", id: "top", name: "Popular" }, "tv")).toBe(false);
    expect(catalogMatchesBrowseType({ type: "tv", id: "events-live", name: "Events" }, "events")).toBe(true);
    expect(catalogMatchesBrowseType({ type: "events", id: "today", name: "Today" }, "events")).toBe(true);
    expect(catalogMatchesBrowseType({ type: "movie", id: "events", name: "Event Horizon" }, "events")).toBe(false);
  });
});

describe("staff titles", () => {
  it("offers a show with episodes and a play button without a stream address", () => {
    const html = renderToStaticMarkup(
      createElement(StationTitles, {
        kind: "series",
        playingName: null,
        onPlaying: () => undefined,
        fixture: {
          hits: [{
            id: "show-1",
            type: "series",
            name: "Harbor Lights",
            year: "2024",
            addonId: "addon.example",
            addonName: "Example",
            catalogId: "top",
            catalogName: "Popular",
          }],
          episodes: [{ id: "show-1:1:1", title: "Pilot", season: 1, episode: 1 }],
          streams: [{
            fingerprint: "abcdef0123456789",
            playable: true,
            label: "1080p",
            reason: null,
            addonId: "addon.example",
            addonName: "Example",
          }],
        },
      }),
    );
    expect(html).toContain("Search shows");
    expect(html).toContain("Harbor Lights");
    expect(html).toContain("Play on wall");
    expect(html).not.toContain("http");
    const choice: WallStreamChoice = {
      fingerprint: "abcdef0123456789",
      playable: true,
      label: "1080p",
      kind: "hls",
      reason: null,
      addonId: "addon.example",
      addonName: "Example",
      description: "Direct",
    };
    expect(JSON.stringify(wallStreamChoice(choice))).not.toContain("url");
  });
});

describe("staff picker", () => {
  it("shows one combined list with play, standby, and a stream error", () => {
    const html = renderToStaticMarkup(
      createElement(ServerStationLiveTv, {
        actorName: "Alex",
        wall,
        fixture: {
          playing: true,
          selectedChannelId: "news",
          selectedName: "News Network",
          groups: [
            { title: "News", count: 1 },
            { title: "Sports", count: 1 },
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
              nextTitle: null,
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
        },
      }),
    );
    expect(html).toContain("Playing on wall: News Network");
    expect(html).toContain("Play on wall");
    expect(html).toContain("Stop / back to standby");
    expect(html).toContain("Movies");
    expect(html).toContain("TV Shows");
    expect(html).toContain("Evening Desk");
    expect(html).toContain("HEVC");
    expect(html).toContain("DRM");
    expect(html).not.toContain("Strong8K");
    expect(html).not.toContain("Trex");
    expect(html).not.toContain("Xtream");
    expect(html).not.toContain("demo-pass");
  });

  it("renders standby and an on-air bug without a stream address", () => {
    const base: PublicLiveTvState = {
      revision: "fixture",
      playing: false,
      muted: false,
      volume: 0.4,
      showChannelBug: true,
      proxyEnabled: false,
      channel: null,
    };
    const standby = renderToStaticMarkup(
      createElement(LiveTvStage, {
        initial: base,
        pollPath: "/api/public/v1/live-tv/fixture",
        background: "solid",
        forceMute: false,
        proxyToken: "fixture",
        pinnedChannelId: null,
        preview: "standby",
      }),
    );
    const onAir = renderToStaticMarkup(
      createElement(LiveTvStage, {
        initial: {
          ...base,
          playing: true,
          channel: {
            id: "news",
            name: "News Network",
            groupTitle: "News",
            logoUrl: null,
            streamUrl: "https://cdn.example/live/news.m3u8",
            kind: "hls",
            youtubeId: null,
            subtitles: [],
            mustProxy: false,
            nowTitle: "Evening Desk",
            nextTitle: "Nightly",
            fallbackUrls: ["https://cdn.example/live/news-alt.m3u8"],
          },
        },
        pollPath: "/api/public/v1/live-tv/fixture",
        background: "solid",
        forceMute: true,
        proxyToken: "fixture",
        pinnedChannelId: null,
        preview: "on-air",
      }),
    );
    expect(standby).toContain("Standing by.");
    expect(onAir).toContain("News Network");
    expect(onAir).toContain("Evening Desk");
    expect(onAir).not.toContain("https://cdn.example");
  });
});
