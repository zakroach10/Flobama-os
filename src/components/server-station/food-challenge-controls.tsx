"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import {
  controlFoodChallengeTimerAction,
  loadFoodChallengeBoardAction,
  recordFoodChallengeResultAction,
  startFoodChallengeAction,
} from "@/actions/food-challenge";
import { LedTimerFace, useLedTimer } from "@/components/screens/led-timer-takeover";
import {
  ServerStationButton,
  ServerStationField,
  ServerStationShell,
  serverStationInputClass,
} from "@/components/server-station/shell";
import { foodChallengeCountdownFields } from "@/lib/food-challenge/label";
import type { FoodChallengeBoard, FoodChallengeContactRow } from "@/lib/food-challenge/service";
import { FOOD_CHALLENGE_LIST_POLL_MS } from "@/lib/food-challenge/service";
import type { ServerStationWallStatus } from "@/lib/server-station/wall-status-shared";
import { LED_TIMER_PRESET_MINUTES, formatLedTimerSeconds, ledTimerDurationMs } from "@/lib/screens/led-timer";
import { cn } from "@/lib/utils";

function parsePart(value: string) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

function countdownLabel(ms: number) {
  return formatLedTimerSeconds(Math.round(ms / 1000));
}

export function ServerStationFoodChallenge({
  actorName,
  wall,
}: {
  actorName: string;
  wall: ServerStationWallStatus;
}) {
  const clock = useLedTimer(null);
  const [pending, startTransition] = useTransition();
  const [board, setBoard] = useState<FoodChallengeBoard | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [minutes, setMinutes] = useState(() => foodChallengeCountdownFields().minutes);
  const [seconds, setSeconds] = useState(() => foodChallengeCountdownFields().seconds);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmResult, setConfirmResult] = useState<"won" | "lost" | null>(null);

  const refresh = useCallback(async (nextQuery = query) => {
    const result = await loadFoodChallengeBoardAction({ query: nextQuery });
    if (!result.ok) {
      setLoadError(result.message);
      return;
    }
    setLoadError(null);
    setBoard(result.board);
  }, [query]);

  useEffect(() => {
    let cancelled = false;
    void loadFoodChallengeBoardAction({ query: "" }).then((result) => {
      if (cancelled) return;
      if (!result.ok) setLoadError(result.message);
      else setBoard(result.board);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const poll = window.setInterval(() => {
      void refresh();
    }, FOOD_CHALLENGE_LIST_POLL_MS);
    return () => window.clearInterval(poll);
  }, [refresh]);

  const active = board?.activeAttempt ?? null;
  const durationMs = ledTimerDurationMs(parsePart(minutes), parsePart(seconds));
  const durationReady = durationMs >= 1000;
  const selected = board?.contacts.find((contact) => contact.contactId === selectedId) ?? null;

  function applyTimer(result: { timer?: typeof clock.timer; serverNow?: string; message: string; ok: boolean }) {
    if (result.timer) clock.replace(result.timer, result.serverNow);
    if (result.ok) toast.success(result.message);
    else toast.error(result.message);
  }

  function start() {
    if (!selected) return;
    startTransition(async () => {
      const result = await startFoodChallengeAction({
        contactId: selected.contactId,
        minutes: parsePart(minutes),
        seconds: parsePart(seconds),
      });
      applyTimer(result);
      await refresh();
    });
  }

  function control(action: "pause" | "resume" | "restart") {
    startTransition(async () => {
      const result = await controlFoodChallengeTimerAction({ action });
      applyTimer(result);
      await refresh();
    });
  }

  function record(attemptId: string, resultName: "won" | "lost") {
    startTransition(async () => {
      const result = await recordFoodChallengeResultAction({ attemptId, result: resultName });
      applyTimer(result);
      setConfirmResult(null);
      await refresh();
    });
  }

  const running = Boolean(clock.timer.active && !clock.timer.pausedAt);
  const paused = Boolean(clock.timer.active && clock.timer.pausedAt);

  return (
    <ServerStationShell actorName={actorName} wall={wall} title="Food Challenge">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 pb-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#f7efe6] lg:text-3xl">Food Challenge</h1>
          <p className="mt-1 text-sm text-[#e8d5c4]">
            People who signed the waiver in GoHighLevel, tagged Waiver Signed. Start puts their name and the existing
            wall timer on the LED wall. You mark Won or Lost. Won stays on the wall for one minute, then the wall
            returns to ads. Lost clears the wall right away. The clock never decides, including at 0:00.
          </p>
        </div>

        {loadError ? (
          <p className="rounded-2xl border border-red-400/40 bg-red-950/40 px-4 py-3 text-sm text-red-100">{loadError}</p>
        ) : null}
        {board && !board.configured ? (
          <p className="rounded-2xl border border-amber-300/40 bg-amber-950/40 px-4 py-3 text-sm text-amber-100">
            {board.syncNote}
          </p>
        ) : null}
        {board?.searchError ? (
          <p className="rounded-2xl border border-red-400/40 bg-red-950/40 px-4 py-3 text-sm text-red-100">
            Could not list Waiver Signed contacts. {board.searchError}
          </p>
        ) : null}
        {board?.syncNote && board.configured ? (
          <p className="rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-[#e8d5c4]">{board.syncNote}</p>
        ) : null}

        {active ? (
          <section className="space-y-3 rounded-[28px] border border-white/10 bg-black/30 p-4">
            <p className="text-center text-xs font-semibold tracking-[0.16em] text-[#e8d5c4] uppercase">
              {active.participantName} is attempting
            </p>
            <LedTimerFace
              timer={
                clock.timer.active
                  ? clock.timer
                  : {
                      active: true,
                      mode: "countdown",
                      label: active.wallLabel,
                      durationMs: active.countdownMs,
                      startedAt: active.timerStartedAt,
                      accumulatedPausedMs: 0,
                      pausedAt: new Date(clock.nowMs).toISOString(),
                      updatedAt: active.timerStartedAt,
                    }
              }
              nowMs={clock.nowMs}
              variant="station"
            />
            {!clock.timer.active ? (
              <p className="text-center text-sm text-amber-100">
                The wall timer is off. Restart puts {active.participantName}&apos;s challenge back on the wall for{" "}
                {countdownLabel(active.countdownMs)}.
              </p>
            ) : null}
            <div className="grid grid-cols-2 gap-2">
              <ServerStationButton variant="secondary" onClick={() => control("pause")} disabled={pending || !running}>
                Pause
              </ServerStationButton>
              <ServerStationButton onClick={() => control("resume")} disabled={pending || !paused}>
                Resume
              </ServerStationButton>
              <ServerStationButton onClick={() => control("restart")} disabled={pending}>
                Restart
              </ServerStationButton>
            </div>
            {active.tagSyncStatus === "failed" && active.tagSyncError ? (
              <p className="text-sm text-red-100">{active.tagSyncError}</p>
            ) : null}
            {confirmResult ? (
              <div className="grid grid-cols-2 gap-2">
                <ServerStationButton onClick={() => active && record(active.id, confirmResult)} disabled={pending || !active}>
                  Confirm {confirmResult === "won" ? "Won" : "Lost"}
                </ServerStationButton>
                <ServerStationButton variant="secondary" onClick={() => setConfirmResult(null)} disabled={pending}>
                  Cancel
                </ServerStationButton>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <ServerStationButton onClick={() => setConfirmResult("won")} disabled={pending}>
                  Won
                </ServerStationButton>
                <ServerStationButton variant="danger" onClick={() => setConfirmResult("lost")} disabled={pending}>
                  Lost
                </ServerStationButton>
              </div>
            )}
            <p className="text-xs text-[#e8d5c4]/80">
              Won adds the Challenge Won tag and leaves a Won screen on the wall for one minute. Lost adds the
              Challenge Lost tag and clears the wall now. A retry uses this same attempt.
            </p>
          </section>
        ) : (
          <section className="space-y-3">
            <div className="grid grid-cols-4 gap-2">
              {LED_TIMER_PRESET_MINUTES.map((preset) => {
                const selectedPreset = minutes === String(preset) && (seconds === "0" || seconds === "");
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
                      selectedPreset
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
            <p className="text-xs text-[#e8d5c4]/80">
              The countdown starts at 30:00. Change it before you press Start. Start does not run on its own. Restart
              keeps the length you started with. The signed waiver still says 60 minutes.
            </p>
          </section>
        )}

        <div className="flex gap-2">
          <input
            className={serverStationInputClass}
            value={query}
            disabled={pending}
            placeholder="Search name, phone, or email"
            aria-label="Search signed contacts"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void refresh(query);
              }
            }}
          />
          <ServerStationButton
            variant="secondary"
            className="shrink-0"
            disabled={pending}
            onClick={() => void refresh(query)}
          >
            Refresh
          </ServerStationButton>
        </div>

        <ul className="space-y-2">
          {(board?.contacts ?? []).map((contact) => (
            <ContactRow
              key={contact.contactId}
              contact={contact}
              selected={contact.contactId === selectedId}
              pending={pending}
              canStart={Boolean(contact.startEnabled && durationReady && !active)}
              onSelect={() => setSelectedId(contact.contactId)}
              onStart={start}
              onRetry={() => {
                if (contact.attempt?.status === "won" || contact.attempt?.status === "lost") {
                  record(contact.attempt.id, contact.attempt.status);
                }
              }}
            />
          ))}
          {board && board.contacts.length === 0 && board.configured && !board.searchError ? (
            <li className="rounded-2xl border border-white/10 bg-white/5 px-4 py-4 text-sm text-[#e8d5c4]">
              No Waiver Signed contacts yet. If someone just signed, GoHighLevel can take a few seconds to list them.
              Refresh, or confirm the waiver workflow is posting to the Food Challenge webhook.
            </li>
          ) : null}
        </ul>

      </div>
    </ServerStationShell>
  );
}

function ContactRow({
  contact,
  selected,
  pending,
  canStart,
  onSelect,
  onStart,
  onRetry,
}: {
  contact: FoodChallengeContactRow;
  selected: boolean;
  pending: boolean;
  canStart: boolean;
  onSelect: () => void;
  onStart: () => void;
  onRetry: () => void;
}) {
  return (
    <li
      className={cn(
        "rounded-2xl border px-4 py-3",
        selected ? "border-[#d36b4a]/70 bg-[#d36b4a]/15" : "border-white/10 bg-white/5",
      )}
    >
      <button type="button" className="w-full text-left" onClick={onSelect}>
        <span className="block text-lg font-semibold text-[#f7efe6]">{contact.name}</span>
        <span className="mt-0.5 block font-mono text-[11px] text-[#e8d5c4]/80">{contact.contactId}</span>
        <span className="mt-1 block text-sm text-[#e8d5c4]">
          {[contact.phone, contact.email].filter(Boolean).join(" · ") || "No phone or email on the contact"}
        </span>
        <span className="mt-1 block text-sm text-[#f7efe6]">{contact.statusLabel}</span>
        {contact.confirmError ? <span className="mt-1 block text-sm text-red-100">{contact.confirmError}</span> : null}
        {contact.attempt?.tagSyncError ? (
          <span className="mt-1 block text-sm text-red-100">{contact.attempt.tagSyncError}</span>
        ) : null}
      </button>
      <div className="mt-3 flex flex-wrap gap-2">
        <ServerStationButton onClick={onStart} disabled={pending || !canStart || !selected}>
          Start
        </ServerStationButton>
        {contact.attempt && contact.attempt.status !== "in_progress" && contact.attempt.tagSyncStatus !== "synced" ? (
          <ServerStationButton variant="secondary" onClick={onRetry} disabled={pending}>
            Retry tag
          </ServerStationButton>
        ) : null}
      </div>
    </li>
  );
}
