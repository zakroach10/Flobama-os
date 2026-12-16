"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { controlLedWallTimerAction, startLedWallTimerAction } from "@/actions/led-timer";
import { LedTimerFace, useLedTimer } from "@/components/screens/led-timer-takeover";
import {
  ServerStationButton,
  ServerStationField,
  ServerStationShell,
  serverStationInputClass,
} from "@/components/server-station/shell";
import type { ServerStationWallStatus } from "@/lib/server-station/wall-status-shared";
import {
  LED_TIMER_PRESET_MINUTES,
  ledTimerDurationMs,
  ledTimerFinished,
  type LedTimerMode,
  type LedTimerSnapshot,
} from "@/lib/screens/led-timer";
import { cn } from "@/lib/utils";

function parsePart(value: string) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

function statusCopy(timer: LedTimerSnapshot, nowMs: number) {
  if (!timer.active) return "Off the wall";
  if (ledTimerFinished(timer, nowMs)) return "Time's up — still covering the wall";
  if (timer.pausedAt) return timer.mode === "countdown" ? "Countdown paused" : "Stopwatch paused";
  return timer.mode === "countdown" ? "Countdown on the wall" : "Stopwatch on the wall";
}

export function ServerStationTimerControls({
  actorName,
  wall,
}: {
  actorName: string;
  wall: ServerStationWallStatus;
}) {
  const clock = useLedTimer(null);
  const [pending, startTransition] = useTransition();
  const [mode, setMode] = useState<LedTimerMode>("countdown");
  const [minutes, setMinutes] = useState("5");
  const [seconds, setSeconds] = useState("0");
  const [label, setLabel] = useState("");

  const live = clock.timer.active ? clock.timer : null;
  const displayTimer: LedTimerSnapshot = live ?? {
    active: false,
    mode,
    label: label.trim(),
    durationMs: mode === "countdown" ? ledTimerDurationMs(parsePart(minutes), parsePart(seconds)) : 0,
    startedAt: new Date(clock.nowMs).toISOString(),
    accumulatedPausedMs: 0,
    pausedAt: new Date(clock.nowMs).toISOString(),
    updatedAt: null,
  };
  const running = Boolean(live && !live.pausedAt);
  const paused = Boolean(live?.pausedAt);

  function applyResult(result: Awaited<ReturnType<typeof startLedWallTimerAction>>) {
    if (!result.ok || !result.timer) {
      toast.error(result.message);
      return;
    }
    clock.replace(result.timer, result.serverNow);
    toast.success(result.message);
  }

  function start() {
    startTransition(async () => {
      const result = await startLedWallTimerAction({
        mode,
        label,
        minutes: parsePart(minutes),
        seconds: parsePart(seconds),
      });
      applyResult(result);
    });
  }

  function control(action: "pause" | "resume" | "reset" | "stop") {
    startTransition(async () => {
      const result = await controlLedWallTimerAction({ action });
      applyResult(result);
    });
  }

  return (
    <ServerStationShell actorName={actorName} wall={wall} title="Timer">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 pb-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#f7efe6] lg:text-3xl">Wall timer</h1>
          <p className="mt-1 text-sm text-[#e8d5c4]">
            Covers the timer page until you stop it. Screens → Timer chooses the OBS scene for that page and where
            the wall goes back. If a countdown sits at 0:00, or the timer stays paused, for 2 minutes, it returns to
            house ads on its own.
          </p>
        </div>

        <section className="overflow-hidden rounded-[28px] border border-white/10 bg-black/30">
          <p className="border-b border-white/10 px-4 py-2 text-center text-xs font-semibold tracking-[0.16em] text-[#e8d5c4] uppercase">
            {statusCopy(clock.timer, clock.nowMs)}
          </p>
          <LedTimerFace timer={displayTimer} nowMs={clock.nowMs} variant="station" />
        </section>

        <div className="grid grid-cols-2 gap-2">
          {(["countdown", "stopwatch"] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={mode === option}
              disabled={pending}
              onClick={() => setMode(option)}
              className={cn(
                "min-h-16 rounded-2xl border text-lg font-semibold capitalize",
                mode === option
                  ? "border-[#d36b4a]/70 bg-[#d36b4a]/30 text-[#f7efe6]"
                  : "border-white/15 bg-white/5 text-[#e8d5c4]",
              )}
            >
              {option}
            </button>
          ))}
        </div>

        {mode === "countdown" ? (
          <div className="space-y-3">
            <div className="grid grid-cols-4 gap-2">
              {LED_TIMER_PRESET_MINUTES.map((preset) => {
                const selected = minutes === String(preset) && (seconds === "0" || seconds === "");
                return (
                  <button
                    key={preset}
                    type="button"
                    disabled={pending}
                    onClick={() => {
                      setMinutes(String(preset));
                      setSeconds("0");
                    }}
                    className={cn(
                      "min-h-14 rounded-2xl border text-base font-semibold",
                      selected
                        ? "border-[#e7a15a]/70 bg-[#e7a15a]/20 text-[#f7efe6]"
                        : "border-white/15 bg-white/5 text-[#e8d5c4]",
                    )}
                  >
                    {preset} min
                  </button>
                );
              })}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <ServerStationField label="Minutes">
                <input
                  inputMode="numeric"
                  className={serverStationInputClass}
                  value={minutes}
                  disabled={pending}
                  onChange={(event) => setMinutes(event.target.value.replace(/[^\d]/g, "").slice(0, 3))}
                  aria-label="Minutes"
                />
              </ServerStationField>
              <ServerStationField label="Seconds">
                <input
                  inputMode="numeric"
                  className={serverStationInputClass}
                  value={seconds}
                  disabled={pending}
                  onChange={(event) => {
                    const digits = event.target.value.replace(/[^\d]/g, "").slice(0, 2);
                    if (!digits) {
                      setSeconds("");
                      return;
                    }
                    setSeconds(String(Math.min(59, Number.parseInt(digits, 10))));
                  }}
                  aria-label="Seconds"
                />
              </ServerStationField>
            </div>
          </div>
        ) : (
          <p className="rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-[#e8d5c4]">
            Counts up from 0:00 until you pause, reset, or stop it.
          </p>
        )}

        <ServerStationField label="Title on the wall">
          <input
            className={serverStationInputClass}
            value={label}
            maxLength={80}
            disabled={pending}
            placeholder="Optional, such as Last call"
            onChange={(event) => setLabel(event.target.value)}
            aria-label="Title on the wall"
          />
        </ServerStationField>

        <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
          <ServerStationButton onClick={start} disabled={pending}>
            {live ? "Restart" : "Start"}
          </ServerStationButton>
          <ServerStationButton variant="secondary" onClick={() => control("pause")} disabled={pending || !running}>
            Pause
          </ServerStationButton>
          <ServerStationButton onClick={() => control("resume")} disabled={pending || !paused}>
            Resume
          </ServerStationButton>
          <ServerStationButton variant="secondary" onClick={() => control("reset")} disabled={pending || !live}>
            Reset
          </ServerStationButton>
          <ServerStationButton variant="danger" onClick={() => control("stop")} disabled={pending || !live}>
            Stop
          </ServerStationButton>
        </div>
        <p className="text-xs text-[#e8d5c4]/80">
          Stop ends the takeover and puts the previous wall show back. Reset returns the clock to the start and keeps
          it on the wall.
        </p>
      </div>
    </ServerStationShell>
  );
}
