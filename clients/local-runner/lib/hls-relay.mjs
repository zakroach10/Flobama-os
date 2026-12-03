import { createServer } from "node:http";
import https from "node:https";
import http from "node:http";
import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";

export const FLIX_ENTRY_HOSTS = [
  "live.flixnest.app",
  "live2.flixnest.app",
  "live3.flixnest.app",
  "live4.flixnest.app",
  "live5.flixnest.app",
  "live6.flixnest.app",
];

const TOKEN_MS = 20 * 60 * 1000;
const MAX_PLAYLIST_BYTES = 2_000_000;
const MAX_SEGMENT_BYTES = 8_000_000;
let accountLockedUntil = 0;

function noteRelayLock(status, body, retryAfter) {
  let until = 0;
  try {
    const json = JSON.parse(body || "");
    const raw = Number(json.blocked_until);
    if (Number.isFinite(raw) && raw > 0) until = raw < 1e12 ? raw * 1000 : raw;
  } catch {
    until = 0;
  }
  if (!until) {
    const seconds = Number(retryAfter);
    const wait = status === 403 ? 11 * 60 : 60;
    until = Date.now() + (Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : wait * 1000);
  }
  if (until > accountLockedUntil) accountLockedUntil = until;
}

export function isLoopbackAddress(address) {
  if (!address) return false;
  const host = String(address).replace(/^::ffff:/, "");
  return host === "127.0.0.1" || host === "::1" || host === "localhost";
}

export function rewritePlaylist(body, playlistUrl, mapUrl) {
  return body
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith("#")) {
        return line.replace(/URI="([^"]*)"/gi, (full, uri) => {
          try {
            return `URI="${mapUrl(new URL(uri, playlistUrl).toString())}"`;
          } catch {
            return full;
          }
        });
      }
      try {
        return mapUrl(new URL(trimmed, playlistUrl).toString());
      } catch {
        return line;
      }
    })
    .join("\n");
}

export function createRelaySession() {
  const allowed = new Set(FLIX_ENTRY_HOSTS);
  const tokens = new Map();

  function issueToken() {
    const token = randomBytes(24).toString("base64url");
    tokens.set(token, Date.now() + TOKEN_MS);
    return token;
  }

  function tokenOk(token) {
    const exp = token ? tokens.get(token) : undefined;
    if (!exp) return false;
    if (exp < Date.now()) {
      tokens.delete(token);
      return false;
    }
    return true;
  }

  function allowHost(hostname) {
    const host = hostname.toLowerCase().replace(/\.$/, "");
    allowed.add(host);
  }

  function hostAllowed(hostname) {
    return allowed.has(hostname.toLowerCase().replace(/\.$/, ""));
  }

  return { issueToken, tokenOk, allowHost, hostAllowed };
}

function decodeTarget(value) {
  if (!value || value.length > 8000 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const padded = value.replace(/-/g, "+").replace(/_/g, "/");
    const pad = padded.length % 4 === 0 ? "" : "=".repeat(4 - (padded.length % 4));
    const text = Buffer.from(padded + pad, "base64").toString("utf8");
    const url = new URL(text);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function cors(res) {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-private-network", "true");
  res.setHeader("access-control-allow-methods", "GET, OPTIONS");
  res.setHeader("access-control-allow-headers", "*");
}

function fetchUpstream(target, redirectsLeft = 4) {
  return new Promise((resolve, reject) => {
    const url = new URL(target);
    const lib = url.protocol === "https:" ? https : http;
    const req = lib.get(url, { headers: { "user-agent": "FloBamaLiveRelay" } }, (response) => {
      const status = response.statusCode ?? 0;
      if (status >= 300 && status < 400 && response.headers.location && redirectsLeft > 0) {
        response.resume();
        const next = new URL(response.headers.location, url).toString();
        fetchUpstream(next, redirectsLeft - 1).then(resolve, reject);
        return;
      }
      if (status === 403 || status === 429) {
        const chunks = [];
        let size = 0;
        response.on("data", (chunk) => {
          size += chunk.length;
          if (size <= 2048) chunks.push(chunk);
        });
        response.on("end", () => {
          const error = new Error(`upstream ${status}`);
          error.status = status;
          error.body = Buffer.concat(chunks).subarray(0, 2048).toString("utf8");
          error.retryAfter = response.headers["retry-after"] ?? null;
          reject(error);
        });
        response.on("error", () => {
          const error = new Error(`upstream ${status}`);
          error.status = status;
          error.body = "";
          error.retryAfter = null;
          reject(error);
        });
        return;
      }
      if (status < 200 || status >= 300) {
        response.resume();
        reject(new Error(`upstream ${status}`));
        return;
      }
      resolve({ response, finalUrl: url.toString(), contentType: String(response.headers["content-type"] ?? "") });
    });
    req.setTimeout(12_000, () => {
      req.destroy();
      reject(new Error("upstream timeout"));
    });
    req.on("error", reject);
  });
}

export function createRelayHandler(session = createRelaySession()) {
  return async function handle(req, res) {
    cors(res);
    if (!isLoopbackAddress(req.socket?.remoteAddress)) {
      res.writeHead(403);
      res.end("loopback only");
      return;
    }
    const url = new URL(req.url || "/", "http://127.0.0.1");
    if ((req.method || "GET").toUpperCase() === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    if (url.pathname === "/live-tv/health") {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(JSON.stringify({ ok: true, token: session.issueToken() }));
      return;
    }
    if (url.pathname !== "/live-tv/hls") {
      return false;
    }
    if (!session.tokenOk(url.searchParams.get("token") ?? "")) {
      res.writeHead(401);
      res.end("relay token required");
      return;
    }
    const target = decodeTarget(url.searchParams.get("u") ?? "");
    if (!target) {
      res.writeHead(400);
      res.end("missing stream");
      return;
    }
    let host = "";
    try {
      host = new URL(target).hostname;
    } catch {
      res.writeHead(400);
      res.end("missing stream");
      return;
    }
    if (!session.hostAllowed(host)) {
      res.writeHead(400);
      res.end("host not in this channel chain");
      return;
    }
    if (Date.now() < accountLockedUntil) {
      const wait = Math.max(1, Math.ceil((accountLockedUntil - Date.now()) / 1000));
      res.writeHead(403, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "retry-after": String(wait),
        "access-control-expose-headers": "retry-after",
      });
      res.end(JSON.stringify({
        ok: false,
        error: "supporter_token_suspended",
        reason: "distinct_ip",
        blocked_until: Math.floor(accountLockedUntil / 1000),
        retry_after: wait,
      }));
      return;
    }
    try {
      const upstream = await fetchUpstream(target);
      session.allowHost(new URL(upstream.finalUrl).hostname);
      const token = url.searchParams.get("token") ?? "";
      const head = await readSome(upstream.response, 16);
      const playlist = /mpegurl|m3u8/i.test(upstream.contentType) || head.text.startsWith("#EXTM3U");
      if (playlist) {
        const rest = await readRest(upstream.response, head.bytes.length, MAX_PLAYLIST_BYTES);
        const body = Buffer.concat([head.bytes, rest]).toString("utf8");
        const rewritten = rewritePlaylist(body, upstream.finalUrl, (absolute) => {
          const nextHost = new URL(absolute).hostname;
          session.allowHost(nextHost);
          return relayUrl(token, absolute);
        });
        res.writeHead(200, {
          "content-type": "application/vnd.apple.mpegurl",
          "cache-control": "no-store",
        });
        res.end(rewritten);
        return;
      }
      res.writeHead(200, {
        "content-type": upstream.contentType || "application/octet-stream",
        "cache-control": "no-store",
      });
      res.write(head.bytes);
      let sent = head.bytes.length;
      upstream.response.on("data", (chunk) => {
        sent += chunk.length;
        if (sent > MAX_SEGMENT_BYTES) {
          upstream.response.destroy();
          res.destroy();
          return;
        }
        res.write(chunk);
      });
      upstream.response.on("end", () => res.end());
      upstream.response.on("error", () => res.destroy());
    } catch (error) {
      const status = Number(error?.status);
      if (status === 403 || status === 429) {
        noteRelayLock(status, error.body, error.retryAfter);
        const headers = {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
          "access-control-expose-headers": "retry-after",
        };
        if (error.retryAfter) headers["retry-after"] = String(error.retryAfter);
        res.writeHead(status, headers);
        res.end(error.body || JSON.stringify({ ok: false, error: "supporter_token_suspended", reason: "distinct_ip" }));
        return;
      }
      res.writeHead(502);
      res.end("relay fetch failed");
    }
  };
}

function relayUrl(token, absolute) {
  const encoded = Buffer.from(absolute, "utf8").toString("base64url");
  return `/live-tv/hls?token=${encodeURIComponent(token)}&u=${encoded}`;
}

function readSome(stream, max) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    const onData = (chunk) => {
      chunks.push(chunk);
      size += chunk.length;
      if (size >= max) cleanup();
    };
    const onEnd = () => cleanup();
    const onError = (error) => {
      stream.off("data", onData);
      reject(error);
    };
    function cleanup() {
      stream.pause();
      stream.off("data", onData);
      stream.off("end", onEnd);
      stream.off("error", onError);
      resolve({ bytes: Buffer.concat(chunks), text: Buffer.concat(chunks).toString("utf8") });
    }
    stream.on("data", onData);
    stream.on("end", onEnd);
    stream.on("error", onError);
  });
}

function readRest(stream, already, max) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = already;
    stream.on("data", (chunk) => {
      size += chunk.length;
      if (size > max) {
        stream.destroy();
        reject(new Error("playlist too large"));
        return;
      }
      chunks.push(chunk);
    });
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", reject);
    stream.resume();
  });
}

export function startStandaloneRelay(port = Number(process.env.FLOBAMA_LIVE_TV_RELAY_PORT || 4174)) {
  const handler = createRelayHandler();
  const server = createServer((req, res) => {
    void Promise.resolve(handler(req, res)).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end("relay failed");
    });
  });
  server.listen(port, "127.0.0.1");
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = startStandaloneRelay();
  server.on("listening", () => {
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 4174;
    console.log(`FloBama live relay on http://127.0.0.1:${port}/live-tv/health`);
  });
}
