import { createHmac, timingSafeEqual } from "node:crypto";
import { LIVE_TV_FPS, LIVE_TV_HEIGHT, LIVE_TV_WIDTH } from "@/lib/constants";
import { getCronSecret, getServiceRoleKey } from "@/lib/env";
import { joinPublicUrl } from "@/lib/public/urls";

const TOKEN_VERSION = 1;
const TOKEN_KIND = "live-tv";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type LiveTvBackground = "solid" | "transparent";

type SharePayload = {
  v: number;
  kind: string;
  venueId: string;
};

function signingSecret(): string | null {
  return getCronSecret() || getServiceRoleKey();
}

function signBody(body: string, secret: string) {
  return createHmac("sha256", secret).update(`flobama-live-tv:v1:${body}`).digest("base64url");
}

export function issueLiveTvShareToken(venueId: string): string | null {
  const secret = signingSecret();
  if (!secret || !UUID_RE.test(venueId)) return null;
  const body = Buffer.from(
    JSON.stringify({ v: TOKEN_VERSION, kind: TOKEN_KIND, venueId } satisfies SharePayload),
    "utf8",
  ).toString("base64url");
  return `${body}~${signBody(body, secret)}`;
}

export function normalizeLiveTvToken(token: string) {
  try {
    return decodeURIComponent(token);
  } catch {
    return token;
  }
}

export function verifyLiveTvShareToken(token: string | null | undefined): { ok: true; venueId: string } | { ok: false } {
  const secret = signingSecret();
  if (!secret || !token || typeof token !== "string") return { ok: false };
  const normalized = normalizeLiveTvToken(token.trim());
  const splitAt = normalized.lastIndexOf("~");
  if (splitAt <= 0 || splitAt === normalized.length - 1) return { ok: false };
  const body = normalized.slice(0, splitAt);
  const signature = normalized.slice(splitAt + 1);
  if (!/^[A-Za-z0-9_-]+$/.test(body) || !/^[A-Za-z0-9_-]+$/.test(signature)) return { ok: false };

  const expected = signBody(body, secret);
  const left = Buffer.from(signature);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return { ok: false };

  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SharePayload;
    if (parsed?.v !== TOKEN_VERSION || parsed.kind !== TOKEN_KIND || !UUID_RE.test(parsed.venueId ?? "")) {
      return { ok: false };
    }
    return { ok: true, venueId: parsed.venueId };
  } catch {
    return { ok: false };
  }
}

export function liveTvBackground(value: string | null | undefined): LiveTvBackground {
  return value === "transparent" ? "transparent" : "solid";
}

export function liveTvChannelParam(value: string | null | undefined): string | null {
  if (!value || !UUID_RE.test(value)) return null;
  return value;
}

export function liveTvPath(
  token: string,
  options: { background?: LiveTvBackground; mute?: boolean; channelId?: string | null } = {},
) {
  const params = new URLSearchParams({ bg: options.background ?? "solid" });
  if (options.mute) params.set("mute", "1");
  if (options.channelId && UUID_RE.test(options.channelId)) params.set("channel", options.channelId);
  return `/display/tv/${token}?${params.toString()}`;
}

export function liveTvPollPath(token: string, channelId?: string | null) {
  const params = new URLSearchParams();
  if (channelId && UUID_RE.test(channelId)) params.set("channel", channelId);
  const query = params.toString();
  const path = `/api/public/v1/live-tv/${encodeURIComponent(token)}`;
  return query ? `${path}?${query}` : path;
}

export function liveTvShareUrl(
  origin: string,
  venueId: string,
  options: { background?: LiveTvBackground; mute?: boolean; channelId?: string | null } = {},
): string | null {
  const token = issueLiveTvShareToken(venueId);
  if (!token) return null;
  return joinPublicUrl(origin, liveTvPath(token, options));
}

export const LIVE_TV_OBS_SETTINGS = {
  width: LIVE_TV_WIDTH,
  height: LIVE_TV_HEIGHT,
  fps: LIVE_TV_FPS,
} as const;
