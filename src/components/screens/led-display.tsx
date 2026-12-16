"use client";

import { useEffect, useRef, useState } from "react";
import { LED_DISPLAY_POLL_MS } from "@/lib/constants";
import type { PublicLedMedia } from "@/lib/screens/led-wall";
import {
  ledPlaylistIndexAt,
  ledPlaylistsEqual,
  nextLedPlaylistMediaItem,
  resolveLedPlaylistStartedAt,
  type PublicLedPlaylistItem,
} from "@/lib/screens/led-playlists";
import type { TriviaWallState } from "@/lib/trivia/types";
import type { AudienceWallState } from "@/lib/audience/types";
import { TriviaWall } from "@/components/screens/trivia-wall";
import { AudienceWall } from "@/components/audience/audience-wall";
import { LedYoutubePlayer } from "@/components/screens/led-youtube-player";
import { LedPreloadPool } from "@/components/screens/led-preload-pool";
import { visibleWhileLoading } from "@/lib/screens/led-preload";
import type { LedTimerSnapshot } from "@/lib/screens/led-timer";
import { LedTimerFace, useLedTimer } from "@/components/screens/led-timer-takeover";

type LedApiPayload = {
  active?: PublicLedMedia | null;
  mode?: "idle" | "scene" | "playlist";
  playlist?: PublicLedPlaylistItem[];
  playlistId?: string | null;
  startedAt?: string | null;
  revision?: string;
  reloadNonce?: number;
  disabled?: boolean;
  error?: string;
  preload?: Array<PublicLedMedia & { source?: string }>;
};

export function LedDisplay({
  initial,
  initialPlaylist = [],
  initialMode = initial ? "scene" : "idle",
  initialRevision = initial?.id ?? "idle",
  initialReloadNonce = 1,
  initialStartedAt = null,
  initialTrivia = null,
  initialAudience = null,
  initialTimer = null,
  lockTriviaDemo = false,
  lockPlaylist = false,
  lockAudienceDemo = false,
}: {
  initial: PublicLedMedia | null;
  initialPlaylist?: PublicLedPlaylistItem[];
  initialMode?: "idle" | "scene" | "playlist";
  initialRevision?: string;
  initialReloadNonce?: number;
  initialStartedAt?: string | null;
  initialTrivia?: TriviaWallState | null;
  initialAudience?: AudienceWallState | null;
  initialTimer?: LedTimerSnapshot | null;
  lockTriviaDemo?: boolean;
  lockPlaylist?: boolean;
  lockAudienceDemo?: boolean;
}) {
  const [media, setMedia] = useState<PublicLedMedia | null>(initial);
  const [shown, setShown] = useState<PublicLedMedia | null>(initial);
  const [preload, setPreload] = useState<PublicLedMedia[]>([]);
  const [readyUrls, setReadyUrls] = useState<ReadonlySet<string>>(
    () => new Set(initial?.url ? [initial.url] : []),
  );
  const [playlist, setPlaylist] = useState<PublicLedPlaylistItem[]>(initialPlaylist);
  const [mode, setMode] = useState<"idle" | "scene" | "playlist">(initialMode);
  const [startedAt, setStartedAt] = useState<string | null>(initialStartedAt);
  const [index, setIndex] = useState(() =>
    initialMode === "playlist" ? ledPlaylistIndexAt(initialPlaylist, initialStartedAt) : 0,
  );
  const [trivia, setTrivia] = useState<TriviaWallState | null>(initialTrivia);
  const [audience, setAudience] = useState<AudienceWallState | null>(initialAudience);
  const timerLocked = lockTriviaDemo || lockPlaylist || lockAudienceDemo;
  const clock = useLedTimer(initialTimer, !timerLocked);
  const reloadNonceRef = useRef(initialReloadNonce);
  const revisionRef = useRef(initialRevision);
  const modeRef = useRef(initialMode);
  const playlistRef = useRef(initialPlaylist);
  const startedAtRef = useRef<string | null>(initialStartedAt);
  const overlayKeyRef = useRef(overlayStateKey(initialTrivia, initialAudience));

  useEffect(() => {
    playlistRef.current = playlist;
    startedAtRef.current = startedAt;
  }, [playlist, startedAt]);

  useEffect(() => {
    if (lockTriviaDemo || lockPlaylist || lockAudienceDemo) return;
    let cancelled = false;
    async function refresh() {
      try {
        const [ledRes, triviaRes, audienceRes] = await Promise.all([
          fetch("/api/public/v1/screens/led", { cache: "no-store" }),
          fetch("/api/public/v1/trivia/wall", { cache: "no-store" }),
          fetch("/api/public/v1/audience/wall", { cache: "no-store" }),
        ]);
        if (!ledRes.ok) return;
        const ledJson = (await ledRes.json()) as LedApiPayload;
        const triviaJson = (await triviaRes.json()) as { trivia?: TriviaWallState | null };
        const audienceJson = (await audienceRes.json()) as { wall?: AudienceWallState | null };
        if (cancelled || ledJson.error) return;

        if (typeof ledJson.reloadNonce === "number" && ledJson.reloadNonce !== reloadNonceRef.current) {
          reloadNonceRef.current = ledJson.reloadNonce;
          window.location.reload();
          return;
        }

        if (ledJson.disabled) {
          // Hosted public LED turned off — stop streaming media URLs.
          revisionRef.current = "hosted-disabled";
          modeRef.current = "idle";
          setMode("idle");
          setPlaylist([]);
          setStartedAt(null);
          setMedia(null);
          setPreload([]);
          setTrivia(null);
          setAudience(null);
          return;
        }

        const nextTrivia = triviaJson.trivia ?? null;
        const nextAudience = audienceJson.wall ?? null;
        const nextOverlayKey = overlayStateKey(nextTrivia, nextAudience);
        if (nextOverlayKey !== overlayKeyRef.current) {
          overlayKeyRef.current = nextOverlayKey;
          setTrivia(nextTrivia);
          setAudience(nextAudience);
        }

        const nextRevision = ledJson.revision ?? "idle";
        const nextMode = ledJson.mode ?? (ledJson.active ? "scene" : "idle");
        const nextPlaylist = ledJson.playlist ?? [];
        const nextStartedAt = ledJson.startedAt ?? null;
        const resolvedStartedAt =
          nextMode === "playlist" && modeRef.current === "playlist"
            ? resolveLedPlaylistStartedAt(
                playlistRef.current,
                startedAtRef.current,
                nextPlaylist,
                nextStartedAt,
              )
            : nextStartedAt;

        const overlayCover = Boolean(nextTrivia || nextAudience?.tool);
        const warm = (ledJson.preload ?? []).filter((item) => {
          if (!item.url || (item.mediaKind !== "image" && item.mediaKind !== "video")) return false;
          // The playlist stage already mounts the next slide. Don't decode it a second time.
          if (!overlayCover && nextMode === "playlist" && item.source === "playlist") return false;
          return true;
        });
        setPreload((current) => (samePreloadList(current, warm) ? current : warm));

        const samePlaylist =
          nextMode === "playlist" &&
          modeRef.current === "playlist" &&
          ledPlaylistsEqual(playlistRef.current, nextPlaylist) &&
          startedAtRef.current === resolvedStartedAt &&
          nextRevision === revisionRef.current;

        if (samePlaylist) return;

        revisionRef.current = nextRevision;
        modeRef.current = nextMode;
        setMode(nextMode);
        setPlaylist(nextPlaylist);
        setStartedAt(nextMode === "playlist" ? resolvedStartedAt : null);
        setIndex(
          nextMode === "playlist" ? ledPlaylistIndexAt(nextPlaylist, resolvedStartedAt) : 0,
        );
        if (nextMode !== "playlist") setMedia(ledJson.active ?? null);
      } catch {
        /* keep current frame on network errors */
      }
    }
    void refresh();
    const timer = window.setInterval(() => void refresh(), LED_DISPLAY_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [lockTriviaDemo, lockPlaylist, lockAudienceDemo]);

  const visible =
    media?.mediaKind === "youtube" ? media : visibleWhileLoading({ requested: media, showing: shown, readyUrls });
  if ((visible?.url ?? null) !== (shown?.url ?? null)) {
    setShown(visible);
  }

  function markReady(url: string) {
    setReadyUrls((current) => {
      if (current.has(url)) return current;
      const next = new Set(current);
      next.add(url);
      return next;
    });
  }

  const warmItems = preload.filter((item) => item.url !== shown?.url && item.url !== media?.url);
  const incoming =
    media && media.url !== shown?.url && !readyUrls.has(media.url) && media.mediaKind !== "youtube"
      ? [media]
      : [];

  // Keep display + OBS agent on the same time-based playlist slot (wraps / loops).
  useEffect(() => {
    if (mode !== "playlist" || playlist.length === 0 || trivia || audience?.tool) return;
    const sync = () => {
      const next = ledPlaylistIndexAt(playlist, startedAt);
      setIndex((current) => (current === next ? current : next));
    };
    sync();
    const timer = window.setInterval(sync, 250);
    return () => window.clearInterval(timer);
  }, [mode, playlist, startedAt, trivia, audience?.tool]);

  const pool =
    timerLocked ? null : (
      <LedPreloadPool items={[...warmItems, ...incoming]} onReady={markReady} />
    );

  // Timer takeover replaces trivia, audience, playlists, and single scenes until staff stop it.
  if (!timerLocked && clock.timer.active) {
    return <LedTimerFace timer={clock.timer} nowMs={clock.nowMs} />;
  }

  // Trivia takes precedence if both somehow live; otherwise show audience wall only when a tool is up.
  if (trivia) {
    return (
      <>
        {pool}
        <TriviaWall initial={trivia} lockDemo={lockTriviaDemo} />
      </>
    );
  }
  if (audience?.tool) {
    return (
      <>
        {pool}
        <AudienceWall initial={audience} lockDemo={lockAudienceDemo} />
      </>
    );
  }

  if (mode === "playlist" && playlist.length > 0) {
    return (
      <>
        {pool}
        <LedPlaylistStage playlist={playlist} index={index} />
      </>
    );
  }

  // Audience lobby (session live, nothing on wall) only when LED is not running an ad-roll playlist.
  if (audience) {
    return (
      <>
        {pool}
        <AudienceWall initial={audience} lockDemo={lockAudienceDemo} />
      </>
    );
  }

  const frame = visible;
  if (!frame) {
    return (
      <>
        {pool}
        <LedHoldCard />
      </>
    );
  }

  if (frame.mediaKind === "youtube") {
    return (
      <>
        {pool}
        <LedYoutubePlayer key={frame.id} sceneId={frame.id} url={frame.url} />
      </>
    );
  }

  if (frame.mediaKind === "video") {
    return (
      <>
        {pool}
        <video
          key={frame.id}
          src={frame.url}
          className="h-full w-full bg-[#100e0c] object-contain"
          autoPlay
          muted
          loop
          playsInline
          preload="auto"
        />
      </>
    );
  }

  return (
    <>
      {pool}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img key={frame.id} src={frame.url} alt="" className="h-full w-full bg-[#100e0c] object-contain" />
    </>
  );
}

function LedHoldCard() {
  return (
    <div className="flex h-full w-full items-center justify-center bg-[radial-gradient(ellipse_at_top,#3a241c_0%,#100e0c_70%)] text-5xl font-bold tracking-[0.14em] text-[#f7efe6]">
      FLOBAMA
    </div>
  );
}

function LedPlaylistStage({ playlist, index }: { playlist: PublicLedPlaylistItem[]; index: number }) {
  const current = playlist[index] ?? playlist[0];
  const warm = current ? nextLedPlaylistMediaItem(playlist, index) : null;
  const surfaces: PublicLedPlaylistItem[] = [];
  if (current?.kind === "media" && current.url && current.mediaKind) {
    surfaces.push(current);
  }
  if (warm && current && warm.id !== current.id) {
    surfaces.push(warm);
  }
  if (!current || surfaces.length === 0) return <LedHoldCard />;

  return (
    <div className="relative h-full w-full bg-[#100e0c]">
      {surfaces.map((item) => (
        <LedMediaSurface
          key={item.id}
          item={item}
          active={item.id === current.id}
          loop={playlist.length === 1}
        />
      ))}
    </div>
  );
}

function LedMediaSurface({
  item,
  active,
  loop,
}: {
  item: PublicLedPlaylistItem;
  active: boolean;
  loop: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (active) {
      try {
        video.currentTime = 0;
      } catch {
        /* ignore seek before metadata */
      }
      void video.play().catch(() => {
        /* autoplay can be blocked until a booth gesture; muted + playsInline usually ok */
      });
      return;
    }
    video.pause();
    try {
      video.currentTime = 0;
    } catch {
      /* ignore */
    }
  }, [active, item.url]);

  if (item.kind !== "media" || !item.url) return null;

  const className = active
    ? "absolute inset-0 z-10 h-full w-full bg-[#100e0c] object-contain opacity-100"
    : "pointer-events-none absolute inset-0 z-0 h-full w-full bg-[#100e0c] object-contain opacity-0";

  if (item.mediaKind === "youtube") {
    if (!active) return null;
    return (
      <div className={className} aria-hidden={!active}>
        <LedYoutubePlayer sceneId={item.sceneId} url={item.url} />
      </div>
    );
  }

  if (item.mediaKind === "video") {
    return (
      <video
        ref={videoRef}
        src={item.url}
        className={className}
        muted
        playsInline
        preload="auto"
        loop={loop && active}
        aria-hidden={!active}
      />
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={item.url} alt="" className={className} aria-hidden={!active} />
  );
}

function overlayStateKey(trivia: TriviaWallState | null, audience: AudienceWallState | null) {
  return JSON.stringify({ trivia, audience });
}

function samePreloadList(current: PublicLedMedia[], next: PublicLedMedia[]) {
  if (current.length !== next.length) return false;
  return current.every(
    (item, index) =>
      item.id === next[index]?.id && item.url === next[index]?.url && item.mediaKind === next[index]?.mediaKind,
  );
}
