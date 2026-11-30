export type CatalogExtra = {
  name: string;
  isRequired: boolean;
  options: string[];
};

export type CatalogBehavior = {
  extras: CatalogExtra[];
  extraRequired: string[];
  extraSupported: string[];
};

export type AddonResource = {
  name: string;
  types: string[];
  idPrefixes: string[];
};

export type StreamGroup<T> = {
  addonId: string;
  addonName: string;
  streams: T[];
};

const EXTRA_NAMES = new Set(["search", "genre", "skip"]);

export function readCatalogBehavior(catalog: {
  extra?: unknown;
  extraRequired?: unknown;
  extraSupported?: unknown;
}): CatalogBehavior {
  const extras: CatalogExtra[] = [];
  if (Array.isArray(catalog.extra)) {
    for (const item of catalog.extra) {
      if (!item || typeof item !== "object") continue;
      const row = item as { name?: unknown; isRequired?: unknown; options?: unknown };
      const name = typeof row.name === "string" ? row.name : "";
      if (!EXTRA_NAMES.has(name)) continue;
      extras.push({
        name,
        isRequired: row.isRequired === true,
        options: Array.isArray(row.options) ? row.options.filter((option): option is string => typeof option === "string") : [],
      });
    }
  }
  const listed = (value: unknown) =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && EXTRA_NAMES.has(item)) : [];
  const extraRequired = listed(catalog.extraRequired);
  const extraSupported = listed(catalog.extraSupported);
  for (const name of extraRequired) {
    if (!extras.some((extra) => extra.name === name)) extras.push({ name, isRequired: true, options: [] });
  }
  for (const extra of extras) {
    if (extraRequired.includes(extra.name)) extra.isRequired = true;
  }
  const supported = new Set<string>([
    ...extraSupported,
    ...extras.map((extra) => extra.name),
  ]);
  return { extras, extraRequired: [...new Set(extraRequired.length ? extraRequired : extras.filter((extra) => extra.isRequired).map((extra) => extra.name))], extraSupported: [...supported] };
}

export function catalogRequestPath(
  type: string,
  id: string,
  behavior: CatalogBehavior,
  query: { search?: string; genre?: string; skip?: number },
): string | null {
  const search = query.search?.trim() ?? "";
  const genre = query.genre?.trim() ?? "";
  const skip = Number.isFinite(query.skip) ? Math.max(0, Math.floor(query.skip ?? 0)) : 0;
  if (behavior.extraRequired.includes("search") && !search) return null;
  const supported = new Set(behavior.extraSupported);
  const parts: string[] = [];
  if (search && (supported.size === 0 || supported.has("search"))) parts.push(`search=${encodeURIComponent(search)}`);
  if (genre && supported.has("genre")) parts.push(`genre=${encodeURIComponent(genre)}`);
  if (skip > 0 && (supported.size === 0 || supported.has("skip"))) parts.push(`skip=${skip}`);
  const extra = parts.length ? `/${parts.join("&")}` : "";
  return `/catalog/${encodeURIComponent(type)}/${encodeURIComponent(id)}${extra}.json`;
}

export function readResources(resources: unknown): AddonResource[] {
  if (!Array.isArray(resources)) return [];
  const parsed: AddonResource[] = [];
  for (const resource of resources) {
    if (typeof resource === "string") {
      parsed.push({ name: resource, types: [], idPrefixes: [] });
      continue;
    }
    if (!resource || typeof resource !== "object") continue;
    const row = resource as { name?: unknown; types?: unknown; idPrefixes?: unknown };
    if (typeof row.name !== "string") continue;
    parsed.push({
      name: row.name,
      types: Array.isArray(row.types) ? row.types.filter((type): type is string => typeof type === "string") : [],
      idPrefixes: Array.isArray(row.idPrefixes) ? row.idPrefixes.filter((prefix): prefix is string => typeof prefix === "string") : [],
    });
  }
  return parsed;
}

export function resourceMatches(resources: AddonResource[], name: string, type: string, id: string) {
  const relevant = resources.filter((resource) => resource.name === name);
  if (relevant.length === 0) return false;
  return relevant.some((resource) => {
    if (resource.types.length > 0 && !resource.types.includes(type)) return false;
    if (resource.idPrefixes.length === 0) return true;
    return resource.idPrefixes.some((prefix) => id.startsWith(prefix));
  });
}

export function groupByAddon<T extends { addonId: string; addonName: string }>(streams: T[]): StreamGroup<T>[] {
  const groups: StreamGroup<T>[] = [];
  for (const stream of streams) {
    const existing = groups.find((group) => group.addonId === stream.addonId);
    if (existing) existing.streams.push(stream);
    else groups.push({ addonId: stream.addonId, addonName: stream.addonName, streams: [stream] });
  }
  return groups;
}

export function srtToVtt(input: string) {
  const trimmed = input.replace(/^\uFEFF/, "").trim();
  if (/^WEBVTT/i.test(trimmed)) return trimmed.endsWith("\n") ? trimmed : `${trimmed}\n`;
  const body = trimmed
    .replace(/\r/g, "")
    .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2");
  return `WEBVTT\n\n${body}\n`;
}

export function addonResourceUrl(transportUrl: string, path: string) {
  const parsed = new URL(transportUrl);
  const base = `${parsed.origin}${parsed.pathname.replace(/\/manifest\.json$/i, "").replace(/\/$/, "")}`;
  const url = new URL(`${base}${path.startsWith("/") ? path : `/${path}`}`);
  url.search = parsed.search;
  return url.toString();
}
