import { describe, expect, it } from "vitest";
import { classifyStremioStream } from "@/lib/live-tv/stremio";
import {
  catalogRequestPath,
  groupByAddon,
  readCatalogBehavior,
  readResources,
  resourceMatches,
  srtToVtt,
} from "@/lib/live-tv/stremio-protocol";

describe("Stremio catalog extras", () => {
  it("requires search when the manifest says so and encodes skip and genre", () => {
    const behavior = readCatalogBehavior({
      extra: [
        { name: "search", isRequired: true },
        { name: "genre", options: ["Action", "Comedy"] },
        { name: "skip" },
      ],
    });
    expect(behavior.extraRequired).toContain("search");
    expect(catalogRequestPath("movie", "top", behavior, {})).toBeNull();
    expect(catalogRequestPath("movie", "top", behavior, { search: "big buck", genre: "Action", skip: 100 })).toBe(
      "/catalog/movie/top/search=big%20buck&genre=Action&skip=100.json",
    );
    const legacy = readCatalogBehavior({ extraRequired: ["search"], extraSupported: ["search", "skip"] });
    expect(catalogRequestPath("series", "library", legacy, { search: "a", skip: 0 })).toBe(
      "/catalog/series/library/search=a.json",
    );
  });
});

describe("Stremio id prefixes and stream groups", () => {
  it("matches stream resources by type and id prefix", () => {
    const resources = readResources([
      "catalog",
      { name: "stream", types: ["movie"], idPrefixes: ["tt", "tmdb:"] },
      { name: "stream", types: ["channel"] },
      { name: "subtitles", types: ["movie", "series"], idPrefixes: ["tt"] },
    ]);
    expect(resourceMatches(resources, "stream", "movie", "tt123")).toBe(true);
    expect(resourceMatches(resources, "stream", "movie", "kitsu:1")).toBe(false);
    expect(resourceMatches(resources, "stream", "series", "tt123")).toBe(false);
    expect(resourceMatches(resources, "stream", "channel", "news")).toBe(true);
    expect(resourceMatches(resources, "subtitles", "series", "tt9")).toBe(true);
    expect(resourceMatches(resources, "subtitles", "movie", "other")).toBe(false);
  });

  it("groups streams by addon and keeps local-server streams visible but not playable", () => {
    const torrent = classifyStremioStream({ infoHash: "abc", name: "1080p" });
    const direct = classifyStremioStream({ url: "https://cdn.example/a.m3u8", name: "HLS", description: "backup" } as never);
    const groups = groupByAddon([
      { ...torrent, addonId: "torrent", addonName: "Torrentio" },
      { ...direct, addonId: "http", addonName: "Direct" },
      { ...direct, addonId: "http", addonName: "Direct", label: "Backup" },
    ]);
    expect(groups.map((group) => group.addonName)).toEqual(["Torrentio", "Direct"]);
    expect(groups[0]?.streams[0]?.playable).toBe(false);
    expect(groups[1]?.streams).toHaveLength(2);
    expect(groups[1]?.streams[0]?.playable).toBe(true);
  });
});

describe("subtitle conversion", () => {
  it("turns SRT cues into WebVTT and leaves WebVTT alone", () => {
    const srt = "1\n00:00:01,000 --> 00:00:04,000\nHello there\n";
    expect(srtToVtt(srt)).toBe("WEBVTT\n\n1\n00:00:01.000 --> 00:00:04.000\nHello there\n");
    expect(srtToVtt("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHi\n")).toMatch(/^WEBVTT/);
  });
});
