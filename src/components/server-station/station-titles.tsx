"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  stationTitleCatalogsAction,
  stationTitleMetaAction,
  stationTitlePlayAction,
  stationTitleSearchAction,
  stationTitleStreamsAction,
} from "@/actions/server-station-titles";
import { ServerStationButton } from "@/components/server-station/shell";
import { catalogKey, groupEpisodes } from "@/lib/live-tv/stremio-browse";

type Catalog = {
  addonId: string;
  addonName: string;
  type: string;
  id: string;
  name: string;
  genres: string[];
  searchRequired: boolean;
  searchSupported: boolean;
  genreSupported: boolean;
  skipSupported: boolean;
};

type Hit = {
  id: string;
  type: string;
  name: string;
  year: string | null;
  addonId: string;
  addonName: string;
  catalogId: string;
  catalogName: string;
};

type Episode = { id: string; title: string; season: number | null; episode: number | null };

type Stream = {
  fingerprint: string;
  playable: boolean;
  label: string;
  reason: string | null;
  addonId: string;
  addonName: string;
};

export type StationTitleFixture = {
  hits: Hit[];
  episodes?: Episode[];
  streams: Stream[];
};

export function StationTitles({
  kind,
  playingName,
  onPlaying,
  fixture,
}: {
  kind: "movie" | "series";
  playingName: string | null;
  onPlaying: (name: string) => void;
  fixture?: StationTitleFixture;
}) {
  const [catalogs, setCatalogs] = useState<Catalog[]>([]);
  const [query, setQuery] = useState("");
  const [catalogKeyValue, setCatalogKeyValue] = useState("");
  const [genre, setGenre] = useState("");
  const [hits, setHits] = useState<Hit[]>(fixture?.hits ?? []);
  const [message, setMessage] = useState<string | null>(null);
  const [picked, setPicked] = useState<Hit | null>(null);
  const [episodes, setEpisodes] = useState<Episode[]>(fixture?.episodes ?? []);
  const [episodeId, setEpisodeId] = useState(fixture?.episodes?.[0]?.id ?? "");
  const [streams, setStreams] = useState<Stream[]>(fixture ? fixture.streams : []);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (fixture) return;
    let cancelled = false;
    void stationTitleCatalogsAction({ type: kind }).then((result) => {
      if (cancelled) return;
      if (!result.ok) setMessage(result.message);
      else {
        setCatalogs(result.catalogs);
        setMessage(null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [fixture, kind]);

  const needle = query.trim().toLowerCase();
  const shownHits = fixture
    ? fixture.hits.filter((hit) => !needle || hit.name.toLowerCase().includes(needle))
    : hits;

  useEffect(() => {
    if (fixture) return;
    let cancelled = false;
    const handle = window.setTimeout(() => {
      void stationTitleSearchAction({
        type: kind,
        query,
        catalogKey: catalogKeyValue,
        genre,
      }).then((result) => {
        if (cancelled) return;
        if (!result.ok) setMessage(result.message);
        else {
          setHits(result.items);
          setMessage(null);
        }
      });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [fixture, kind, query, catalogKeyValue, genre]);

  const genres = [...new Set(catalogs.flatMap((catalog) => catalog.genres))].sort();
  const seasons = groupEpisodes(episodes);

  async function openHit(hit: Hit) {
    setPicked(hit);
    if (fixture) {
      setEpisodes(fixture.episodes ?? []);
      setEpisodeId(fixture.episodes?.[0]?.id ?? hit.id);
      setStreams(fixture.streams);
      return;
    }
    setPending(true);
    const meta = await stationTitleMetaAction({ addonId: hit.addonId, videoType: hit.type, videoId: hit.id });
    if (!meta.ok) {
      setPending(false);
      toast.error(meta.message);
      return;
    }
    const nextEpisodes = meta.meta.videos;
    setEpisodes(nextEpisodes);
    const episode = kind === "series" ? nextEpisodes[0] : undefined;
    const videoId = episode?.id ?? hit.id;
    setEpisodeId(videoId);
    const listed = await stationTitleStreamsAction({ videoType: hit.type, videoId });
    setPending(false);
    if (!listed.ok) toast.error(listed.message);
    else setStreams(listed.streams);
  }

  async function chooseEpisode(episode: Episode) {
    if (!picked) return;
    setEpisodeId(episode.id);
    if (fixture) return;
    setPending(true);
    const listed = await stationTitleStreamsAction({ videoType: picked.type, videoId: episode.id });
    setPending(false);
    if (!listed.ok) toast.error(listed.message);
    else setStreams(listed.streams);
  }

  async function play(stream: Stream) {
    if (!picked || !stream.playable) return;
    const episode = episodes.find((item) => item.id === episodeId);
    const title = episode ? `${picked.name} · ${episode.title}` : picked.name;
    if (fixture) {
      onPlaying(title);
      toast.success(`Playing ${title} on the wall.`);
      return;
    }
    setPending(true);
    const result = await stationTitlePlayAction({
      addonId: stream.addonId,
      videoType: picked.type,
      videoId: episode?.id ?? picked.id,
      fingerprint: stream.fingerprint,
      title: title.slice(0, 200),
    });
    setPending(false);
    if (!result.ok) toast.error(result.message);
    else {
      onPlaying(title);
      toast.success(result.message);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <input
          aria-label={kind === "movie" ? "Search movies" : "Search shows"}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={kind === "movie" ? "Search movies" : "Search shows"}
          className="h-14 min-w-48 flex-1 rounded-2xl border border-white/15 bg-black/30 px-4 text-lg text-[#f7efe6]"
        />
        <select
          aria-label="Catalog"
          className="h-14 rounded-2xl border border-white/15 bg-black/30 px-3 text-lg"
          value={catalogKeyValue}
          onChange={(event) => setCatalogKeyValue(event.target.value)}
        >
          <option value="">All catalogs</option>
          {catalogs.map((catalog) => (
            <option key={catalogKey(catalog)} value={catalogKey(catalog)}>
              {catalog.addonName} · {catalog.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Genre"
          className="h-14 rounded-2xl border border-white/15 bg-black/30 px-3 text-lg"
          value={genre}
          onChange={(event) => setGenre(event.target.value)}
        >
          <option value="">Any genre</option>
          {genres.map((item) => (
            <option key={item} value={item}>{item}</option>
          ))}
        </select>
      </div>
      {message ? <p className="text-amber-200">{message}</p> : null}
      <ul aria-label={kind === "movie" ? "Movies" : "TV shows"} className="space-y-2">
        {shownHits.map((hit) => (
          <li key={`${hit.addonId}:${hit.id}`}>
            <button type="button" className="w-full rounded-2xl border border-white/10 px-4 py-3 text-left" onClick={() => void openHit(hit)}>
              <span className="block text-xl font-semibold">{hit.name}</span>
              <span className="text-sm text-[#e8d5c4]">{[hit.year, hit.catalogName].filter(Boolean).join(" · ")}</span>
            </button>
          </li>
        ))}
      </ul>
      {picked && kind === "series" && seasons.length > 0 ? (
        <div className="space-y-2">
          <p className="font-semibold">{picked.name}</p>
          {seasons.map((season) => (
            <div key={season.label}>
              <p className="text-sm text-[#e8d5c4]">{season.label}</p>
              <div className="flex flex-wrap gap-2">
                {season.episodes.map((episode) => (
                  <button
                    key={episode.id}
                    type="button"
                    aria-pressed={episode.id === episodeId}
                    className={`rounded-xl px-3 py-2 ${episode.id === episodeId ? "bg-[#d36b4a] text-white" : "bg-white/10"}`}
                    onClick={() => void chooseEpisode(episode)}
                  >
                    {episode.episode ?? ""} {episode.title}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : null}
      {streams.length > 0 ? (
        <ul aria-label="Streams" className="space-y-2">
          {streams.map((stream) => (
            <li key={`${stream.addonId}:${stream.fingerprint}`} className="flex flex-wrap items-center gap-3 rounded-2xl border border-white/10 p-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{stream.label}</p>
                <p className="text-sm text-[#e8d5c4]">{stream.addonName}</p>
                {stream.reason ? <p className="text-sm text-amber-200">{stream.reason}</p> : null}
              </div>
              <ServerStationButton disabled={!stream.playable || pending} onClick={() => void play(stream)}>
                {playingName && picked && playingName.startsWith(picked.name) ? "Playing on wall" : "Play on wall"}
              </ServerStationButton>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
