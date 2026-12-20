import { STAFF_MENUS, type StaffMenuId } from "@/lib/auth/menus";

type Section = { title: string; menus: readonly StaffMenuId[] };
const SECTIONS: readonly Section[] = [
  { title: "Overview", menus: ["dashboard"] },
  { title: "Live operations", menus: ["screens", "cameras", "production", "server", "audience"] },
  { title: "Events & promotion", menus: ["programming", "booking", "artists", "ticketing", "social"] },
  { title: "Venue tools", menus: ["customer", "spoton", "settings"] },
];
const LABELS: Partial<Record<StaffMenuId, string>> = {
  dashboard: "Dashboard",
  screens: "LED Wall",
  programming: "Show Schedule",
  booking: "Booking",
  spoton: "SpotOn Back Office",
  customer: "Customer App",
};

export function staffSidebarLabel(id: StaffMenuId) {
  return LABELS[id] ?? STAFF_MENUS.find((item) => item.id === id)?.label ?? "FloBama OS";
}

export function staffSidebarSections(enabled: readonly StaffMenuId[]) {
  const available = new Set(enabled);
  // This is presentation only; all permissions, URLs and login destinations
  // still come from the shared staff menu registry.
  const menus = new Map(STAFF_MENUS.map((menu) => [menu.id, menu]));
  const grouped = new Set(SECTIONS.flatMap((section) => section.menus));
  const sections = [...SECTIONS.slice(0, -1), {
    title: "Venue tools",
    menus: [...SECTIONS[SECTIONS.length - 1]!.menus, ...STAFF_MENUS.filter((m) => !grouped.has(m.id)).map((m) => m.id)],
  }];
  return sections.map((section) => ({
    title: section.title,
    items: section.menus.flatMap((id) => {
      const menu = menus.get(id);
      return menu && available.has(id) ? [{ ...menu, label: staffSidebarLabel(id) }] : [];
    }),
  })).filter((section) => section.items.length);
}
