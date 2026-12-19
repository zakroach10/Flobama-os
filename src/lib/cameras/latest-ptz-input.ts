// Total browser-to-camera budget; keep the booth worker's post-queue age cap separate.
export const ROOM_GESTURE_MAX_AGE_MS = 1800;

export function freshestRoomSample(sampledAt: unknown, now: number): number | null {
  if (typeof sampledAt !== "number" || !Number.isSafeInteger(sampledAt)) return null;
  if (sampledAt > now + 1000 || now - sampledAt >= ROOM_GESTURE_MAX_AGE_MS) return null;
  return Math.min(sampledAt, now);
}

/** Never build a FIFO of pan gestures. A release cancels any unsent direction. */
export function createLatestPtzInput({ now = Date.now, maxWaitMs = 350 } = {}) {
  let active = false;
  let next: { at: number; run: () => void | Promise<void> } | null = null;
  let stop: (() => void | Promise<void>) | null = null;

  function pump() {
    if (active) return;
    const pending = next;
    const runStop = stop;
    const run = runStop || (pending && now() - pending.at <= maxWaitMs ? pending.run : null);
    if (runStop) stop = null;
    else next = null;
    if (!run) return;
    active = true;
    void (async () => {
      try { await run(); }
      catch { /* A rejected request cannot stall the stop or next input. */ }
      finally { active = false; pump(); }
    })();
  }

  return {
    move(at: number, run: () => void | Promise<void>) { next = {at,run}; pump(); },
    release(run: () => void | Promise<void>) { next = null; stop = run; pump(); },
    clear() { next = null; stop = null; },
  };
}
