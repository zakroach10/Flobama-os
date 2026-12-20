const durations = {
  engage: 10,
  neutral: 6,
  speed: 6,
  stop: 16,
  recall: 12,
  save: 14,
} as const;

type Cue = keyof typeof durations;
type VibrationDriver = { vibrate?: (milliseconds: number) => boolean };

/** Call from user input only. Unsupported or denied browsers simply do nothing. */
export function playPtzHaptic(
  cue: Cue,
  driver: VibrationDriver | undefined = typeof navigator === "undefined" ? undefined : navigator,
) {
  try {
    return typeof driver?.vibrate === "function" && driver.vibrate(durations[cue]);
  } catch {
    return false;
  }
}
