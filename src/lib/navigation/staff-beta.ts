export const STAFF_BETA_MENU_IDS = ["customer", "audience", "ticketing", "production"] as const;
export const VERTICAL_SCREENS = { id: "verticalScreens", href: "/screens?tab=vertical", label: "Vertical Screens" } as const;
export const TRIVIA = { id: "trivia", href: "/screens?tab=trivia", label: "Trivia" } as const;

const isSection = (pathname: string, root: string) => pathname === root || pathname.startsWith(`${root}/`);

export function staffBetaFeature(pathname: string, tab: string | null, menus: readonly string[], allowVertical: boolean) {
  if (menus.includes("screens") && pathname === "/screens") {
    if (tab === "vertical" && allowVertical) return VERTICAL_SCREENS;
    if (tab === "trivia") return TRIVIA;
  }
  if (menus.includes("customer") && isSection(pathname, "/customer")) {
    return { id: "customer", label: "Customer App" } as const;
  }
  if (menus.includes("audience") && isSection(pathname, "/audience")) {
    return { id: "audience", label: "Audience" } as const;
  }
  if (menus.includes("ticketing") && (
    isSection(pathname, "/ticketing") || isSection(pathname, "/admin/ticketing") ||
    /^\/programming\/[^/]+\/(ticketing|tables|sales)(\/|$)/.test(pathname)
  )) return { id: "ticketing", label: "Ticketing" } as const;
  if (menus.includes("production") && isSection(pathname, "/production")) {
    return { id: "production", label: "Production" } as const;
  }
  return null;
}
