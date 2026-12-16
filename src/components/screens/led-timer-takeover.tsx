"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FlobamaLogo } from "@/components/brand/flobama-logo";
import { LED_DISPLAY_POLL_MS } from "@/lib/constants";
import {
  LED_TIMER_POLL_PATH,
  formatLedTimerClock,
  idleLedTimer,
  isLedTimerWonHold,
  ledTimerFinished,
  ledTimerIsNewer,
  ledTimerSkewMs,
  parseLedTimerSnapshot,
  type LedTimerSnapshot,
} from "@/lib/screens/led-timer";

const FLASH_CSS = `
@keyframes flobama-timer-flash {
  0%, 49% { color: #fff6ea; }
  50%, 100% { color: #ffb703; }
}
@media (prefers-reduced-motion: reduce) {
  .flobama-timer-finished-time { animation: none !important; color: #ffb703; }
}
`;

export function useLedTimer(initial: LedTimerSnapshot | null | undefined, enabled = true) {
  const [timer, setTimer] = useState<LedTimerSnapshot>(initial ?? idleLedTimer());
  const [nowMs, setNowMs] = useState(() => Date.now());
  const skewRef = useRef(0);

  const applyServerNow = useCallback((serverNow?: string | null) => {
    if (!serverNow) return;
    skewRef.current = ledTimerSkewMs(serverNow);
    setNowMs(Date.now() - skewRef.current);
  }, []);

  const replace = useCallback(
    (next: LedTimerSnapshot, serverNow?: string | null) => {
      applyServerNow(serverNow);
      setTimer((current) => {
        if (next.updatedAt === current.updatedAt) return current;
        return ledTimerIsNewer(next, current) ? next : current;
      });
    },
    [applyServerNow],
  );

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;

    async function refresh() {
      try {
        const response = await fetch(LED_TIMER_POLL_PATH, { cache: "no-store" });
        if (!response.ok) return;
        const json = (await response.json()) as { timer?: unknown; serverNow?: string };
        if (cancelled) return;
        applyServerNow(json.serverNow);
        const next = parseLedTimerSnapshot(json.timer);
        setTimer((current) => {
          if (next.updatedAt === current.updatedAt) return current;
          return ledTimerIsNewer(next, current) ? next : current;
        });
      } catch {
        /* keep the last good snapshot; the clock still runs from it */
      }
    }

    void refresh();
    const poll = window.setInterval(() => void refresh(), LED_DISPLAY_POLL_MS);
    const tick = window.setInterval(() => setNowMs(Date.now() - skewRef.current), 200);
    return () => {
      cancelled = true;
      window.clearInterval(poll);
      window.clearInterval(tick);
    };
  }, [applyServerNow, enabled]);

  return { timer, nowMs, replace };
}

export function LedTimerFace({
  timer,
  nowMs,
  variant = "wall",
}: {
  timer: LedTimerSnapshot;
  nowMs: number;
  variant?: "wall" | "station";
}) {
  const label = timer.label.trim();
  const wall = variant === "wall";
  if (isLedTimerWonHold(timer)) {
    return (
      <div
        data-won-hold="true"
        className={
          wall
            ? "flex h-full w-full flex-col items-center justify-center bg-[radial-gradient(ellipse_at_top,#3a241c_0%,#100e0c_68%)] px-16 text-center text-[#f7efe6]"
            : "flex flex-col items-center justify-center px-4 py-6 text-center text-[#f7efe6]"
        }
      >
        {wall ? <FlobamaLogo className="mb-8 h-auto w-[min(640px,46vw)]" priority /> : null}
        <p
          className={
            wall
              ? "font-black leading-none tracking-tight text-[clamp(8rem,22vw,22rem)] text-[#f7efe6] uppercase"
              : "font-black leading-none tracking-tight text-6xl text-[#f7efe6] uppercase sm:text-8xl"
          }
        >
          Won
        </p>
        {label ? (
          <p
            className={
              wall
                ? "mt-8 max-w-[90%] text-[clamp(2.25rem,4.6vw,5rem)] font-semibold tracking-[0.08em] text-[#e8d5c4] uppercase"
                : "mt-4 max-w-full text-lg font-semibold tracking-[0.14em] text-[#e8d5c4] uppercase"
            }
          >
            {label}
          </p>
        ) : null}
      </div>
    );
  }

  const finished = ledTimerFinished(timer, nowMs);
  const text = formatLedTimerClock(timer, nowMs);

  return (
    <div
      className={
        wall
          ? "flex h-full w-full flex-col items-center justify-center bg-[radial-gradient(ellipse_at_top,#3a241c_0%,#100e0c_68%)] px-16 text-center text-[#f7efe6]"
          : "flex flex-col items-center justify-center px-4 py-6 text-center text-[#f7efe6]"
      }
    >
      <style>{FLASH_CSS}</style>
      {wall ? <FlobamaLogo className="mb-8 h-auto w-[min(640px,46vw)]" priority /> : null}
      {label ? (
        <p
          className={
            wall
              ? "max-w-[90%] text-[clamp(2.25rem,4.6vw,5rem)] font-semibold tracking-[0.08em] text-[#e8d5c4] uppercase"
              : "max-w-full text-lg font-semibold tracking-[0.14em] text-[#e8d5c4] uppercase"
          }
        >
          {label}
        </p>
      ) : null}
      <p
        className={
          wall
            ? `mt-4 font-black leading-none tracking-tight tabular-nums text-[clamp(8rem,22vw,22rem)] ${finished ? "flobama-timer-finished-time" : ""}`
            : `mt-2 font-black leading-none tracking-tight tabular-nums text-7xl sm:text-8xl ${finished ? "flobama-timer-finished-time" : ""}`
        }
        style={finished ? { animation: "flobama-timer-flash 0.9s steps(1, end) infinite" } : undefined}
      >
        {text}
      </p>
      {finished ? (
        <p
          className={
            wall
              ? "mt-10 rounded-full bg-[#d36b4a] px-10 py-4 text-[clamp(2rem,4vw,4.5rem)] font-black tracking-[0.18em] text-white uppercase"
              : "mt-4 rounded-full bg-[#d36b4a] px-4 py-1 text-sm font-black tracking-[0.16em] text-white uppercase"
          }
        >
          Time&apos;s up
        </p>
      ) : null}
    </div>
  );
}

/** Full-screen cover for hosted OBS browser sources that are not the main LED player. */
export function LedTimerTakeover({ initial = null }: { initial?: LedTimerSnapshot | null }) {
  const clock = useLedTimer(initial);
  if (!clock.timer.active) return null;
  return (
    <div className="absolute inset-0 z-50">
      <LedTimerFace timer={clock.timer} nowMs={clock.nowMs} />
    </div>
  );
}

/** Black frame until a timer is running. Used when hosted media playback is off. */
export function LedTimerStage({ initial }: { initial: LedTimerSnapshot }) {
  const clock = useLedTimer(initial);
  if (!clock.timer.active) return <div className="h-full w-full bg-black" />;
  return <LedTimerFace timer={clock.timer} nowMs={clock.nowMs} />;
}
