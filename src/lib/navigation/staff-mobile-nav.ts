import { type StaffMenuId } from "@/lib/auth/menus";
import { staffSidebarSections, type StaffNavigationId } from "./staff-sidebar";

const PRIMARY: readonly StaffMenuId[] = ["dashboard","screens","cameras","programming","booking","server","settings"];
const SHORT: Partial<Record<StaffMenuId,string>> = {
  dashboard:"Home",screens:"LED Wall",cameras:"Room Cam",programming:"Schedule",
  booking:"Booking",server:"Server",settings:"Settings",
};
const EXTRAS: readonly StaffMenuId[] = ["artists","social"];
const mobileMenus = [...PRIMARY,...EXTRAS];

export function staffMobileShortcuts(enabled: readonly StaffMenuId[], current?: StaffNavigationId | null, showArtistCosts = false, allowVertical = false, showSignMaker = false) {
  const available = new Map(staffSidebarSections(enabled, showArtistCosts, allowVertical, showSignMaker).flatMap(({items}) => items.map(item => [item.id,item] as const)));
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
