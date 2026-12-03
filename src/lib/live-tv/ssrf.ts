import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";

const BLOCKED_HOSTS = new Set(["localhost", "localhost.localdomain", "metadata.google.internal", "metadata.internal"]);

export class SafeFetchError extends Error {
  constructor(
    message: string,
    readonly code: "blocked" | "http" | "timeout" | "size" | "network",
    readonly status: number | null = null,
    readonly retryAfter: string | null = null,
    readonly body: string | null = null,
  ) {
    super(message);
  }
}

export function isPrivateIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) {
    const parts = ip.split(".").map((part) => Number(part));
    const a = parts[0] ?? -1;
    const b = parts[1] ?? -1;
    const c = parts[2] ?? -1;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 192 && b === 0 && c === 2) return true;
    if (a === 198 && b === 51 && c === 100) return true;
    if (a === 203 && b === 0 && c === 113) return true;
    if (a >= 224) return true;
    return false;
  }
  if (family === 6) {
    const lower = ip.toLowerCase();
    if (lower === "::1" || lower === "::") return true;
    if (lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd")) return true;
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped?.[1]) return isPrivateIp(mapped[1]);
    return false;
  }
  return true;
}

export function assessUrl(raw: string): { ok: true; url: URL } | { ok: false; reason: string } {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: "The link is not a valid URL." };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, reason: "Only http and https links can be fetched." };
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (
    !host ||
    BLOCKED_HOSTS.has(host) ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return { ok: false, reason: "That link points at a blocked host." };
  }
  if (isIP(host) && isPrivateIp(host)) {
    return { ok: false, reason: "That link points at a private network address." };
  }
  return { ok: true, url };
}

async function pinAddress(hostname: string): Promise<{ address: string; family: 4 | 6 }> {
  const host = hostname.replace(/^\[|\]$/g, "");
  const literal = isIP(host);
  if (literal) {
    if (isPrivateIp(host)) throw new SafeFetchError("That link points at a private network address.", "blocked");
    return { address: host, family: literal === 6 ? 6 : 4 };
  }
  let records: { address: string; family: number }[] = [];
  try {
    records = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new SafeFetchError("The link's host could not be resolved.", "network");
  }
  if (records.length === 0 || records.some((record) => isPrivateIp(record.address))) {
    throw new SafeFetchError(
      records.length === 0 ? "The link's host could not be resolved." : "That link points at a private network address.",
      records.length === 0 ? "network" : "blocked",
    );
  }
  const first = records[0];
  if (!first) throw new SafeFetchError("The link's host could not be resolved.", "network");
  return { address: first.address, family: first.family === 6 ? 6 : 4 };
}

function requestOnce(
  url: URL,
  pinned: { address: string; family: 4 | 6 },
  timeoutMs: number,
  headers: Record<string, string>,
): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    const send = url.protocol === "https:" ? https.request : http.request;
    const req = send(
      url,
      {
        method: "GET",
        headers: {
          "user-agent": "FloBamaLiveTV/1.0",
          accept: "*/*",
          ...headers,
        },
        lookup: (_hostname, options, callback) => {
          const cb = typeof options === "function" ? options : callback;
          const all = typeof options === "object" && options !== null && "all" in options && Boolean(options.all);
          if (all) {
            cb(null, [{ address: pinned.address, family: pinned.family }]);
            return;
          }
          cb(null, pinned.address, pinned.family);
        },
        timeout: timeoutMs,
      },
      (response) => resolve(response),
    );
    req.on("timeout", () => {
      req.destroy();
      reject(new SafeFetchError("The link took too long to respond.", "timeout"));
    });
    req.on("error", () => {
      reject(new SafeFetchError("The link could not be reached.", "network"));
    });
    req.end();
  });
}

export async function safeGet(
  rawUrl: string,
  options: { timeoutMs: number; headers?: Record<string, string> },
): Promise<{ stream: Readable; finalUrl: string; status: number; contentType: string }> {
  let current = rawUrl;
  for (let hop = 0; hop <= 3; hop += 1) {
    const assessed = assessUrl(current);
    if (!assessed.ok) throw new SafeFetchError(assessed.reason, "blocked");
    const pinned = await pinAddress(assessed.url.hostname);
    const response = await requestOnce(assessed.url, pinned, options.timeoutMs, options.headers ?? {});
    const status = response.statusCode ?? 0;
    if (status >= 300 && status < 400) {
      const location = response.headers.location;
      response.resume();
      if (!location || hop === 3) throw new SafeFetchError("The link redirected too many times.", "http");
      current = new URL(location, assessed.url).toString();
      continue;
    }
    if (status < 200 || status >= 300) {
      const retryAfter = response.headers["retry-after"];
      const body = status === 403 || status === 429 ? await readErrorSnippet(response) : "";
      if (!body) response.resume();
      throw new SafeFetchError(
        `The link returned status ${status}.`,
        "http",
        status,
        typeof retryAfter === "string" ? retryAfter : null,
        body || null,
      );
    }
    return {
      stream: response,
      finalUrl: assessed.url.toString(),
      status,
      contentType: String(response.headers["content-type"] ?? ""),
    };
  }
  throw new SafeFetchError("The link redirected too many times.", "http");
}

async function readErrorSnippet(response: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of response) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      chunks.push(buffer);
      size += buffer.length;
      if (size >= 2048) {
        response.destroy();
        break;
      }
    }
  } catch {
    return Buffer.concat(chunks).subarray(0, 2048).toString("utf8");
  }
  return Buffer.concat(chunks).subarray(0, 2048).toString("utf8");
}

export function capStream(stream: Readable, maxBytes: number): Readable {
  let seen = 0;
  async function* generate() {
    try {
      for await (const chunk of stream) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
        seen += buffer.length;
        if (seen > maxBytes) {
          stream.destroy();
          throw new SafeFetchError("The file is larger than the size limit.", "size");
        }
        yield buffer;
      }
    } finally {
      stream.destroy();
    }
  }
  return Readable.from(generate());
}
