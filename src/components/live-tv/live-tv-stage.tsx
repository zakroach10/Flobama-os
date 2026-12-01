"use client";

import { useEffect, useRef, useState } from "react";
import { FlobamaLogo } from "@/components/brand/flobama-logo";
import { LIVE_TV_HEIGHT, LIVE_TV_POLL_MS, LIVE_TV_WIDTH } from "@/lib/constants";
import { assessBrowserPlayback, classifyHlsFailure, nextPlaybackStep, playbackIssueCopy } from "@/lib/live-tv/playback";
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
  preview,
}: {
  initial: PublicLiveTvState;
  pollPath: string;
  background: LiveTvBackground;
  forceMute: boolean;
  proxyToken: string;
  pinnedChannelId: string | null;
  lockDemo?: boolean;
  preview?: "standby" | "on-air";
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
    setStatus(state.channel ? "Standing by." : null);
  }
  const overlay = preview === "standby" ? "Standing by." : preview === "on-air" ? null : state.channel ? status : standbyCopy(state);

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
    if (lockDemo || preview) return;
    const id = window.setInterval(() => void pull(), LIVE_TV_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [lockDemo, pollPath, preview]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || preview) return;
    const media = video;
    let destroyed = false;
    let hls: { destroy: () => void; startLoad: () => void; recoverMediaError: () => void } | null = null;
    let retry = 0;
    let strikes = 0;
    let usingProxy = false;
    let sourceIndex = 0;
    const channel = state.channel;
    const sources = channel ? [channel.streamUrl, ...(channel.fallbackUrls ?? [])].filter((url) => url.length > 0) : [];

    function clearVideo() {
      window.clearTimeout(retry);
      hls?.destroy();
      hls = null;
      media.pause();
      media.removeAttribute("src");
      media.load();
    }

    if (!channel || sources.length === 0) {
      clearVideo();
      return clearVideo;
    }
    const active = channel;

    function showIssue(code: "mixed-content" | "drm" | "unsupported" | "codec" | "cors") {
      const issue = playbackIssueCopy(code);
      setStatus(issue ? `${issue.message} ${issue.suggestion}` : "This stream cannot play in the browser.");
    }

    function failOver(failure: Parameters<typeof nextPlaybackStep>[0]["failure"]) {
      const step = nextPlaybackStep({
        failure,
        strikes,
        sourceIndex,
        sourceCount: sources.length,
        proxyEnabled: stateRef.current.proxyEnabled,
        usingProxy,
      });
      strikes += 1;
      if (step.action === "fail") {
        if (failure === "drm" || failure === "codec" || failure === "cors") showIssue(failure);
        else setStatus(step.suggestion ? `${step.message} ${step.suggestion}` : step.message);
        return;
      }
      if (step.action === "next-source") {
        sourceIndex += 1;
        strikes = 0;
        setStatus("Standing by.");
        void start(false);
        return;
      }
      if (step.action === "proxy") {
        strikes = 0;
        void start(true);
        return;
      }
      if (step.action === "start-load" && hls) {
        hls.startLoad();
        return;
      }
      if (step.action === "recover-media" && hls) {
        hls.recoverMediaError();
        return;
      }
      setStatus(step.message);
      const delay = Math.min(15_000, 1000 * 2 ** Math.min(strikes, 4));
      retry = window.setTimeout(() => {
        if (!destroyed) void start(usingProxy);
      }, delay);
    }

    async function start(useProxy: boolean) {
      if (destroyed || !video) return;
      const direct = sources[sourceIndex];
      if (!direct) return;
      const code = assessBrowserPlayback(direct);
      if (code === "drm" || code === "unsupported") {
        if (sourceIndex + 1 < sources.length) {
          sourceIndex += 1;
          setStatus("Standing by.");
          await start(false);
          return;
        }
        showIssue(code);
        return;
      }
      if (code === "mixed-content" && !useProxy) {
        if (stateRef.current.proxyEnabled) {
          await start(true);
          return;
        }
        if (sourceIndex + 1 < sources.length) {
          sourceIndex += 1;
          setStatus("Standing by.");
          await start(false);
          return;
        }
        showIssue("mixed-content");
        return;
      }
      usingProxy = useProxy;
      const url = useProxy ? liveTvProxyPath(proxyToken, direct, pinnedChannelId) : direct;
      hls?.destroy();
      hls = null;
      setStatus("Standing by.");
      const wantsHls = active.kind === "hls" || url.includes(".m3u8") || url.includes("/proxy/");
      if (wantsHls && active.kind !== "file") {
        const { default: Hls } = await import("hls.js");
        if (destroyed) return;
        if (Hls.isSupported()) {
          const player = new Hls({
            enableWorker: false,
            lowLatencyMode: false,
            backBufferLength: 30,
            liveSyncDurationCount: 3,
            manifestLoadingMaxRetry: 2,
            fragLoadingMaxRetry: 4,
          });
          hls = player;
          player.loadSource(url);
          player.attachMedia(video);
          player.on(Hls.Events.MANIFEST_PARSED, () => {
            strikes = 0;
            void video.play().catch(() => failOver("network"));
          });
          player.on(Hls.Events.ERROR, (_event, data) => {
            if (!data.fatal) return;
            const failure = classifyHlsFailure(String(data.details ?? ""), data.response?.code ?? null);
            if (failure === "drm" || failure === "codec") {
              player.destroy();
              hls = null;
            }
            failOver(failure);
          });
          return;
        }
      }
      video.src = url;
      void video.play().then(() => setStatus(null)).catch(() => failOver("network"));
    }

    video.muted = forceMute || state.muted;
    video.volume = state.volume;
    void start(Boolean(active.mustProxy)).catch(() => failOver("network"));

    const onPlaying = () => {
      strikes = 0;
      setStatus(null);
    };
    const onError = () => failOver("network");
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
          failOver("stall");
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
  }, [preview, state.channel?.id, state.channel?.streamUrl, state.channel?.fallbackUrls?.join("|"), state.channel?.kind, state.playing, state.proxyEnabled, forceMute, pinnedChannelId, proxyToken]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = forceMute || state.muted;
    video.volume = state.volume;
  }, [forceMute, state.muted, state.volume]);

  const bug = state.showChannelBug && state.channel;

  return (
    <div
      className={
        preview
          ? "relative h-[540px] w-[960px] overflow-hidden bg-[#07090d]"
          : `flex h-full w-full items-center justify-center overflow-hidden ${
              background === "transparent" ? "bg-transparent" : "bg-[#07090d]"
            }`
      }
    >
      <div
        className={`relative shrink-0 overflow-hidden ${preview ? "origin-top-left" : "origin-center"}`}
        style={{
          width: LIVE_TV_WIDTH,
          height: LIVE_TV_HEIGHT,
          transform: `scale(${preview ? 0.5 : scale})`,
        }}
      >
        {preview === "on-air" ? (
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,#1e3a8a,#07090d_70%)]" />
        ) : null}
        {state.channel?.kind === "youtube" && state.channel.youtubeId && !preview ? (
          <iframe
            title={state.channel.name}
            src={`https://www.youtube.com/embed/${state.channel.youtubeId}?autoplay=1&rel=0`}
            className="pointer-events-none h-full w-full border-0"
            allow="autoplay; fullscreen"
          />
        ) : (
          <video
            ref={videoRef}
            className={`pointer-events-none h-full w-full bg-black object-contain ${preview ? "hidden" : ""}`}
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
