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
