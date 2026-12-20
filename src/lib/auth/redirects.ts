import { firstMenuHref, hasMenu, menuForPath } from "@/lib/auth/menus";

const SAFE_PATH = /^\/(?!\/)[A-Za-z0-9/_?=&.\-]*$/;

export function safeInternalPath(candidate: string | null | undefined, fallback: string): string {
  if (!candidate) return fallback;
  const trimmed = candidate.trim();
  if (!SAFE_PATH.test(trimmed)) return fallback;
  if (trimmed.startsWith("//") || trimmed.includes("\\")) return fallback;
  if (trimmed.includes("://")) return fallback;
  return trimmed;
}

/** Use existing menu grants to pick a destination without widening access. */
export function staffSignInDestination(menus: readonly string[], requested?: string | null) {
  const target = safeInternalPath(requested, "");
  if (target === "/desktop") return target;
  const menu = menuForPath(target);
  return menu && hasMenu(menus, menu) ? target : firstMenuHref(menus) ?? "/no-menus";
}
