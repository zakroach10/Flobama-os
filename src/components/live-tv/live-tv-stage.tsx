"use client";

import { useEffect, useRef, useState } from "react";
import { FlobamaLogo } from "@/components/brand/flobama-logo";
import { rateLimitStatus, retryDelayMs } from "@/lib/live-tv/backoff";
import { isFlixLiveHost } from "@/lib/live-tv/flix";
import { decideFlixLockout, lockoutStatus, publicLockDetail } from "@/lib/live-tv/lockout";
import { LIVE_TV_HEIGHT, LIVE_TV_POLL_MS, LIVE_TV_WIDTH } from "@/lib/constants";
import { assessBrowserPlayback, channelUnavailable, chooseRecovery, classifyHlsFailure, type LiveDelivery, type PlaybackFailure } from "@/lib/live-tv/playback";
import { liveTvProxyPath } from "@/lib/live-tv/proxy-path";
import { detectLiveTvRelay, relayHlsUrl } from "@/lib/live-tv/relay-client";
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
    setStatus(state.playing && state.channel ? "Connecting…" : null);
  }
  const idleCopy = preview === "standby" ? "Standing by." : preview === "on-air" ? null : !state.playing || !state.channel ? standbyCopy(state) : null;
  const chip = idleCopy || preview ? null : status;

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
    let lockStrikes = 0;
    let lockUntil = 0;
    let waiting = false;
    let forbiddenText: string | null = null;
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    let delivery: LiveDelivery = "direct";
    let sourceIndex = 0;
    const relayRef = { current: null as { origin: string; token: string } | null };
    const reported = new Set<string>();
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

    function report(code: "mixed-content" | "proxied" | "drm" | "unsupported" | "codec" | "cors") {
      const key = `${active.id}:${code}`;
      if (reported.has(key) || active.id === "external") return;
      reported.add(key);
      void fetch(`/api/public/v1/live-tv/${encodeURIComponent(proxyToken)}/status`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ channelId: active.id, code }),
      }).catch(() => undefined);
    }

    function hold(untilMs: number) {
      lockUntil = Math.max(lockUntil, untilMs);
      waiting = true;
      window.clearTimeout(retry);
      hls?.destroy();
      hls = null;
      setStatus(lockoutStatus(lockUntil, timeZone));
      const delay = Math.max(1000, lockUntil - Date.now());
      retry = window.setTimeout(() => {
        waiting = false;
        if (!destroyed) void start();
      }, delay);
    }

    function reportLock(detail: string | null) {
      if (reported.has("lock")) return;
      reported.add("lock");
      void fetch(`/api/public/v1/live-tv/${encodeURIComponent(proxyToken)}/status`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ lockout: true, detail: publicLockDetail(detail) }),
      })
        .then(async (response) => {
          const payload = (await response.json()) as { until?: string };
          const until = Date.parse(payload.until ?? "");
          if (!destroyed && Number.isFinite(until) && until > lockUntil) hold(until);
        })
        .catch(() => undefined);
    }

    function failOver(failure: PlaybackFailure, detail: string | null = null) {
      if (waiting) return;
      if (failure === "lockout") {
        const decision = decideFlixLockout({
          now: Date.now(),
          bodyText: detail,
          retryAfterHeader: null,
          previousStrikes: lockStrikes,
          headerReadable: false,
        });
        lockStrikes = decision.strikes;
        reportLock(detail);
        hold(decision.untilMs);
        return;
      }
      if (failure === "rate-limit") {
        const delay = retryDelayMs(strikes, null);
        strikes += 1;
        waiting = true;
        hls?.destroy();
        hls = null;
        setStatus(rateLimitStatus(delay / 1000));
        retry = window.setTimeout(() => {
          waiting = false;
          if (!destroyed) void start();
        }, delay);
        return;
      }
      const step = chooseRecovery({
        failure,
        delivery,
        relayUp: Boolean(relayRef.current),
        sourceIndex,
        sourceCount: sources.length,
        serverProxy: !isFlixLiveHost(sources[sourceIndex] ?? ""),
      });
      strikes += 1;
      setStatus(step.label);
      if (step.action === "fail") {
        if (failure === "mixed-content" || failure === "drm" || failure === "codec" || failure === "cors" || failure === "unsupported") {
          report(failure);
        }
        setStatus(step.label.startsWith("Channel unavailable") ? step.label : channelUnavailable(failure));
        return;
      }
      if (step.action === "next-source") {
        sourceIndex += 1;
        delivery = "direct";
        void start();
        return;
      }
      if (step.action === "relay") {
        delivery = "relay";
        void start();
        return;
      }
      if (step.action === "proxy") {
        delivery = "proxy";
        void start();
        return;
      }
      if (hls && failure === "media" && strikes === 1) {
        hls.recoverMediaError();
        return;
      }
      const delay = retryDelayMs(strikes, null);
      waiting = true;
      hls?.destroy();
      hls = null;
      retry = window.setTimeout(() => {
        waiting = false;
        if (!destroyed) void start();
      }, delay);
    }

    async function start() {
      if (destroyed || !video) return;
      const serverUntil = Date.parse(stateRef.current.flixLockedUntil ?? "");
      const until = Math.max(lockUntil, Number.isFinite(serverUntil) ? serverUntil : 0);
      if (until > Date.now()) {
        hold(until);
        return;
      }
      const direct = sources[sourceIndex];
      if (!direct) return;
      if (!relayRef.current) relayRef.current = await detectLiveTvRelay();
      const code = assessBrowserPlayback(direct);
      if ((code === "drm" || code === "unsupported" || code === "mixed-content") && delivery === "direct") {
        failOver(code);
        return;
      }
      const relay = relayRef.current;
      const url = delivery === "relay" && relay
        ? relayHlsUrl(relay.origin, relay.token, direct)
        : delivery === "proxy"
          ? liveTvProxyPath(proxyToken, direct, pinnedChannelId)
          : direct;
      hls?.destroy();
      hls = null;
      if (delivery === "direct") setStatus("Connecting…");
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
            manifestLoadingMaxRetry: 0,
            levelLoadingMaxRetry: 0,
            fragLoadingMaxRetry: 0,
            xhrSetup: (xhr) => {
              xhr.addEventListener("loadend", () => {
                if (xhr.status !== 403) return;
                const text = typeof xhr.responseText === "string" ? xhr.responseText : "";
                forbiddenText = text.includes("{") ? text.slice(0, 800) : null;
              });
            },
          });
          hls = player;
          player.loadSource(url);
          player.attachMedia(video);
          player.on(Hls.Events.MANIFEST_PARSED, () => {
            strikes = 0;
            if (delivery === "relay") report("mixed-content");
            if (delivery === "proxy") report("proxied");
            if (delivery === "direct") setStatus(null);
            void video.play().catch(() => failOver("network"));
          });
          player.on(Hls.Events.ERROR, (_event, data) => {
            if (!data.fatal) return;
            const fragUrl = typeof data.frag?.url === "string" ? data.frag.url : null;
            const failure = classifyHlsFailure(String(data.details ?? ""), data.response?.code ?? null, fragUrl);
            const responseText = typeof data.response?.text === "string" ? data.response.text : null;
            if (failure === "drm" || failure === "codec" || failure === "lockout") {
              player.destroy();
              hls = null;
            }
            failOver(failure, forbiddenText ?? responseText);
          });
          return;
        }
      }
      video.src = url;
      void video.play().then(() => setStatus(null)).catch(() => failOver("network"));
    }

    video.muted = forceMute || state.muted;
    video.volume = state.volume;
    void start().catch(() => failOver("network"));

    const onPlaying = () => {
      strikes = 0;
      if (delivery === "direct") setStatus(null);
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
  }, [preview, state.channel?.id, state.channel?.streamUrl, state.channel?.fallbackUrls?.join("|"), state.channel?.kind, state.playing, state.proxyEnabled, state.flixLockedUntil, forceMute, pinnedChannelId, proxyToken]);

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
        {idleCopy ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-6 bg-[#07090d] px-16 text-center text-white">
            <FlobamaLogo className="w-[420px]" priority />
            <p className="text-5xl font-semibold tracking-tight">Live TV</p>
            <p className="max-w-3xl text-3xl text-white/80">{idleCopy}</p>
          </div>
        ) : null}
        {chip ? (
          <div className="absolute top-8 right-8 left-8 z-10 rounded-2xl bg-black/80 px-6 py-4 text-white shadow-lg">
            <p className="text-2xl font-semibold">{chip}</p>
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
