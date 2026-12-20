export const WEB_WALL_SECTIONS = [
  { key: "live", label: "Live" },
  { key: "schedule", label: "Schedule & playlists" },
  { key: "scenes", label: "Manage scenes", admin: true },
  { key: "setup", label: "Devices & setup", admin: true },
  { key: "recordings", label: "Recordings", programming: true },
] as const;

export type WebWallSection = (typeof WEB_WALL_SECTIONS)[number]["key"];

export function webWallSections(canConfigure: boolean, canProgram: boolean) {
  return WEB_WALL_SECTIONS.filter((section) =>
    (!("admin" in section) || canConfigure) && (!("programming" in section) || canProgram));
}

export function webWallSection(value: unknown, playlistLink: boolean, canConfigure: boolean, canProgram: boolean): WebWallSection {
  if (!value && playlistLink) return "schedule";
  return webWallSections(canConfigure, canProgram).find((section) => section.key === value)?.key ?? "live";
}

export function webWallHref(section: WebWallSection, playlist?: string) {
  if (section === "live") return "/screens";
  const params = new URLSearchParams({ wall: section });
  if (playlist && section === "schedule") params.set("ledPlaylist", playlist);
  return `/screens?${params}`;
}
