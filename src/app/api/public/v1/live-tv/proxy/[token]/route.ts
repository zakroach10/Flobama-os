import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { loadProxyGrant } from "@/lib/live-tv/admin-data";
import { decodeProxyTarget, liveTvProxyPath, rewriteHlsPlaylist, proxyHostAllowed } from "@/lib/live-tv/proxy-path";
import { sanitizeErrorMessage } from "@/lib/live-tv/secrets";
import { liveTvChannelParam, normalizeLiveTvToken, verifyLiveTvShareToken } from "@/lib/live-tv/share";
import { assessUrl, capStream, safeGet, SafeFetchError } from "@/lib/live-tv/ssrf";
import { createServiceRoleClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 15;

const PLAYLIST_CAP = 1_500_000;
const MEDIA_CAP = 6 * 1024 * 1024;

function sameResource(left: string, right: string) {
  try {
    const a = new URL(left);
    const b = new URL(right);
    return a.origin === b.origin && a.pathname === b.pathname && a.search === b.search;
  } catch {
    return false;
  }
}

async function bufferStream(stream: Readable, maxBytes: number) {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += buffer.length;
    if (total > maxBytes) throw new SafeFetchError("The file is larger than the size limit.", "size");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

export async function GET(request: Request, context: { params: Promise<{ token: string }> }) {
  const { token: rawToken } = await context.params;
  const token = normalizeLiveTvToken(rawToken);
  const verified = verifyLiveTvShareToken(token);
  if (!verified.ok) return NextResponse.json({ error: "Unknown display." }, { status: 404 });

  const requestUrl = new URL(request.url);
  const target = decodeProxyTarget(requestUrl.searchParams.get("u") ?? "");
  if (!target) return NextResponse.json({ error: "Missing stream." }, { status: 400 });
  const assessed = assessUrl(target);
  if (!assessed.ok) return NextResponse.json({ error: assessed.reason }, { status: 400 });

  const admin = createServiceRoleClient();
  if (!admin) return NextResponse.json({ error: "Live TV is not configured." }, { status: 503 });
  const grant = await loadProxyGrant(admin, verified.venueId, liveTvChannelParam(requestUrl.searchParams.get("channel")));
  if (!grant) return NextResponse.json({ error: "The proxy is off." }, { status: 404 });
  if (grant.blockedUrls.some((blocked) => sameResource(blocked, target))) {
    return NextResponse.json({ error: "That link cannot be proxied." }, { status: 403 });
  }
  if (!proxyHostAllowed(assessed.url.hostname, grant.streamHost, grant.allowlist)) {
    return NextResponse.json({ error: "That host is not allowed for this channel." }, { status: 403 });
  }

  try {
    const upstream = await safeGet(target, {
      timeoutMs: 8000,
      headers: grant.requestHeaders,
    });
    const head = await new Promise<Buffer>((resolve, reject) => {
      const timer = setTimeout(() => {
        upstream.stream.destroy();
        reject(new SafeFetchError("The link took too long to respond.", "timeout"));
      }, 8000);
      upstream.stream.once("data", (chunk: Buffer | string) => {
        clearTimeout(timer);
        upstream.stream.pause();
        resolve(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      upstream.stream.once("end", () => {
        clearTimeout(timer);
        resolve(Buffer.alloc(0));
      });
      upstream.stream.once("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
    const combined = Readable.from(
      (async function* () {
        yield head;
        yield* upstream.stream;
      })(),
    );
    const looksLikePlaylist =
      /mpegurl|m3u8/i.test(upstream.contentType) || head.subarray(0, 7).toString("utf8").startsWith("#EXTM3U");
    if (looksLikePlaylist) {
      const body = (await bufferStream(combined, PLAYLIST_CAP)).toString("utf8");
      const channelId = liveTvChannelParam(requestUrl.searchParams.get("channel"));
      const rewritten = rewriteHlsPlaylist(body, upstream.finalUrl, (absolute) => {
        let host = "";
        try {
          host = new URL(absolute).hostname;
        } catch {
          return absolute;
        }
        if (!proxyHostAllowed(host, grant.streamHost, grant.allowlist)) return absolute;
        return liveTvProxyPath(token, absolute, channelId);
      });
      return new NextResponse(rewritten, {
        headers: {
          "Content-Type": "application/vnd.apple.mpegurl",
          "Cache-Control": "no-store",
        },
      });
    }
    const web = Readable.toWeb(capStream(combined, MEDIA_CAP)) as ReadableStream;
    return new NextResponse(web, {
      headers: {
        "Content-Type": upstream.contentType || "application/octet-stream",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    const status = error instanceof SafeFetchError && error.code === "blocked" ? 400 : 502;
    return NextResponse.json({ error: sanitizeErrorMessage(error, "The stream could not be fetched.") }, { status });
  }
}
