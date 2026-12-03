import { gzipSync } from "node:zlib";
import { Readable } from "node:stream";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => undefined }),
}));

vi.mock("sonner", () => ({
  toast: { error: () => undefined, success: () => undefined, message: () => undefined },
}));
import { LiveTvPanel } from "@/components/live-tv/live-tv-panel";
import { chunkItems, iterateByteLines, parseExtinf, parseM3u, parseM3uLines } from "@/lib/live-tv/m3u";
import { parseXmltvBuffer, parseXmltvTime, scanXmltv } from "@/lib/live-tv/epg";
import { rewriteHlsPlaylist, proxyHostAllowed } from "@/lib/live-tv/proxy-path";
import { maskSecretUrl, sanitizeErrorMessage } from "@/lib/live-tv/secrets";
import {
  emptySelection,
  resolvePlaybackChannel,
  selectChannel,
  setMuted,
  setVolume,
  startPlayback,
  stopPlayback,
  toPublicLiveTvState,
} from "@/lib/live-tv/selection";
import { liveTvPath, liveTvShareUrl, issueLiveTvShareToken, verifyLiveTvShareToken } from "@/lib/live-tv/share";
import { assessUrl, isPrivateIp } from "@/lib/live-tv/ssrf";
import { FLO_BAMA_VENUE_ID } from "@/lib/constants";
import { TRIVIA_PUBLIC_ORIGIN } from "@/lib/public/urls";
import type { LiveTvSnapshot } from "@/lib/live-tv/admin-data";

const SECRET = "test-live-tv-secret";
const BASE = "https://provider.example/u/superSecretTokenValue123/live/playlist.m3u8";

const PLAYLIST = [
  "\uFEFF#EXTM3U",
  '#EXTINF:-1 tvg-id="cnn.us" tvg-logo="https://cdn.example/cnn.png" group-title="News",CNN HD',
  "https://streams.example/cnn/index.m3u8",
  "",
  "#EXTINF:120.5 tvg-id='espn.us' tvg-name=\"ESPN\" group-title='Sports',ESPN",
  "https://streams.example/espn.m3u8",
  '#EXTINF:-1 group-title="News, US" tvg-id="dup",First copy',
  "https://streams.example/cnn/index.m3u8",
  "#EXTINF:-1 , Relative",
  "live/relative.m3u8",
  "#EXTINF:-1 group-title=Local,Odd Spaces",
  "  /abs/path.mp4",
  "#EXTGRP:Fallback",
  "#EXTINF:-1,Grouped by extgrp",
  "http://streams.example/grp.m3u8",
  "#EXTINF:-1,Skip me",
  "udp://not-a-browser-stream",
].join("\r\n");

describe("M3U parsing", () => {
  it("reads extinf attributes, odd formatting, relative URLs, and duplicates", async () => {
    const channels = await parseM3u(PLAYLIST, BASE);
    expect(channels.map((channel) => channel.name)).toEqual([
      "CNN HD",
      "ESPN",
      "Relative",
      "Odd Spaces",
      "Grouped by extgrp",
    ]);
    expect(channels[0]).toMatchObject({
      groupTitle: "News",
      tvgId: "cnn.us",
      tvgLogo: "https://cdn.example/cnn.png",
    });
    expect(channels[1]?.groupTitle).toBe("Sports");
    expect(channels[2]?.streamUrl).toBe("https://provider.example/u/superSecretTokenValue123/live/live/relative.m3u8");
    expect(channels[3]?.streamUrl).toBe("https://provider.example/abs/path.mp4");
    expect(channels[3]?.groupTitle).toBe("Local");
    expect(channels[4]?.groupTitle).toBe("Fallback");
    expect(new Set(channels.map((channel) => channel.sourceKey)).size).toBe(channels.length);
    expect(parseExtinf("#EXTINF:-1 tvg-id=\"a\",", null)?.name).toBe("Channel");
  });

  it("parses a line split across chunks and a large playlist without keeping duplicates", async () => {
    const mid = Math.floor(PLAYLIST.length / 2);
    const stream = Readable.from([Buffer.from(PLAYLIST.slice(0, mid)), Buffer.from(PLAYLIST.slice(mid))]);
    const chunked = await parseM3uLines(iterateByteLines(stream), BASE);
    expect(chunked).toHaveLength(5);

    let large = "#EXTM3U\n";
    for (let index = 0; index < 4000; index += 1) {
      large += `#EXTINF:-1 tvg-id="id-${index}" group-title="Group ${index % 7}",Channel ${index}\nhttps://cdn.example/live/${index}.m3u8\n`;
    }
    large += "#EXTINF:-1,Duplicate\nhttps://cdn.example/live/1.m3u8\n";
    const channels = await parseM3u(large, null);
    expect(channels).toHaveLength(4000);
    expect(channels[1]?.name).toBe("Channel 1");
    expect(channels[3999]?.tvgId).toBe("id-3999");
    expect(chunkItems(channels, 250)).toHaveLength(16);
  });
});

describe("XMLTV now and next", () => {
  const now = new Date("2026-11-30T20:30:00Z");
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<tv>
  <channel id="cnn.us"><display-name>CNN</display-name></channel>
  <programme start="20261130190000 +0000" stop="20261130200000 +0000" channel="cnn.us">
    <title>Old Show</title>
  </programme>
  <programme start="20261130200000 +0000" stop="20261130210000 +0000" channel="cnn.us">
    <title lang="en"><![CDATA[Evening &amp; News]]></title>
    <desc>${"x".repeat(5000)}</desc>
  </programme>
  <programme start="20261130200000 +0000" stop="20261130220000 +0000" channel="espn.us">
    <title>Tip Off</title>
  </programme>
  <programme start="20261130210000 +0000" stop="20261130230000 +0000" channel="cnn.us">
    <title>Next Hour</title>
  </programme>
</tv>`;

  it("matches tvg-id for the programme on now and the following one", () => {
    expect(parseXmltvTime("20261130203000 +0000")?.toISOString()).toBe("2026-11-30T20:30:00.000Z");
    const rows = scanXmltv(xml, now);
    const cnn = rows.find((row) => row.tvgId === "cnn.us");
    const espn = rows.find((row) => row.tvgId === "espn.us");
    expect(cnn?.nowTitle).toBe("Evening & News");
    expect(cnn?.nextTitle).toBe("Next Hour");
    expect(espn?.nowTitle).toBe("Tip Off");
    expect(espn?.nextTitle).toBeNull();
  });

  it("reads gzip XMLTV and ignores a guide that is not XML", async () => {
    const rows = await parseXmltvBuffer(gzipSync(Buffer.from(xml)), now);
    expect(rows.find((row) => row.tvgId === "cnn.us")?.nowTitle).toBe("Evening & News");
    expect(scanXmltv("this is not a guide", now)).toEqual([]);
    expect(await parseXmltvBuffer(Buffer.from("nope"), now)).toEqual([]);
  });
});

describe("Live TV share links and playback selection", () => {
  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", SECRET);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("issues a stable per-venue token and builds the OBS url", () => {
    const first = issueLiveTvShareToken(FLO_BAMA_VENUE_ID);
    const second = issueLiveTvShareToken(FLO_BAMA_VENUE_ID);
    expect(first).toBeTruthy();
    expect(second).toBe(first);
    expect(first).not.toContain(FLO_BAMA_VENUE_ID);
    expect(verifyLiveTvShareToken(first)).toEqual({ ok: true, venueId: FLO_BAMA_VENUE_ID });
    expect(verifyLiveTvShareToken("not-a-token")).toEqual({ ok: false });
    const solid = liveTvShareUrl(TRIVIA_PUBLIC_ORIGIN, FLO_BAMA_VENUE_ID, { background: "solid" });
    const clear = liveTvShareUrl(TRIVIA_PUBLIC_ORIGIN, FLO_BAMA_VENUE_ID, { background: "transparent", mute: true });
    expect(solid).toBe(`https://admin.flobamadowntown.com/display/tv/${first}?bg=solid`);
    expect(clear).toBe(`https://admin.flobamadowntown.com/display/tv/${first}?bg=transparent&mute=1`);
    expect(liveTvPath(first!, { background: "solid", channelId: "00000000-0000-4000-8000-000000000001" })).toContain(
      "channel=00000000-0000-4000-8000-000000000001",
    );
  });

  it("keeps selection state and sends only the stream that is playing", () => {
    const idle = emptySelection();
    expect(startPlayback(idle)).toEqual({ ok: false, message: "Pick a channel first." });
    const selected = selectChannel(idle, "channel-a");
    expect(selected.playing).toBe(true);
    const stopped = stopPlayback(selected);
    expect(stopped).toMatchObject({ playing: false, selectedChannelId: "channel-a" });
    expect(setVolume(selected, 4).volume).toBe(1);
    expect(setVolume(selected, -2).volume).toBe(0);
    expect(setMuted(selected, true).muted).toBe(true);

    const channels = [
      {
        id: "channel-a",
        name: "CNN",
        groupTitle: "News",
        logoUrl: "http://cdn.example/logo.png",
        streamUrl: "https://cdn.example/cnn/index.m3u8",
        nowTitle: "Evening News",
        nextTitle: "Sports",
      },
    ];
    const live = toPublicLiveTvState({
      revision: "1",
      selection: selected,
      proxyEnabled: false,
      channels,
      pinnedChannelId: null,
    });
    expect(live.channel?.streamUrl).toBe("https://cdn.example/cnn/index.m3u8");
    expect(live.channel?.kind).toBe("hls");
    expect(live.channel?.logoUrl).toBeNull();
    expect(live.channel?.nowTitle).toBe("Evening News");
    const serialized = JSON.stringify(live);
    expect(serialized).not.toContain("playlist.m3u8");
    expect(serialized).not.toContain("epg.xml");
    expect(serialized).not.toContain("sourceUrl");

    const quiet = toPublicLiveTvState({
      revision: "2",
      selection: stopped,
      proxyEnabled: false,
      channels,
      pinnedChannelId: null,
    });
    expect(quiet.channel).toBeNull();
    expect(resolvePlaybackChannel(selected, channels, "missing-channel")).toBeNull();
    expect(resolvePlaybackChannel(selected, channels, "channel-a")?.name).toBe("CNN");
  });
});

describe("secrets, SSRF, and the admin panel", () => {
  it("masks playlist and guide tokens and strips links from errors", () => {
    const token = "superSecretTokenValue123";
    const masked = maskSecretUrl(`https://provider.example/u/${token}/live/playlist.m3u8`);
    expect(masked).toBe("https://provider.example/u/hidden/live/playlist.m3u8");
    expect(masked).not.toContain(token);
    const guide = maskSecretUrl(`https://user:pass@provider.example/u/${token}/live/epg.xml.gz`);
    expect(guide).not.toContain(token);
    expect(guide).not.toContain("user");
    expect(guide).not.toContain("pass");
    const query = maskSecretUrl("https://host.example/get.php?username=alice&password=secretpass");
    expect(query).not.toContain("alice");
    expect(query).not.toContain("secretpass");
    const error = sanitizeErrorMessage(new Error(`fetch failed ${BASE}`));
    expect(error).not.toContain(token);
    expect(error).not.toContain("https://");
  });

  it("blocks private hosts and rewrites HLS through an allowlist", () => {
    expect(isPrivateIp("127.0.0.1")).toBe(true);
    expect(isPrivateIp("10.1.2.3")).toBe(true);
    expect(isPrivateIp("172.16.0.4")).toBe(true);
    expect(isPrivateIp("192.168.1.9")).toBe(true);
    expect(isPrivateIp("169.254.169.254")).toBe(true);
    expect(isPrivateIp("::1")).toBe(true);
    expect(isPrivateIp("8.8.8.8")).toBe(false);
    expect(assessUrl("http://localhost/playlist.m3u8").ok).toBe(false);
    expect(assessUrl("http://169.254.169.254/latest").ok).toBe(false);
    expect(assessUrl("file:///etc/passwd").ok).toBe(false);
    expect(assessUrl("http://metadata.google.internal/").ok).toBe(false);
    expect(proxyHostAllowed("cdn.example", "cdn.example", [])).toBe(true);
    expect(proxyHostAllowed("evil.test", "cdn.example", [])).toBe(false);
    expect(proxyHostAllowed("edge.example", "cdn.example", ["edge.example"])).toBe(true);

    const rewritten = rewriteHlsPlaylist(
      '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.key"\nseg.ts\n',
      "https://cdn.example/live/index.m3u8",
      (absolute) => `https://admin.example/proxy?u=${encodeURIComponent(absolute)}`,
    );
    expect(rewritten).toContain(encodeURIComponent("https://cdn.example/live/seg.ts"));
    expect(rewritten).toContain(encodeURIComponent("https://cdn.example/live/key.key"));
  });

  it("renders the OBS card, limits, and channel list without secret links", () => {
    vi.stubEnv("CRON_SECRET", SECRET);
    const token = "superSecretTokenValue123";
    const snapshot: LiveTvSnapshot = {
      settings: {
        ...selectChannel(emptySelection(), "channel-a"),
        proxyEnabled: false,
        proxyHosts: [],
        refreshIntervalMinutes: 360,
        selectedName: "CNN HD",
        nowTitle: "Evening News",
        nextTitle: "Sports",
        externalTitle: null,
      },
      stremio: { connected: false, emailHint: null, needsMigration: false },
      playlists: [
        {
          id: "11111111-1111-4111-8111-111111111112",
          label: "Live",
          sourceKind: "url",
          maskedSourceUrl: maskSecretUrl(`https://provider.example/u/${token}/live/playlist.m3u8`),
          hasEpg: true,
          maskedEpgUrl: maskSecretUrl(`https://provider.example/u/${token}/live/epg.xml.gz`),
          lastRefreshedAt: null,
          lastError: null,
          lastChannelCount: 2,
          lastEpgAt: null,
          lastEpgError: null,
        },
      ],
      channels: [
        {
          id: "channel-a",
          name: "CNN HD",
          groupTitle: "News",
          tvgId: "cnn.us",
          tvgLogo: null,
          favorite: true,
          sortOrder: 0,
          nowTitle: "Evening News",
          nowStart: null,
          nowStop: null,
          nextTitle: "Sports",
          nextStart: null,
          nextStop: null,
          nameKey: "cnn",
          playbackCode: null,
        },
      ],
      totalChannels: 1,
      groups: [{ title: "News", count: 1 }],
      page: 0,
      pageSize: 40,
    };
    const html = renderToStaticMarkup(
      createElement(LiveTvPanel, {
        snapshot,
        message: null,
        solidUrl: liveTvShareUrl(TRIVIA_PUBLIC_ORIGIN, FLO_BAMA_VENUE_ID, { background: "solid" }),
        transparentUrl: liveTvShareUrl(TRIVIA_PUBLIC_ORIGIN, FLO_BAMA_VENUE_ID, { background: "transparent" }),
        canControl: true,
      }),
    );
    expect(html).toContain("OBS browser source");
    expect(html).toContain("Copy link");
    expect(html).toContain("1920");
    expect(html).toContain("1080");
    expect(html).toContain("Refresh browser when scene becomes active");
    expect(html).toContain("Shutdown source when not visible");
    expect(html).toContain("Control audio via OBS");
    expect(html).toContain("CNN HD");
    expect(html).toContain("Evening News");
    expect(html).toContain("Sports");
    expect(html).not.toContain(token);
    expect(html).not.toContain("https://streams.example");
    vi.unstubAllEnvs();
  });
});
