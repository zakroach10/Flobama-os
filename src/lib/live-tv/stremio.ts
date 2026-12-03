import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { capStream, safeGet } from "@/lib/live-tv/ssrf";
import { streamKind } from "@/lib/live-tv/selection";
import { sanitizeErrorMessage } from "@/lib/live-tv/secrets";
import { releaseYearLabel } from "@/lib/live-tv/stremio-browse";

const API = "https://api.strem.io/api";

export type StremioAccountRecord = {
  emailHint: string;
  authKeySealed: string;
};

export type StremioCatalogRef = {
  type: string;
  id: string;
  name: string;
};

export type StremioAddonSummary = {
  id: string;
  name: string;
  catalogs: StremioCatalogRef[];
};

export type StremioCatalogItem = {
  id: string;
  type: string;
  name: string;
  posterUrl: string | null;
  description: string | null;
  year: string | null;
};

export type StremioStreamChoice = {
  fingerprint: string;
  playable: boolean;
  label: string;
  kind: "hls" | "file" | "youtube" | null;
  reason: string | null;
};

type RawStream = {
  name?: unknown;
  title?: unknown;
  url?: unknown;
  externalUrl?: unknown;
  infoHash?: unknown;
  ytId?: unknown;
  behaviorHints?: {
    notWebReady?: unknown;
    proxyHeaders?: { request?: Record<string, unknown> | null } | null;
  } | null;
};

/** Wire body stremio-core posts to /api/login. Both type keys are what the client sends. */
export function stremioLoginBody(email: string, password: string) {
  return `{"type":"Auth","type":"Login","email":${JSON.stringify(email)},"password":${JSON.stringify(password)},"facebook":false}`;
}

export function stremioAddonCollectionBody(authKey: string) {
  return `{"type":"AddonCollectionGet","authKey":${JSON.stringify(authKey)},"update":true}`;
}

export function stremioLogoutBody(authKey: string) {
  return `{"type":"Logout","authKey":${JSON.stringify(authKey)}}`;
}

export function maskEmail(email: string) {
  const [name, domain] = email.split("@");
  if (!name || !domain) return "Signed in";
  const visible = name.slice(0, 1);
  return `${visible}***@${domain}`;
}

export function sealSecret(value: string, secret: string) {
  const key = createHash("sha256").update(secret).digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString("base64url");
}

export function openSecret(sealed: string, secret: string): string | null {
  try {
    const raw = Buffer.from(sealed, "base64url");
    if (raw.length < 29) return null;
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const encrypted = raw.subarray(28);
    const key = createHash("sha256").update(secret).digest();
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export function stremioAccountRecord(email: string, authKey: string, secret: string): StremioAccountRecord {
  return {
    emailHint: maskEmail(email),
    authKeySealed: sealSecret(authKey, secret),
  };
}

export function disconnectStremioAccount(): null {
  return null;
}

export function streamFingerprint(url: string) {
  return createHash("sha256").update(url).digest("hex").slice(0, 16);
}

function text(value: unknown, max = 180) {
  if (typeof value !== "string") return "";
  const trimmed = value.replace(/\s+/g, " ").trim();
  return trimmed.length > max ? trimmed.slice(0, max).trim() : trimmed;
}

function httpsUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Keep direct HTTPS HLS/MP4 (and other direct HTTPS URLs).
 * Torrent, external, header-protected, DRM, and not-web-ready streams stay off the OBS page.
 */
export function classifyStremioStream(
  stream: RawStream,
  options: { allowProxyHeaders?: boolean } = {},
): StremioStreamChoice {
  const label = text(stream.name) || text(stream.title) || "Stream";
  const infoHash = text(stream.infoHash, 80);
  if (infoHash) {
    return skipped(label, "Needs Stremio local server. Torrent streams cannot play on the cloud OBS page.");
  }
  if (text(stream.externalUrl, 2000)) {
    return skipped(label, "Needs Stremio local server. This opens outside the player.");
  }
  if (stream.behaviorHints?.notWebReady === true) {
    return skipped(label, "Needs Stremio local server. Stremio marked this stream not web-ready.");
  }
  const youtubeId = text(stream.ytId, 20);
  if (/^[A-Za-z0-9_-]{11}$/.test(youtubeId)) {
    return {
      fingerprint: streamFingerprint(`youtube:${youtubeId}`),
      playable: true,
      label,
      kind: "youtube",
      reason: null,
    };
  }
  const headers = stream.behaviorHints?.proxyHeaders?.request;
  const needsHeaders = Boolean(headers && Object.keys(headers).some((key) => text(headers[key], 200)));
  if (needsHeaders && !options.allowProxyHeaders) {
    return skipped(label, "Needs Stremio local server unless the optional proxy is on. This stream requires custom headers.");
  }
  const url = httpsUrl(stream.url);
  if (!url) {
    return skipped(label, "This is not a direct HTTPS HLS or MP4 link.");
  }
  return {
    fingerprint: streamFingerprint(url),
    playable: true,
    label,
    kind: streamKind(url),
    reason: needsHeaders ? "Playing through the venue proxy so the required headers stay on the server." : null,
  };
}

function skipped(label: string, reason: string): StremioStreamChoice {
  return { fingerprint: "", playable: false, label, kind: null, reason };
}

export function classifyStremioStreams(
  streams: unknown,
  options: { allowProxyHeaders?: boolean } = {},
): StremioStreamChoice[] {
  if (!Array.isArray(streams)) return [];
  return streams.map((stream) => classifyStremioStream((stream ?? {}) as RawStream, options));
}

function resultOf(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== "object") return {};
  const record = payload as { result?: unknown; error?: { message?: unknown } | string };
  const errorText = typeof record.error === "string" ? record.error : text(record.error?.message);
  if (errorText) throw new Error(text(errorText, 200) || "Stremio refused the request.");
  if (record.result && typeof record.result === "object") return record.result as Record<string, unknown>;
  return record as Record<string, unknown>;
}

export function readAuthKey(payload: unknown): { authKey: string; email: string } {
  const result = resultOf(payload);
  const key = text(result.authKey, 500) || text(result.key, 500);
  const user = result.user && typeof result.user === "object" ? (result.user as { email?: unknown }) : {};
  const email = text(user.email, 200);
  if (!key) throw new Error("Stremio didn't return a session.");
  return { authKey: key, email };
}

function resourceNames(resources: unknown) {
  const names = new Set<string>();
  if (!Array.isArray(resources)) return names;
  for (const resource of resources) {
    if (typeof resource === "string") names.add(resource);
    else if (resource && typeof resource === "object" && typeof (resource as { name?: unknown }).name === "string") {
      names.add((resource as { name: string }).name);
    }
  }
  return names;
}

export function summarizeAddons(payload: unknown): { summaries: StremioAddonSummary[]; transports: Map<string, string> } {
  const result = resultOf(payload);
  const addons = Array.isArray(result.addons) ? result.addons : [];
  const summaries: StremioAddonSummary[] = [];
  const transports = new Map<string, string>();
  for (const addon of addons) {
    if (!addon || typeof addon !== "object") continue;
    const row = addon as { transportUrl?: unknown; manifest?: Record<string, unknown> };
    const manifest = row.manifest ?? {};
    const id = text(manifest.id, 120);
    const name = text(manifest.name, 120) || id;
    const transport = typeof row.transportUrl === "string" ? row.transportUrl : "";
    const resources = resourceNames(manifest.resources);
    if (!id || !transport || (!resources.has("catalog") && !resources.has("stream"))) continue;
    if (!/^https?:\/\//i.test(transport)) continue;
    const catalogs = (Array.isArray(manifest.catalogs) ? manifest.catalogs : [])
      .map((catalog) => {
        const item = catalog as { type?: unknown; id?: unknown; name?: unknown };
        const type = text(item.type, 40);
        const catalogId = text(item.id, 80);
        if (!type || !catalogId) return null;
        if (!["tv", "channel", "events", "movie", "series"].includes(type)) return null;
        return { type, id: catalogId, name: text(item.name, 80) || catalogId };
      })
      .filter((catalog): catalog is StremioCatalogRef => Boolean(catalog));
    if (catalogs.length === 0 && !resources.has("stream")) continue;
    summaries.push({ id, name, catalogs });
    transports.set(id, transport);
  }
  return { summaries, transports };
}

export function catalogPageSize(payload: unknown) {
  const result = resultOf(payload);
  return Array.isArray(result.metas) ? result.metas.length : 0;
}

export function readCatalogItems(payload: unknown): StremioCatalogItem[] {
  const result = resultOf(payload);
  const metas = Array.isArray(result.metas) ? result.metas : [];
  return metas.slice(0, 100).flatMap((meta) => {
    if (!meta || typeof meta !== "object") return [];
    const row = meta as {
      id?: unknown;
      type?: unknown;
      name?: unknown;
      poster?: unknown;
      description?: unknown;
      year?: unknown;
      releaseInfo?: unknown;
      released?: unknown;
    };
    const id = text(row.id, 180);
    const type = text(row.type, 40);
    const name = text(row.name, 180);
    if (!id || !type || !name) return [];
    return [
      {
        id,
        type,
        name,
        posterUrl: httpsUrl(row.poster),
        description: text(row.description, 240) || null,
        year: releaseYearLabel(row),
      },
    ];
  });
}

export function addonRequestUrl(transportUrl: string, kind: "catalog" | "stream", type: string, id: string, search = "") {
  const parsed = new URL(transportUrl);
  const base = `${parsed.origin}${parsed.pathname.replace(/\/manifest\.json$/i, "").replace(/\/$/, "")}`;
  const extra = kind === "catalog" && search.trim() ? `/search=${encodeURIComponent(search.trim())}` : "";
  const url = new URL(`${base}/${kind}/${encodeURIComponent(type)}/${encodeURIComponent(id)}${extra}.json`);
  url.search = parsed.search;
  return url.toString();
}

async function readJson(url: string, timeoutMs: number) {
  const response = await safeGet(url, { timeoutMs });
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of capStream(response.stream, 2_000_000)) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += buffer.length;
    chunks.push(buffer);
  }
  if (total === 0) throw new Error("Stremio returned an empty response.");
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw new Error("Stremio returned an unreadable response.");
  }
}

export async function stremioRequest(method: "login" | "logout" | "addonCollectionGet", body: string) {
  const response = await fetch(`${API}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body,
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  const textBody = await response.text();
  if (!response.ok) throw new Error("Stremio didn't accept the request.");
  try {
    return JSON.parse(textBody) as unknown;
  } catch {
    throw new Error("Stremio returned an unreadable response.");
  }
}

export async function fetchAddonJson(url: string) {
  return readJson(url, 8000);
}

export function publicStremioError(error: unknown, secretText = "") {
  const message = sanitizeErrorMessage(error, "Stremio is unavailable.");
  if (!secretText) return message;
  return message.split(secretText).join("hidden");
}
