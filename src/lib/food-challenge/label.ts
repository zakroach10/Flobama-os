import { WAIVER_SIGNED_TAG } from "@/lib/food-challenge/tags";

/** Matches led_wall_timers.label and the wall player's 80-character slice. */
export const FOOD_CHALLENGE_LABEL_MAX = 80;
export const FOOD_CHALLENGE_WALL_PHRASE = "is attempting the FloBama Food Challenge";

export function foodChallengeParticipantName(name: string | null | undefined) {
  const clean = (name ?? "").replace(/\s+/g, " ").trim();
  return (clean || "Guest").slice(0, 120);
}

/**
 * Title written into the existing LED timer label.
 * Hosted /display/led, /display/timer, and the runner wall-player already render it.
 */
export function foodChallengeWallLabel(name: string | null | undefined) {
  const person = foodChallengeParticipantName(name);
  const full = `${person} ${FOOD_CHALLENGE_WALL_PHRASE}`;
  if (full.length <= FOOD_CHALLENGE_LABEL_MAX) return full;
  const ellipsis = "…";
  const budget = FOOD_CHALLENGE_LABEL_MAX - FOOD_CHALLENGE_WALL_PHRASE.length - 1 - ellipsis.length;
  const short = person.slice(0, Math.max(1, budget)).trimEnd();
  return `${short}${ellipsis} ${FOOD_CHALLENGE_WALL_PHRASE}`;
}

export function waiverTagSearchValues() {
  const values = [WAIVER_SIGNED_TAG, WAIVER_SIGNED_TAG.toLowerCase()];
  return [...new Set(values)];
}
