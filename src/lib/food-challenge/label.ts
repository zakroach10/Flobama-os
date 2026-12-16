import { WAIVER_SIGNED_TAG } from "@/lib/food-challenge/tags";
import { LED_TIMER_WON_PHRASE } from "@/lib/screens/led-timer";

/** Matches led_wall_timers.label and the wall player's 80-character slice. */
export const FOOD_CHALLENGE_LABEL_MAX = 80;
export const FOOD_CHALLENGE_WALL_PHRASE = "is attempting the FloBama Food Challenge";
/** Server Station → Food Challenge opens with this countdown. Start stays manual. */
export const FOOD_CHALLENGE_DEFAULT_COUNTDOWN_MS = 30 * 60 * 1000;

export function foodChallengeCountdownFields(durationMs = FOOD_CHALLENGE_DEFAULT_COUNTDOWN_MS) {
  const safe = Number.isFinite(durationMs) ? Math.max(0, Math.floor(durationMs)) : 0;
  const minutes = Math.floor(safe / 60_000);
  const seconds = Math.floor((safe % 60_000) / 1000);
  return {
    minutes: String(minutes),
    seconds: String(seconds),
    durationMs: minutes * 60_000 + seconds * 1_000,
  };
}

export function foodChallengeParticipantName(name: string | null | undefined) {
  const clean = (name ?? "").replace(/\s+/g, " ").trim();
  return (clean || "Guest").slice(0, 120);
}

/**
 * Title written into the existing LED timer label.
 * Hosted /display/led, /display/timer, and the runner wall-player already render it.
 */
function fitWallLabel(person: string, phrase: string) {
  const full = `${person} ${phrase}`;
  if (full.length <= FOOD_CHALLENGE_LABEL_MAX) return full;
  const ellipsis = "…";
  const budget = FOOD_CHALLENGE_LABEL_MAX - phrase.length - 1 - ellipsis.length;
  const short = person.slice(0, Math.max(1, budget)).trimEnd();
  return `${short}${ellipsis} ${phrase}`;
}

export function foodChallengeWallLabel(name: string | null | undefined) {
  return fitWallLabel(foodChallengeParticipantName(name), FOOD_CHALLENGE_WALL_PHRASE);
}

/** Celebratory title for the one-minute Won hold. The phrase is how the wall recognizes it. */
export function foodChallengeWonLabel(name: string | null | undefined) {
  return fitWallLabel(foodChallengeParticipantName(name), LED_TIMER_WON_PHRASE);
}

export function waiverTagSearchValues() {
  const values = [WAIVER_SIGNED_TAG, WAIVER_SIGNED_TAG.toLowerCase()];
  return [...new Set(values)];
}
