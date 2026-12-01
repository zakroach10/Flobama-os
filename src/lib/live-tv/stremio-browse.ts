export const STREMIO_SEARCH_DEBOUNCE_MS = 350;

export type BrowseCatalog = {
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

export type BrowseType = "" | "movie" | "series" | "tv" | "events";

export type BrowseFilters = {
  query: string;
  type: BrowseType;
  addonId: string;
  catalogKey: string;
  genre: string;
};

export function catalogMatchesBrowseType(
  catalog: { type: string; id: string; name: string },
  type: BrowseType,
) {
  if (!type) return true;
  if (type === "tv") return catalog.type === "tv" || catalog.type === "channel";
  if (type === "events") {
    if (catalog.type === "events") return true;
    return (catalog.type === "tv" || catalog.type === "channel") && /event/i.test(`${catalog.id} ${catalog.name}`);
  }
  return catalog.type === type;
}

export function isLiveCatalogType(type: string) {
  return type === "tv" || type === "channel" || type === "events";
}

export function catalogTypeLabel(type: string) {
  if (type === "movie") return "Movie";
  if (type === "series") return "Series";
  if (type === "events") return "Events";
  if (type === "tv" || type === "channel") return "Live TV";
  return type;
}

export type BrowseHitSource = {
  addonId: string;
  addonName: string;
  catalogId: string;
  catalogName: string;
};

export function catalogKey(catalog: { addonId: string; type: string; id: string }) {
  return `${catalog.addonId}:${catalog.type}:${catalog.id}`;
}

export function releaseYearLabel(row: { year?: unknown; releaseInfo?: unknown; released?: unknown }): string | null {
  if (typeof row.year === "number" && Number.isFinite(row.year)) return String(Math.trunc(row.year));
  const raw = [row.releaseInfo, row.year, row.released].find((value) => typeof value === "string" && value.trim());
  if (typeof raw !== "string") return null;
  const trimmed = raw.replace(/\s+/g, " ").trim();
  return trimmed ? trimmed.slice(0, 32) : null;
}

/** Client-side year filter. A partial year waits for four digits so "201" does not match 2021. */
export function matchesReleaseYear(release: string | null, filter: string) {
  const digits = filter.replace(/\D/g, "");
  if (digits.length < 4) return true;
  if (!release) return false;
  return release.includes(digits.slice(0, 4));
}

export function filterByReleaseYear<T extends { year: string | null }>(items: T[], year: string) {
  return items.filter((item) => matchesReleaseYear(item.year, year));
}

/**
 * Catalogs a search or browse should call.
 * A typed title only hits catalogs that declare the search extra.
 * An empty title loads one chosen catalog that does not require search.
 */
export function browseTargets(catalogs: BrowseCatalog[], filters: BrowseFilters) {
  const query = filters.query.trim();
  return catalogs.filter((catalog) => {
    if (!catalogMatchesBrowseType(catalog, filters.type)) return false;
    if (filters.addonId && catalog.addonId !== filters.addonId) return false;
    if (filters.catalogKey && catalogKey(catalog) !== filters.catalogKey) return false;
    if (query) {
      if (!catalog.searchSupported) return false;
    } else if (catalog.searchRequired || (!filters.catalogKey && !filters.genre && !filters.type)) {
      return false;
    }
    if (filters.genre) {
      if (!catalog.genreSupported) return false;
      if (catalog.genres.length > 0 && !catalog.genres.some((genre) => genre.toLowerCase() === filters.genre.toLowerCase())) {
        return false;
      }
    }
    return true;
  });
}

export function genreOptions(catalogs: BrowseCatalog[], filters: Omit<BrowseFilters, "genre">) {
  const names = new Set<string>();
  for (const catalog of catalogs) {
    if (!catalogMatchesBrowseType(catalog, filters.type)) continue;
    if (filters.addonId && catalog.addonId !== filters.addonId) continue;
    if (filters.catalogKey && catalogKey(catalog) !== filters.catalogKey) continue;
    if (!catalog.genreSupported) continue;
    for (const genre of catalog.genres) {
      if (genre.trim()) names.add(genre);
    }
  }
  return [...names].sort((left, right) => left.localeCompare(right));
}

export function groupEpisodes<T extends { season: number | null; episode: number | null }>(videos: T[]) {
  const groups = new Map<string, T[]>();
  for (const video of videos) {
    const label = video.season == null ? "Episodes" : `Season ${video.season}`;
    const list = groups.get(label);
    if (list) list.push(video);
    else groups.set(label, [video]);
  }
  return [...groups.entries()].map(([label, episodes]) => ({
    label,
    episodes: [...episodes].sort((left, right) => (left.episode ?? 0) - (right.episode ?? 0)),
  }));
}

export function toBrowseHit<T extends object>(item: T, source: BrowseHitSource) {
  const row = item as T & {
    id?: unknown;
    type?: unknown;
    name?: unknown;
    posterUrl?: unknown;
    description?: unknown;
    year?: unknown;
  };
  return {
    id: typeof row.id === "string" ? row.id : "",
    type: typeof row.type === "string" ? row.type : "",
    name: typeof row.name === "string" ? row.name : "",
    posterUrl: typeof row.posterUrl === "string" ? row.posterUrl : null,
    description: typeof row.description === "string" ? row.description : null,
    year: typeof row.year === "string" ? row.year : null,
    addonId: source.addonId,
    addonName: source.addonName,
    catalogId: source.catalogId,
    catalogName: source.catalogName,
  };
}

export function filterLocalCatalog<T extends { name: string; type: string; addonId: string; catalogId: string }>(
  items: T[],
  catalogs: BrowseCatalog[],
  filters: BrowseFilters,
) {
  const allowed = new Set(browseTargets(catalogs, filters).map((catalog) => `${catalog.addonId}:${catalog.type}:${catalog.id}`));
  const query = filters.query.trim().toLowerCase();
  return items.filter((item) => {
    if (!allowed.has(`${item.addonId}:${item.type}:${item.catalogId}`)) return false;
    if (query && !item.name.toLowerCase().includes(query)) return false;
    return true;
  });
}
