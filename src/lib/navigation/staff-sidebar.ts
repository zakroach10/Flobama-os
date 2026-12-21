import { STAFF_MENUS, menuForPath, type StaffMenuId } from "@/lib/auth/menus";

import { SIGN_MAKER } from "@/lib/sign-maker";

import { STAFF_BETA_MENU_IDS, TRIVIA, VERTICAL_SCREENS } from "./staff-beta";

type Section = { title: string; menus: readonly StaffMenuId[] };
const SECTIONS: readonly Section[] = [
  { title: "Overview", menus: ["dashboard"] },
  { title: "Live operations", menus: ["screens", "cameras", "server"] },
  { title: "Events & promotion", menus: ["programming", "booking", "artists", "social"] },
  { title: "Venue tools", menus: ["spoton", "settings"] },
  { title: "Beta", menus: STAFF_BETA_MENU_IDS },
];
const LABELS: Partial<Record<StaffMenuId, string>> = {
  dashboard: "Dashboard",
  screens: "LED Wall",
  programming: "Show Schedule",
  booking: "Booking",
  spoton: "SpotOn Back Office",
  customer: "Customer App",
};

export const ARTIST_COSTS = { id: "artistCosts", label: "Artist Costs", href: "/programming/history" } as const;
export type StaffNavigationId = StaffMenuId | typeof ARTIST_COSTS.id | typeof VERTICAL_SCREENS.id | typeof TRIVIA.id | typeof SIGN_MAKER.id;
type NavigationItem = (typeof STAFF_MENUS)[number] | ((typeof ARTIST_COSTS | typeof VERTICAL_SCREENS | typeof TRIVIA | typeof SIGN_MAKER) & { external?: false });

export function staffNavigationForPath(pathname: string, showArtistCosts = false): StaffNavigationId | null {
  const path = pathname.split("?")[0];
  if (path === SIGN_MAKER.href) return SIGN_MAKER.id;
  if (path === "/screens") {
    const tab = new URLSearchParams(pathname.split("?")[1]).get("tab");
    if (tab === "vertical") return VERTICAL_SCREENS.id;
    if (tab === "trivia") return TRIVIA.id;
  }
  if (showArtistCosts && (path === ARTIST_COSTS.href || path?.startsWith(`${ARTIST_COSTS.href}/`))) return ARTIST_COSTS.id;
  return menuForPath(pathname);
}

export function staffSidebarLabel(id: StaffNavigationId) {
  if (id === SIGN_MAKER.id) return SIGN_MAKER.label;
  if (id === ARTIST_COSTS.id) return ARTIST_COSTS.label;
  if (id === VERTICAL_SCREENS.id) return VERTICAL_SCREENS.label;
  if (id === TRIVIA.id) return TRIVIA.label;
  return LABELS[id] ?? STAFF_MENUS.find((item) => item.id === id)?.label ?? "FloBama OS";
}

export function staffSidebarSections(enabled: readonly StaffMenuId[], showArtistCosts = false, allowVertical = false, showSignMaker = false) {
  const available = new Set(enabled);
  // Presentation only. Existing routes, permissions, and role defaults stay unchanged.
  const menus = new Map(STAFF_MENUS.map((menu) => [menu.id, menu]));
  const grouped = new Set(SECTIONS.flatMap((section) => section.menus));
  const other = STAFF_MENUS.filter((menu) => !grouped.has(menu.id)).map((menu) => menu.id);
  return SECTIONS.map((section) => {
    const ids = section.title === "Venue tools" ? [...section.menus, ...other] : section.menus;
    const items = ids.flatMap<NavigationItem>((id) => {
      const menu = menus.get(id);
      if (!menu || !available.has(id)) return [];
      const item = { ...menu, label: staffSidebarLabel(id) };
      return id === "programming" && showArtistCosts ? [item, ARTIST_COSTS] : [item];
    });
    if (section.title === "Venue tools" && showSignMaker) items.unshift(SIGN_MAKER);
    if (section.title === "Beta" && available.has("screens")) {
      items.splice(available.has("customer") ? 1 : 0, 0, ...(allowVertical ? [VERTICAL_SCREENS, TRIVIA] : [TRIVIA]));
    }
    return { title: section.title, items };
  }).filter((section) => section.items.length);
}
