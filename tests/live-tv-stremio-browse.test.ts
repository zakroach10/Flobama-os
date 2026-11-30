import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readCatalogItems } from "@/lib/live-tv/stremio";
import {
  browseTargets,
  catalogKey,
  filterByReleaseYear,
  genreOptions,
  groupEpisodes,
  matchesReleaseYear,
  releaseYearLabel,
  toBrowseHit,
  type BrowseCatalog,
} from "@/lib/live-tv/stremio-browse";
import { catalogRequestPath, readCatalogBehavior } from "@/lib/live-tv/stremio-protocol";

const catalogs: BrowseCatalog[] = [
  {
    addonId: "com.linvo.cinemeta",
    addonName: "Cinemeta",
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
    addonId: "com.linvo.cinemeta",
    addonName: "Cinemeta",
    type: "series",
    id: "top",
    name: "Popular",
    genres: ["Drama"],
    searchRequired: false,
    searchSupported: true,
    genreSupported: true,
    skipSupported: true,
  },
  {
    addonId: "community.tmdb",
    addonName: "TMDB",
    type: "movie",
    id: "search",
    name: "Movies",
    genres: [],
    searchRequired: true,
    searchSupported: true,
    genreSupported: false,
    skipSupported: true,
  },
  {
    addonId: "org.local",
    addonName: "Channels",
    type: "channel",
    id: "live",
    name: "Live",
    genres: [],
    searchRequired: false,
    searchSupported: false,
    genreSupported: false,
    skipSupported: false,
  },
];

describe("Stremio title search targets", () => {
  it("asks every installed movie catalog that supports the search extra", () => {
    const targets = browseTargets(catalogs, { query: "dune", type: "movie", addonId: "", catalogKey: "", genre: "" });
    expect(targets.map((catalog) => catalog.addonId)).toEqual(["com.linvo.cinemeta", "community.tmdb"]);
    const behavior = readCatalogBehavior({ extra: [{ name: "search", isRequired: false }, { name: "skip" }] });
    expect(catalogRequestPath("movie", "top", behavior, { search: "dune", skip: 0 })).toBe(
      "/catalog/movie/top/search=dune.json",
    );
  });

  it("keeps genre, addon, and catalog filters on the catalogs that declare them", () => {
    expect(genreOptions(catalogs, { query: "", type: "movie", addonId: "", catalogKey: "" })).toEqual(["Action", "Comedy"]);
    const action = browseTargets(catalogs, {
      query: "dune",
      type: "movie",
      addonId: "",
      catalogKey: "",
      genre: "Action",
    });
    expect(action.map((catalog) => catalog.addonName)).toEqual(["Cinemeta"]);
    const one = browseTargets(catalogs, {
      query: "",
      type: "",
      addonId: "com.linvo.cinemeta",
      catalogKey: catalogKey(catalogs[0]!),
      genre: "",
    });
    expect(one).toHaveLength(1);
    expect(one[0]?.id).toBe("top");
    expect(browseTargets(catalogs, { query: "", type: "", addonId: "", catalogKey: "", genre: "" })).toEqual([]);
    expect(
      browseTargets(catalogs, { query: "", type: "series", addonId: "", catalogKey: "", genre: "" }).map(
        (catalog) => catalog.type,
      ),
    ).toEqual(["series"]);
    expect(
      browseTargets(catalogs, { query: "", type: "movie", addonId: "", catalogKey: "", genre: "Action" }).map(
        (catalog) => catalog.id,
      ),
    ).toEqual(["top"]);
    expect(
      browseTargets(catalogs, {
        query: "",
        type: "movie",
        addonId: "community.tmdb",
        catalogKey: catalogKey(catalogs[2]!),
        genre: "",
      }),
    ).toEqual([]);
  });
});

describe("client-side release year", () => {
  it("reads year fields and filters only titles that include the typed year", () => {
    expect(releaseYearLabel({ year: 2015 })).toBe("2015");
    expect(releaseYearLabel({ releaseInfo: "2014-2019" })).toBe("2014-2019");
    expect(releaseYearLabel({ released: "2021-10-22" })).toBe("2021-10-22");
    expect(matchesReleaseYear("2014-2019", "2019")).toBe(true);
    expect(matchesReleaseYear("2021", "201")).toBe(true);
    expect(matchesReleaseYear("2014", "2015")).toBe(false);
    expect(matchesReleaseYear(null, "2014")).toBe(false);
    expect(matchesReleaseYear(null, "  ")).toBe(true);
    const items = filterByReleaseYear(
      [
        { name: "Range", year: "2014-2019" },
        { name: "Other", year: "2018" },
        { name: "Unknown", year: null },
      ],
      "2014",
    );
    expect(items.map((item) => item.name)).toEqual(["Range"]);
    expect(readCatalogItems({ metas: [{ id: "tt1", type: "movie", name: "Dune", releaseInfo: "2021" }] })).toEqual([
      { id: "tt1", type: "movie", name: "Dune", posterUrl: null, description: null, year: "2021" },
    ]);
  });
});

describe("series episode picker data", () => {
  it("groups episodes under seasons and keeps episode order", () => {
    const groups = groupEpisodes([
      { id: "s2e1", title: "Later", season: 2, episode: 1 },
      { id: "s1e2", title: "Second", season: 1, episode: 2 },
      { id: "s1e1", title: "First", season: 1, episode: 1 },
    ]);
    expect(groups.map((group) => group.label)).toEqual(["Season 2", "Season 1"]);
    expect(groups[1]?.episodes.map((episode) => episode.id)).toEqual(["s1e1", "s1e2"]);
  });
});

describe("browse results sent to the browser", () => {
  it("drops credentials and transport urls", () => {
    const hit = toBrowseHit(
      {
        id: "tt1",
        type: "movie",
        name: "Dune",
        posterUrl: "https://images.example/dune.jpg",
        description: "Spice",
        year: "2021",
        authKey: "auth-key-secret",
        transportUrl: "https://addon.example/secret-transport",
      },
      { addonId: "community.tmdb", addonName: "TMDB", catalogId: "search", catalogName: "Movies" },
    );
    const encoded = JSON.stringify(hit);
    expect(encoded).not.toContain("auth-key-secret");
    expect(encoded).not.toContain("transport");
    expect(hit).toMatchObject({ addonId: "community.tmdb", year: "2021", name: "Dune" });
  });
});

describe("live tv access check migration", () => {
  it("checks staff access once, then pages channels before the guide join", () => {
    const sql = readFileSync("supabase/migrations/20261130000078_live_tv_access_check_once.sql", "utf8");
    expect(sql).toContain("language plpgsql");
    expect(sql).toContain("stable");
    expect(sql).toContain("security definer");
    expect(sql).toContain("set search_path = public");
    expect(sql).toContain("as materialized");
    expect(sql).toContain("live_tv_staff_venue_ids()");
    expect(sql).toContain("left join public.live_tv_epg");
    expect(sql).toMatch(/revoke all on function public\.live_tv_channel_page\(uuid, text, text, boolean, integer, integer\) from public, anon/);
    expect(sql).toMatch(/revoke all on function public\.live_tv_groups\(uuid\) from public, anon/);
    expect(sql).toContain("to authenticated, service_role");
    expect(sql.match(/create function public\.live_tv_groups/g)).toHaveLength(1);
    expect(sql.match(/create function public\.live_tv_channel_page/g)).toHaveLength(1);
  });
});
