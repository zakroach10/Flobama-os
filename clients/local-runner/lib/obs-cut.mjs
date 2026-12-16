/**
 * Decide the next OBS cut for a timer takeover.
 * Remember the program scene from just before the timer cut. When the timer
 * ends, go back there. If that scene was never seen, use the staff return
 * scene (default: the media / Local Runner scene).
 * Performance mode never cuts.
 */

function clean(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
}

export function nextObsCut(input) {
  const program = clean(input.programScene);
  const remembered = clean(input.sceneBeforeTimer);
  const desired = clean(input.desiredObsScene);
  const timerScene = clean(input.timerObsScene);
  const fallback = clean(input.returnObsScene);
  const timerActive = Boolean(input.timerActive);
  const wasTimerActive = Boolean(input.wasTimerActive);

  if (input.performanceMode) {
    return { scene: null, sceneBeforeTimer: remembered, wasTimerActive };
  }

  if (timerActive && timerScene) {
    const before = wasTimerActive ? remembered : program && program !== timerScene ? program : remembered;
    return {
      scene: program === timerScene ? null : timerScene,
      sceneBeforeTimer: before,
      wasTimerActive: true,
    };
  }

  if (wasTimerActive && !timerActive) {
    const back = remembered || fallback || desired;
    return {
      scene: back && back !== program ? back : null,
      sceneBeforeTimer: null,
      wasTimerActive: false,
    };
  }

  return {
    scene: desired && desired !== program ? desired : null,
    sceneBeforeTimer: null,
    wasTimerActive: false,
  };
}
