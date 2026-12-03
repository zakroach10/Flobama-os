import type { PlaybackCode } from "@/lib/live-tv/lineup";

export type { PlaybackCode };

const DRM = /widevine|playready|fairplay|clearkey|skd:|\bdrm\b/;
const CODEC = /hevc|h\.?265|\bac3\b|eac3|\bav1\b/;

/** What the OBS browser can play before it tries the URL. No URL is included in the copy. */
export function assessBrowserPlayback(streamUrl: string): PlaybackCode | null {
  let url: URL;
  try {
    url = new URL(streamUrl);
  } catch {
    return "unsupported";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "unsupported";
  const hay = `${url.pathname} ${url.search}`.toLowerCase();
  if (DRM.test(hay)) return "drm";
  if (url.protocol === "http:") return "mixed-content";
  if (hay.includes(".mpd") || hay.includes("format=dash") || hay.includes("/dash/")) return "unsupported";
  const path = url.pathname.toLowerCase();
  if (path.endsWith(".ts") && !hay.includes(".m3u8")) return "unsupported";
  if (CODEC.test(hay)) return "codec";
  return null;
}

export function playbackIssueCopy(code: string | null | undefined): { message: string; suggestion: string } | null {
  if (code === "mixed-content") {
    return {
      message: "This stream is HTTP, and the wall page is HTTPS, so the browser blocks it.",
      suggestion: "Start the local relay on the OBS computer, or leave the wall on the automatic server proxy. The proxy counts as another Flix-Streams location.",
    };
  }
  if (code === "drm") {
    return {
      message: "This stream uses DRM, which this browser cannot decode.",
      suggestion: "Pick another channel. Widevine, FairPlay, and PlayReady will not play on the wall.",
    };
  }
  if (code === "unsupported") {
    return {
      message: "This browser cannot open this stream.",
      suggestion: "Use an HLS playlist (.m3u8). MPEG-TS, DASH, RTMP, and UDP addresses will not play here.",
    };
  }
  if (code === "codec") {
    return {
      message: "This stream may use a codec the browser cannot decode, such as HEVC or AC3.",
      suggestion: "If the picture never starts, pick another channel. An FHD H.264 stream is the one the wall can play.",
    };
  }
  if (code === "cors") {
    return {
      message: "The stream host refused the browser (CORS).",
      suggestion: "The wall will try another source for this channel. If every source fails, turn on the optional proxy in Live TV setup. That proxy counts as another Flix-Streams location.",
    };
  }
  return null;
}

export type PlaybackFailure = "network" | "media" | "drm" | "codec" | "cors" | "stall" | "mixed-content" | "unsupported" | "rate-limit" | "lockout";
export type LiveDelivery = "direct" | "relay" | "proxy";

export function playbackDeliveryLabel(code: string | null | undefined): "Needs relay" | "Proxied" | null {
  if (code === "proxied") return "Proxied";
  if (code === "mixed-content") return "Needs relay";
  return null;
}

export function channelUnavailable(code: string): string {
  const issue = playbackIssueCopy(code);
  return `Channel unavailable: ${issue?.message ?? "The channel did not start."}`;
}

/**
 * Direct playback first. HTTP segments go to the loopback relay, then the server proxy.
 * A terminal failure stays on screen instead of being replaced by the idle standby line.
 */
export function chooseRecovery(input: {
  failure: PlaybackFailure;
  delivery: LiveDelivery;
  relayUp: boolean;
  sourceIndex: number;
  sourceCount: number;
  /** Flix streams stay on the venue. The server must not fetch them. */
  serverProxy?: boolean;
}): { action: "relay" | "proxy" | "next-source" | "retry" | "wait" | "fail"; label: string } {
  const mixed = input.failure === "mixed-content";
  if (input.failure === "lockout") {
    return { action: "wait", label: "Flix suspended this account, retrying at HH:MM" };
  }
  if (input.failure === "rate-limit") {
    return { action: "wait", label: "Flix is rate limiting this channel, retrying in 1s" };
  }
  if (input.failure === "drm" || input.failure === "codec" || input.failure === "unsupported") {
    if (input.sourceIndex + 1 < input.sourceCount) return { action: "next-source", label: "Trying another source." };
    return { action: "fail", label: channelUnavailable(input.failure) };
  }
  if (mixed && input.delivery === "direct" && input.relayUp) {
    return { action: "relay", label: "Playing through the local relay." };
  }
  if (mixed && input.delivery !== "proxy" && input.serverProxy !== false) {
    return { action: "proxy", label: "Proxied. This uses server bandwidth and counts as another location." };
  }
  if (mixed && input.serverProxy === false) {
    return { action: "fail", label: "Start the local relay on this computer. The server will not fetch this stream." };
  }
  if (input.sourceIndex + 1 < input.sourceCount) return { action: "next-source", label: "Trying another source." };
  if (mixed) return { action: "fail", label: channelUnavailable("mixed-content") };
  if (input.failure === "cors") return { action: "fail", label: channelUnavailable("cors") };
  return { action: "retry", label: "Reconnecting." };
}
export type RecoveryAction = "start-load" | "recover-media" | "restart" | "next-source" | "proxy" | "fail";

/**
 * hls.js recovery, then another provider source, then a visible error.
 * The optional proxy is used only when it is already switched on.
 */
export function nextPlaybackStep(input: {
  failure: PlaybackFailure;
  strikes: number;
  sourceIndex: number;
  sourceCount: number;
  proxyEnabled: boolean;
  usingProxy: boolean;
}): { action: RecoveryAction; message: string; suggestion: string } {
  const issue =
    input.failure === "drm" || input.failure === "codec" || input.failure === "cors"
      ? playbackIssueCopy(input.failure)
      : null;
  const hasNext = input.sourceIndex + 1 < input.sourceCount;
  if (input.failure === "drm") {
    if (hasNext) return { action: "next-source", message: "Trying another source.", suggestion: issue?.suggestion ?? "" };
    return { action: "fail", message: issue?.message ?? "This stream uses DRM.", suggestion: issue?.suggestion ?? "" };
  }
  if (input.failure === "codec" && input.strikes >= 1) {
    if (hasNext) return { action: "next-source", message: "Trying another source.", suggestion: issue?.suggestion ?? "" };
    return { action: "fail", message: issue?.message ?? "This codec is not supported.", suggestion: issue?.suggestion ?? "" };
  }
  if ((input.failure === "cors" || input.failure === "network") && input.proxyEnabled && !input.usingProxy) {
    return {
      action: "proxy",
      message: "Reconnecting through the optional proxy.",
      suggestion: "The proxy counts as another Flix-Streams location.",
    };
  }
  if (input.failure === "cors") {
    if (hasNext) return { action: "next-source", message: "Trying another source.", suggestion: issue?.suggestion ?? "" };
    return { action: "fail", message: issue?.message ?? "The browser blocked this stream.", suggestion: issue?.suggestion ?? "" };
  }
  if (input.failure === "media" && input.strikes <= 1) {
    return { action: "recover-media", message: "Reconnecting.", suggestion: "" };
  }
  if ((input.failure === "network" || input.failure === "stall") && input.strikes <= 1) {
    return { action: "start-load", message: "Reconnecting.", suggestion: "" };
  }
  if ((input.failure === "network" || input.failure === "stall" || input.failure === "media") && input.strikes === 2) {
    return { action: "restart", message: "Reconnecting.", suggestion: "" };
  }
  if (hasNext) return { action: "next-source", message: "Trying another source.", suggestion: "" };
  return {
    action: "restart",
    message: "Signal lost. Retrying.",
    suggestion: "If this continues, pick another channel.",
  };
}

export function classifyHlsFailure(details: string, responseCode: number | null, resourceUrl?: string | null): PlaybackFailure {
  const text = details.toLowerCase();
  if (responseCode === 403) return "lockout";
  if (responseCode === 429 || (responseCode != null && responseCode >= 500)) return "rate-limit";
  if (resourceUrl?.startsWith("http:") || text.includes("mixed content") || text.includes("mixed-content")) return "mixed-content";
  if (/keysystem|drm|encrypted/.test(text)) return "drm";
  if (/codec|bufferaddcodec|manifestincompatible/.test(text)) return "codec";
  if (responseCode === 0 || text.includes("cors")) return "cors";
  return "network";
}
