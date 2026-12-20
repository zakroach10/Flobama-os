export const ROOM_STARTUP_PHASES = [
  { key: "relay-credentials", label: "Relay setup" },
  { key: "browser-candidates", label: "Browser network options" },
  { key: "request-session", label: "Requesting the booth session" },
  { key: "booth-answer", label: "Waiting for the booth answer" },
  { key: "answer-to-picture", label: "Booth answer to first picture" },
] as const;
export type StartupPhase = (typeof ROOM_STARTUP_PHASES)[number]["key"];

export function createRoomStartupTiming(now = () => performance.now()) {
  const started = now();
  let previous = started;
  const samples: Partial<Record<StartupPhase, number>> = {};
  function mark(key: StartupPhase) {
    if (samples[key] !== undefined) return null;
    const end = now();
    samples[key] = Math.max(0, end - previous);
    const timing = { start: previous, end };
    previous = end;
    return timing;
  }
  return {
    mark,
    snapshot: (complete: boolean, manualPlay: boolean) => ({
      complete,
      manualPlay,
      totalMs: Math.max(0, (complete ? previous : now()) - started),
      phases: ROOM_STARTUP_PHASES.map(({ key, label }) => ({ label, ms: samples[key] ?? null })),
    }),
  };
}
export type RoomStartupSnapshot = ReturnType<ReturnType<typeof createRoomStartupTiming>["snapshot"]>;
