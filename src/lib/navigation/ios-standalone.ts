/** Safari may report a Home Screen launch via its flag or via display-mode. */
export function isIosHomeScreen({
  standalone,
  userAgent,
  maxTouchPoints,
  appDisplay,
}: {
  standalone?: boolean;
  userAgent: string;
  maxTouchPoints: number;
  appDisplay: boolean;
}) {
  if (standalone === true) return true;
  const ios = /iPhone|iPad|iPod/i.test(userAgent) || (/Macintosh/i.test(userAgent) && maxTouchPoints > 1);
  return ios && appDisplay;
}

/** Some Home Screen launches start below UIKit's own status band. In that
 * layout, adding another CSS status band doubles the visible blank margin. */
export function iosHomeScreenIsPreInset({
  screenWidth, screenHeight, viewportHeight, landscape,
}: {
  screenWidth: number;
  screenHeight: number;
  viewportHeight: number;
  landscape: boolean;
}) {
  if (![screenWidth, screenHeight, viewportHeight].every(value => Number.isFinite(value) && value > 0))
    return false;
  const screenAxis = landscape ? Math.min(screenWidth, screenHeight) : Math.max(screenWidth, screenHeight);
  const outside = screenAxis - viewportHeight;
  // A home indicator or rounding alone is not enough evidence, and a
  // keyboard-sized difference must never be treated as a status band.
  return outside >= 44 && outside <= 125;
}
