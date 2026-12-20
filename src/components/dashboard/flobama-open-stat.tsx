"use client";

import { useEffect, useState } from "react";

// Use the confirmed 5 p.m. Florence opening time (CDT).
export const FLOBAMA_OPENING_START_MS = Date.parse("2011-07-26T17:00:00-05:00");

export function formatFloBamaOpenTime(nowMs: number) {
  const seconds = Math.max(0, Math.floor((nowMs - FLOBAMA_OPENING_START_MS) / 1000));
  const days = Math.floor(seconds / 86400);
  const twoDigits = (value: number) => String(value).padStart(2, "0");
  return {
    days,
    clock: [Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, seconds % 60].map(twoDigits).join(":"),
  };
}

export function FloBamaOpenStat({ initialNowMs }: { initialNowMs: number }) {
  const [nowMs, setNowMs] = useState(initialNowMs);
  useEffect(() => {
    let timer: number;
    const tick = () => {
      const now = Date.now();
      setNowMs(now);
      timer = window.setTimeout(tick, 1000 - now % 1000);
    };
    tick();
    return () => window.clearTimeout(timer);
  }, []);
  const {days, clock} = formatFloBamaOpenTime(nowMs);
  return (
    <section aria-labelledby="flobama-open-title" className="flo-opening-clock rounded-lg border bg-card px-2.5 py-1.5 sm:rounded-xl sm:px-4 sm:py-3">
      <h2 id="flobama-open-title" className="text-[10px] font-medium text-muted-foreground sm:text-xs">Time since FloBama opened</h2>
      <p className="mt-0.5 flex flex-wrap items-baseline gap-x-1 text-xs font-semibold tabular-nums sm:mt-1 sm:gap-x-2 sm:text-base" aria-live="off">
        <span>{days.toLocaleString("en-US")} {days === 1 ? "day" : "days"}</span>
        <time aria-label={clock.split(":").map((value, i) => `${Number(value)} ${["hours","minutes","seconds"][i]}`).join(", ")}>{clock}</time>
      </p>
      <p className="sr-only sm:not-sr-only sm:mt-0.5 sm:text-xs sm:text-muted-foreground">Since July 26, 2011 at 5 p.m., Florence time</p>
    </section>
  );
}
