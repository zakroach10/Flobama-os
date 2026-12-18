import { canAccessServerStation, canConfigureCameraConnector, canManageVenueSettings, canOperateCameras } from "@/lib/auth/permissions";
import { hasMenu, type StaffMenuId } from "@/lib/auth/menus";
import type { StaffRole } from "@/lib/constants";
import { menuKeyForServerStationPath, type ServerStationMenusEnabled } from "@/lib/server-station/features";

export const DESKTOP_MODULES = {
  wall: { path: "/screens", label: "LED Wall", menu: "screens" },
  server: { path: "/server", label: "Server Station", menu: "server" },
  stationWall: { path: "/server/wall", label: "Approved Wall Visuals", menu: "server" },
  upload: { path: "/server/upload", label: "Media Uploads", menu: "server" },
  cameras: { path: "/cameras", label: "Cameras", menu: "cameras" },
  production: { path: "/production", label: "Production", menu: "production" },
  events: { path: "/server/events", label: "Events", menu: "server" },
  timer: { path: "/server/timer", label: "Timer", menu: "server" },
  message: { path: "/server/message", label: "Announcements", menu: "server" },
  performances: { path: "/server/performances", label: "Performances", menu: "server" },
  specials: { path: "/server/specials", label: "Specials", menu: "server" },
  birthday: { path: "/server/birthday", label: "Birthday", menu: "server" },
  food: { path: "/server/food-challenge", label: "Food Challenge", menu: "server" },
  youtube: { path: "/server/youtube", label: "YouTube", menu: "server" },
  active: { path: "/server/active", label: "Active Wall", menu: "server" },
  admin: { path: "/settings", label: "Venue Settings", menu: "settings" },
} as const satisfies Record<string, { path: string; label: string; menu: StaffMenuId }>;

export type DesktopModule = keyof typeof DESKTOP_MODULES;
export function desktopPermissions(role: StaffRole, menus: readonly StaffMenuId[], stationMenus?: ServerStationMenusEnabled | null) {
  const enabled = (Object.keys(DESKTOP_MODULES) as DesktopModule[]).filter((key) => {
    const { menu, path } = DESKTOP_MODULES[key];
    if (!hasMenu(menus, menu)) return false;
    if (menu !== "server") return true;
    if (!canAccessServerStation(role)) return false;
    const stationKey = menuKeyForServerStationPath(path);
    return !stationKey || (stationMenus !== null && stationMenus?.[stationKey] !== false);
  });
  return {
    modules: enabled,
    occupancy: hasMenu(menus, "cameras") && canOperateCameras(role),
    configureOccupancy: canConfigureCameraConnector(role) && hasMenu(menus, "cameras"),
    localSettings: canManageVenueSettings(role) && hasMenu(menus, "settings"),
    configureRunner: canManageVenueSettings(role) && hasMenu(menus, "screens"),
    runnerStatus: hasMenu(menus, "screens") || hasMenu(menus, "production") || hasMenu(menus, "cameras"),
  };
}
