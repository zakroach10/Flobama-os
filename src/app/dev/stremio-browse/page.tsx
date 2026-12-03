import { notFound } from "next/navigation";
import { StremioPanel } from "@/components/live-tv/stremio-panel";
import { classifyStremioStream } from "@/lib/live-tv/stremio";

export const dynamic = "force-dynamic";

const addons = [
  {
    id: "com.linvo.cinemeta",
    name: "Cinemeta",
    catalogs: [
      {
        type: "movie",
        id: "top",
        name: "Popular",
        genres: ["Action", "Comedy"],
        searchRequired: false,
        searchSupported: true,
        genreSupported: true,
        skipSupported: true,
      },
      {
        type: "series",
        id: "top",
        name: "Popular",
        genres: ["Drama"],
        searchRequired: false,
        searchSupported: true,
        genreSupported: true,
        skipSupported: true,
      },
    ],
  },
  {
    id: "community.tmdb",
    name: "TMDB",
    catalogs: [
      {
        type: "movie",
        id: "search",
        name: "Movies",
        genres: ["Action"],
        searchRequired: true,
        searchSupported: true,
        genreSupported: true,
        skipSupported: true,
      },
    ],
  },
];

const items = [
  {
    id: "tt2278388",
    type: "movie",
    name: "The Grand Budapest Hotel",
    posterUrl: null,
    description: "A concierge and a lobby boy at a famous European hotel.",
    year: "2014",
    addonId: "com.linvo.cinemeta",
    addonName: "Cinemeta",
    catalogId: "top",
    catalogName: "Popular",
    genres: ["Comedy"],
  },
  {
    id: "tt1392190",
    type: "movie",
    name: "Mad Max: Fury Road",
    posterUrl: null,
    description: "A woman rebels against a tyrant in a post-apocalyptic desert.",
    year: "2015",
    addonId: "com.linvo.cinemeta",
    addonName: "Cinemeta",
    catalogId: "top",
    catalogName: "Popular",
    genres: ["Action"],
  },
  {
    id: "tt0944947",
    type: "series",
    name: "Game of Thrones",
    posterUrl: null,
    description: "Noble families compete for control of the Seven Kingdoms.",
    year: "2011",
    addonId: "com.linvo.cinemeta",
    addonName: "Cinemeta",
    catalogId: "top",
    catalogName: "Popular",
    genres: ["Drama"],
  },
  {
    id: "tt1160419",
    type: "movie",
    name: "Dune",
    posterUrl: null,
    description: "A young man travels to the most dangerous planet in the universe.",
    year: "2021",
    addonId: "community.tmdb",
    addonName: "TMDB",
    catalogId: "search",
    catalogName: "Movies",
    genres: ["Action"],
  },
];

function streamRow(addonId: string, addonName: string, stream: Parameters<typeof classifyStremioStream>[0], description: string) {
  const choice = classifyStremioStream(stream);
  return { ...choice, addonId, addonName, description };
}

/**
 * Local-only render of the staff Stremio browser. Set LIVE_TV_UI_PREVIEW=1.
 * It uses fixture catalogs so the screen can be checked without a Stremio session.
 */
export default function StremioBrowsePreviewPage() {
  if (process.env.LIVE_TV_UI_PREVIEW !== "1") notFound();
  const streams = [
    streamRow("com.linvo.cinemeta", "Cinemeta", { url: "https://cdn.example/movie.m3u8", name: "1080p HLS" }, "Direct"),
    streamRow("org.torrentio", "Torrentio", { infoHash: "abc123", name: "4K torrent" }, "Torrent"),
    streamRow("community.web", "Web links", { externalUrl: "https://watch.example/title", name: "Open site" }, "External"),
    streamRow("community.web", "Web links", { url: "https://cdn.example/a.mp4", name: "Not web ready", behaviorHints: { notWebReady: true } }, "Marked by the add-on"),
  ];
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-4 p-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Live TV</h1>
        <p className="text-sm text-muted-foreground">Audience Interactor · send a title to the OBS wall</p>
      </header>
      <StremioPanel
        connected
        emailHint="z***@example.com"
        needsMigration={false}
        disabled={false}
        preview={{
          addons,
          items,
          streams,
          metas: {
            "movie:tt2278388": {
              name: "The Grand Budapest Hotel",
              description: "A concierge and a lobby boy become friends at a famous European hotel between the wars.",
              year: "2014",
              posterUrl: null,
              backgroundUrl: null,
              videos: [],
            },
            "movie:tt1392190": {
              name: "Mad Max: Fury Road",
              description: "A woman rebels against a tyrant in a post-apocalyptic desert.",
              year: "2015",
              posterUrl: null,
              backgroundUrl: null,
              videos: [],
            },
            "series:tt0944947": {
              name: "Game of Thrones",
              description: "Noble families compete for control of the Seven Kingdoms.",
              year: "2011",
              posterUrl: null,
              backgroundUrl: null,
              videos: [
                { id: "tt0944947:1:1", title: "Winter Is Coming", season: 1, episode: 1, thumbnailUrl: null },
                { id: "tt0944947:1:2", title: "The Kingsroad", season: 1, episode: 2, thumbnailUrl: null },
                { id: "tt0944947:2:1", title: "The North Remembers", season: 2, episode: 1, thumbnailUrl: null },
              ],
            },
            "movie:tt1160419": {
              name: "Dune",
              description: "A young man travels to the most dangerous planet in the universe.",
              year: "2021",
              posterUrl: null,
              backgroundUrl: null,
              videos: [],
            },
          },
        }}
      />
    </main>
  );
}
