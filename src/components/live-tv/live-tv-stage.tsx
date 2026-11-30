"use client";

import { useEffect, useRef, useState } from "react";
import { FlobamaLogo } from "@/components/brand/flobama-logo";
import { LIVE_TV_HEIGHT, LIVE_TV_POLL_MS, LIVE_TV_WIDTH } from "@/lib/constants";
import { liveTvProxyPath } from "@/lib/live-tv/proxy-path";
import type { PublicLiveTvState } from "@/lib/live-tv/selection";
import type { LiveTvBackground } from "@/lib/live-tv/share";

export function LiveTvStage({
  initial,
  pollPath,
  background,
  forceMute,
  proxyToken,
  pinnedChannelId,
  lockDemo = false,
}: {
  initial: PublicLiveTvState;
  pollPath: string;
  background: LiveTvBackground;
  forceMute: boolean;
  proxyToken: string;
  pinnedChannelId: string | null;
  lockDemo?: boolean;
}) {
  const [scale, setScale] = useState(1);
  const [state, setState] = useState(initial);
  const [status, setStatus] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const stateRef = useRef(state);
  const channelKey = `${state.playing}:${state.channel?.id ?? ""}:${state.channel?.streamUrl ?? ""}`;
  const [statusKey, setStatusKey] = useState(channelKey);
  if (statusKey !== channelKey) {
    setStatusKey(channelKey);
    setStatus(null);
  }
  const overlay = state.channel ? status : standbyCopy(state);

  useEffect(() => {
    stateRef.current = state;
  });

  useEffect(() => {
    function fit() {
      const next = Math.min(window.innerWidth / LIVE_TV_WIDTH, window.innerHeight / LIVE_TV_HEIGHT);
      setScale(Number.isFinite(next) && next > 0 ? next : 1);
    }
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function pull() {
      try {
        const response = await fetch(pollPath, { cache: "no-store" });
        if (!response.ok) return;
        const body = (await response.json()) as { state?: PublicLiveTvState };
        if (!cancelled && body.state) setState(body.state);
      } catch {
        // The current picture stays up until the next poll.
      }
    }
    if (lockDemo) return;
    const id = window.setInterval(() => void pull(), LIVE_TV_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [lockDemo, pollPath]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const media = video;
    let destroyed = false;
    let hls: { destroy: () => void } | null = null;
    let retry = 0;
    let attempt = 0;
    let usingProxy = false;
    const channel = state.channel;

    function clearVideo() {
      window.clearTimeout(retry);
      hls?.destroy();
      hls = null;
      media.pause();
      media.removeAttribute("src");
      media.load();
    }

    if (!channel) {
      clearVideo();
      return clearVideo;
    }

    function schedule(message: string) {
      attempt += 1;
      setStatus(message);
      const delay = Math.min(15_000, 1000 * 2 ** Math.min(attempt - 1, 4));
      retry = window.setTimeout(() => {
        if (!destroyed) void start(usingProxy || (stateRef.current.proxyEnabled && attempt >= 2));
      }, delay);
    }

    async function start(useProxy: boolean) {
      if (destroyed || !video) return;
      usingProxy = useProxy;
      const current = stateRef.current.channel;
      if (!current) return;
      const direct = current.streamUrl;
      if (!useProxy && direct.startsWith("http:") && stateRef.current.proxyEnabled) {
        await start(true);
        return;
      }
      if (!useProxy && direct.startsWith("http:")) {
        setStatus("This stream is HTTP. Turn on the optional proxy, or use an HTTPS stream.");
        return;
      }
      const url = useProxy ? liveTvProxyPath(proxyToken, direct, pinnedChannelId) : direct;
      hls?.destroy();
      hls = null;
      const wantsHls = current.kind === "hls" || url.includes(".m3u8");
      if (wantsHls) {
        const { default: Hls } = await import("hls.js");
        if (destroyed) return;
        if (Hls.isSupported()) {
          const player = new Hls({ enableWorker: false, lowLatencyMode: true, backBufferLength: 30 });
          hls = player;
          player.loadSource(url);
          player.attachMedia(video);
          player.on(Hls.Events.MANIFEST_PARSED, () => {
            setStatus(null);
            void video.play().catch(() => schedule("Reconnecting…"));
          });
          player.on(Hls.Events.ERROR, (_event, data) => {
            if (!data.fatal) return;
            const detail = String(data.details ?? "");
            if (/key/i.test(detail)) {
              setStatus("This stream uses DRM, which this player cannot decode.");
              player.destroy();
              hls = null;
              return;
            }
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR && stateRef.current.proxyEnabled && !usingProxy) {
              player.destroy();
              hls = null;
              void start(true);
              return;
            }
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
              player.recoverMediaError();
              return;
            }
            schedule(attempt > 0 ? "Reconnecting…" : "Signal lost. Retrying.");
          });
          return;
        }
      }
      video.src = url;
      void video.play().then(() => setStatus(null)).catch(() => schedule("Reconnecting…"));
    }

    video.muted = forceMute || state.muted;
    video.volume = state.volume;
    void start(Boolean(state.channel?.mustProxy)).catch(() => schedule("Reconnecting…"));

    const onPlaying = () => {
      attempt = 0;
      setStatus(null);
    };
    const onError = () => schedule(attempt > 0 ? "Reconnecting…" : "Signal lost. Retrying.");
    video.addEventListener("playing", onPlaying);
    video.addEventListener("error", onError);
    let lastTime = -1;
    let stalled = 0;
    const watch = window.setInterval(() => {
      if (video.paused || video.readyState < 2) return;
      if (video.currentTime === lastTime) {
        stalled += 1;
        if (stalled >= 8) {
          stalled = 0;
          schedule("Reconnecting…");
        }
      } else {
        stalled = 0;
        lastTime = video.currentTime;
      }
    }, 1000);

    return () => {
      destroyed = true;
      window.clearInterval(watch);
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("error", onError);
      clearVideo();
    };
    // Volume and mute are applied below so a level change does not reload the stream.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.channel?.id, state.channel?.streamUrl, state.channel?.kind, state.playing, state.proxyEnabled, forceMute, pinnedChannelId, proxyToken]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = forceMute || state.muted;
    video.volume = state.volume;
  }, [forceMute, state.muted, state.volume]);

  const bug = state.showChannelBug && state.channel;

  return (
    <div
      className={`flex h-full w-full items-center justify-center overflow-hidden ${
        background === "transparent" ? "bg-transparent" : "bg-[#07090d]"
      }`}
    >
      <div
        className="relative origin-center shrink-0 overflow-hidden"
        style={{ width: LIVE_TV_WIDTH, height: LIVE_TV_HEIGHT, transform: `scale(${scale})` }}
      >
        {state.channel?.kind === "youtube" && state.channel.youtubeId ? (
          <iframe
            title={state.channel.name}
            src={`https://www.youtube.com/embed/${state.channel.youtubeId}?autoplay=1&rel=0`}
            className="pointer-events-none h-full w-full border-0"
            allow="autoplay; fullscreen"
          />
        ) : (
          <video
            ref={videoRef}
            className="pointer-events-none h-full w-full bg-black object-contain"
            autoPlay
            playsInline
            muted={forceMute || state.muted}
            controls={false}
            disablePictureInPicture
            controlsList="nodownload noplaybackrate nofullscreen noremoteplayback"
            src={state.channel?.kind === "file" ? state.channel.streamUrl : undefined}
          >
            {state.channel?.subtitles.map((cue) => (
              <track key={cue.href || cue.lang} kind="subtitles" src={cue.href} srcLang={cue.lang} label={cue.label} />
            ))}
          </video>
        )}
        {overlay ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-6 bg-[#07090d] px-16 text-center text-white">
            <FlobamaLogo className="w-[420px]" priority />
            <p className="text-5xl font-semibold tracking-tight">Live TV</p>
            <p className="max-w-3xl text-3xl text-white/80">{overlay}</p>
          </div>
        ) : null}
        {bug && state.channel ? (
          <div
            key={`${state.channel.id}:${state.channel.name}`}
            className="live-tv-bug pointer-events-none absolute bottom-16 left-16 max-w-[70%] rounded-2xl bg-black/70 px-8 py-5 text-white shadow-lg"
          >
            <p className="text-4xl font-semibold">{state.channel.name}</p>
            {state.channel.nowTitle ? <p className="mt-2 text-2xl">Now · {state.channel.nowTitle}</p> : null}
            {state.channel.nextTitle ? (
              <p className="mt-1 text-xl text-white/80">Next · {state.channel.nextTitle}</p>
            ) : null}
          </div>
        ) : null}
      </div>
      <style>{`
        video::-webkit-media-controls { display: none !important; }
        .live-tv-bug { animation: live-tv-bug 6.5s ease forwards; }
        @keyframes live-tv-bug {
          0%, 72% { opacity: 1; }
          100% { opacity: 0; }
        }
      `}</style>
    </div>
  );
}

function standbyCopy(state: PublicLiveTvState) {
  if (!state.playing) return "Standing by.";
  return "That channel is not on this venue.";
}
