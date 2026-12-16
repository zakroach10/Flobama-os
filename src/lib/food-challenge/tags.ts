/**
 * Tag names Zak specified. GoHighLevel's Add Tags API stores them trimmed and
 * lower-cased, and identifies tags by name rather than by an id in this API.
 * Comparisons here are case-insensitive. No tag id is hardcoded because the
 * repo does not contain one.
 */
export const WAIVER_SIGNED_TAG = "Waiver Signed";
export const CHALLENGE_WON_TAG = "Challenge Won";
export const CHALLENGE_LOST_TAG = "Challenge Lost";

export type FoodChallengeResult = "won" | "lost";

export function normalizeFoodChallengeTag(value: string) {
  return value.trim().toLowerCase();
}

export function contactHasTag(tags: readonly string[] | null | undefined, expected: string) {
  const needle = normalizeFoodChallengeTag(expected);
  if (!needle) return false;
  return (tags ?? []).some((tag) => normalizeFoodChallengeTag(tag) === needle);
}

export function resultTagName(result: FoodChallengeResult) {
  return result === "won" ? CHALLENGE_WON_TAG : CHALLENGE_LOST_TAG;
}

/** The clock never picks Won or Lost, including when a countdown reaches 0:00. */
export function foodChallengeResultFromClock(finished: boolean): null {
  return finished ? null : null;
}
