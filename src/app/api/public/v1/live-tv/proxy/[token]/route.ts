import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { loadProxyGrant } from "@/lib/live-tv/admin-data";
import { decodeProxyTarget, liveTvProxyPath, rewriteHlsPlaylist, proxyHostAllowed } from "@/lib/live-tv/proxy-path";
import { signedProxyPath, verifyProxyTarget } from "@/lib/live-tv/proxy-sign";
import { parseRetryAfterMs } from "@/lib/live-tv/backoff";
import { isFlixLiveHost } from "@/lib/live-tv/flix";
import { sanitizeErrorMessage } from "@/lib/live-tv/secrets";
import { liveTvChannelParam, normalizeLiveTvToken, verifyLiveTvShareToken } from "@/lib/live-tv/share";
import { assessUrl, capStream, safeGet, SafeFetchError } from "@/lib/live-tv/ssrf";
import { createServiceRoleClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 15;

const PLAYLIST_CAP = 1_500_000;
const MEDIA_CAP = 6 * 1024 * 1024;

async function matchesPlayingStream(
  admin: NonNullable<ReturnType<typeof createServiceRoleClient>>,
  venueId: string,
  channelId: string | null,
  target: string,
) {
  const settings = await admin
    .from("live_tv_settings" as never)
    .select("playing, selected_channel_id, external_stream_url")
    .eq("venue_id", venueId)
    .maybeSingle();
  const row = settings.data as { playing?: boolean; selected_channel_id?: string | null; external_stream_url?: string | null } | null;
  if (!row?.playing) return false;
  if (row.external_stream_url && sameResource(row.external_stream_url, target)) return true;
  const id = channelId ?? row.selected_channel_id ?? null;
  if (!id) return false;
  const channel = await admin
    .from("live_tv_channels" as never)
    .select("stream_url")
    .eq("id", id)
    .eq("venue_id", venueId)
    .maybeSingle();
  const stream = (channel.data as { stream_url?: string } | null)?.stream_url ?? "";
  return Boolean(stream) && sameResource(stream, target);
}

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
  if (isFlixLiveHost(target)) {
    return NextResponse.json(
      { error: "Flix streams play from the venue. This server does not fetch them." },
      { status: 409 },
    );
  }

  const admin = createServiceRoleClient();
  if (!admin) return NextResponse.json({ error: "Live TV is not configured." }, { status: 503 });
  const channelId = liveTvChannelParam(requestUrl.searchParams.get("channel"));
  const exp = Number(requestUrl.searchParams.get("exp"));
  const sig = requestUrl.searchParams.get("sig") ?? "";
  const signed = verifyProxyTarget(target, exp, sig);
  const grant = await loadProxyGrant(admin, verified.venueId, channelId);
  const autoRoot = signed ? false : await matchesPlayingStream(admin, verified.venueId, channelId, target);
  if (!signed && !grant && !autoRoot) return NextResponse.json({ error: "The proxy is off." }, { status: 404 });
  if (grant && !signed && grant.blockedUrls.some((blocked) => sameResource(blocked, target))) {
    return NextResponse.json({ error: "That link cannot be proxied." }, { status: 403 });
  }
  if (grant && !signed && !autoRoot && !proxyHostAllowed(assessed.url.hostname, grant.streamHost, grant.allowlist)) {
    return NextResponse.json({ error: "That host is not allowed for this channel." }, { status: 403 });
  }

  try {
    const upstream = await safeGet(target, {
      timeoutMs: 8000,
      headers: grant?.requestHeaders ?? {},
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
      const rewritten = rewriteHlsPlaylist(body, upstream.finalUrl, (absolute) => {
        if (signed || autoRoot || !grant) return signedProxyPath(token, absolute, channelId);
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
    if (error instanceof SafeFetchError && error.status === 429) {
      const wait = Math.max(1, Math.ceil((parseRetryAfterMs(error.retryAfter) ?? 5_000) / 1000));
      return NextResponse.json(
        { error: "The stream host asked us to slow down." },
        { status: 429, headers: { "retry-after": String(wait) } },
      );
    }
    const status = error instanceof SafeFetchError && error.code === "blocked" ? 400 : 502;
    return NextResponse.json({ error: sanitizeErrorMessage(error, "The stream could not be fetched.") }, { status });
  }
}
