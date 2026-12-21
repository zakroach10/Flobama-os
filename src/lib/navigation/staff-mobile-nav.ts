import { type StaffMenuId } from "@/lib/auth/menus";
import { staffSidebarSections, type StaffNavigationId } from "./staff-sidebar";

const PRIMARY: readonly StaffMenuId[] = ["dashboard","screens","cameras","programming","booking","server","production","settings"];
const SHORT: Partial<Record<StaffMenuId,string>> = {
  dashboard:"Home",screens:"LED Wall",cameras:"Room Cam",programming:"Schedule",
  booking:"Booking",server:"Server",production:"Production",settings:"Settings",customer:"Customer",
};
const EXTRAS: readonly StaffMenuId[] = ["audience","artists","ticketing","social","customer"];
const mobileMenus = [...PRIMARY,...EXTRAS];

export function staffMobileShortcuts(enabled: readonly StaffMenuId[], current?: StaffNavigationId | null, showArtistCosts = false) {
  const available = new Map(staffSidebarSections(enabled, showArtistCosts).flatMap(({items}) => items.map(item => [item.id,item] as const)));
  const ordered = mobileMenus.filter(id => available.has(id));
  // Keep destinations stable while moving between pages. The More button is
  // the selected section if a page isn't in the always-visible short list.
  const entries = ordered.slice(0,4).flatMap(id => {
    const menu=available.get(id);
    return menu ? [{...menu, shortLabel: SHORT[id] ?? menu.label}] : [];
  });
  const moreSelected = Boolean(current && available.has(current) && !entries.some(item=>item.id===current));
  return {entries,moreSelected};
}
