import type { LiveState } from "@/lib/customer/types";

/** Mux's public HLS test stream. Used only when Mux credentials are not set. */
export const MUX_FIXTURE_PLAYBACK = "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8";

export type MuxEnv = {
  tokenId: string;
  tokenSecret: string;
  liveStreamId: string;
  playbackId: string;
  fixture: string;
  webhookSecret: string;
};

export function muxEnvFromProcess(env: NodeJS.ProcessEnv = process.env): MuxEnv {
  return {
    tokenId: env.MUX_TOKEN_ID?.trim() ?? "",
    tokenSecret: env.MUX_TOKEN_SECRET?.trim() ?? "",
    liveStreamId: env.MUX_LIVE_STREAM_ID?.trim() ?? "",
    playbackId: env.MUX_PLAYBACK_ID?.trim() ?? "",
    fixture: env.NODE_ENV === "production" || env.VERCEL_ENV === "production" ? "" : env.CUSTOMER_STREAM_FIXTURE?.trim() ?? "",
    webhookSecret: env.MUX_WEBHOOK_SECRET?.trim() ?? "",
  };
}

export function muxConfigured(env: MuxEnv): boolean {
  return Boolean(env.tokenId && env.tokenSecret && env.liveStreamId);
}

export function hlsFromPlaybackId(playbackId: string): string {
  return `https://stream.mux.com/${encodeURIComponent(playbackId)}.m3u8`;
}

export function thumbnailFromPlaybackId(playbackId: string): string {
  return `https://image.mux.com/${encodeURIComponent(playbackId)}/thumbnail.jpg?time=10`;
}

export function parsePlaybackId(input: string): string | null {
  const trimmed = input.trim();
  const fromUrl = trimmed.match(/stream\.mux\.com\/([A-Za-z0-9]+)/);
  const id = fromUrl?.[1] ?? trimmed;
  if (!/^[A-Za-z0-9]{8,120}$/.test(id)) return null;
  return id;
}

type MuxLiveResponse = {
  data?: {
    status?: string;
    playback_ids?: { id?: string; policy?: string }[];
  };
};

const OFFLINE = "The stage is quiet right now. Check the schedule for the next show.";

export type GuestStageConnection = "not_configured" | "test_preview" | "idle" | "disabled" | "live" | "unavailable" | "playback_not_public";
type GuestStageStatus = { state: LiveState; connection: GuestStageConnection };

const offline = (connection: GuestStageConnection, message = OFFLINE): GuestStageStatus => ({
  connection,
  state: { provider: "mux", live: false, playbackUrl: null, preview: false, message },
});

export async function inspectGuestStageStream(env: MuxEnv, fetchImpl: typeof fetch = fetch): Promise<GuestStageStatus> {
  if (!muxConfigured(env)) {
    if (env.fixture === "live") {
      return {
        connection: "test_preview",
        state: {
          provider: "mux", live: true, playbackUrl: MUX_FIXTURE_PLAYBACK, preview: true,
          message: "Test video. This is not the FloBama stage.",
        },
      };
    }
    return offline("not_configured");
  }

  try {
    const auth = Buffer.from(`${env.tokenId}:${env.tokenSecret}`).toString("base64");
    const response = await fetchImpl(
      `https://api.mux.com/video/v1/live-streams/${encodeURIComponent(env.liveStreamId)}`,
      {
        headers: { Authorization: `Basic ${auth}`, Accept: "application/json" },
        signal: AbortSignal.timeout(4_500), cache: "no-store", redirect: "error",
      },
    );
    if (!response.ok) return offline("unavailable", "Live video is unavailable right now.");

    const { data } = await response.json() as MuxLiveResponse;
    if (!data || !["active", "idle", "disabled"].includes(data.status ?? "")) {
      return offline("unavailable", "Live video is unavailable right now.");
    }

    // Never promote a signed playback ID, a replay asset or an unrelated stream
    // to the guest feed. An explicit playback ID must be on this live input.
    const publicIds = Array.isArray(data.playback_ids)
      ? data.playback_ids.flatMap((row) =>
        row?.policy === "public" && typeof row.id === "string" && /^[A-Za-z0-9]{8,120}$/.test(row.id) ? [row.id] : [])
      : [];
    const playbackId = env.playbackId ? publicIds.find((id) => id === env.playbackId) : publicIds[0];
    if (!playbackId) return offline("playback_not_public", "Live video is unavailable right now.");
    if (data.status === "disabled") return offline("disabled");
    if (data.status !== "active") return offline("idle");
    return {
      connection: "live",
      state: {
        provider: "mux", live: true, playbackUrl: hlsFromPlaybackId(playbackId), preview: false,
        message: "Live from the FloBama stage.",
      },
    };
  } catch {
    return offline("unavailable", "Live video is unavailable right now.");
  }
}

export async function getLiveState(env: MuxEnv, fetchImpl: typeof fetch = fetch): Promise<LiveState> {
  return (await inspectGuestStageStream(env, fetchImpl)).state;
}
