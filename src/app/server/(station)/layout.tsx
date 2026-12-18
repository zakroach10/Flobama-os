import { StationProvider } from "@/components/server-station/station-nav";
import { StationScreen } from "@/components/server-station/station-screen";
import { canManageProgramming } from "@/lib/auth/permissions";
import { isOpenAiConfigured } from "@/lib/env";
import { loadServerStationShell } from "@/lib/server-station/load-page";

export default async function ServerStationShellLayout({ children }: { children: React.ReactNode }) {
  const loaded = await loadServerStationShell();
  return (
    <StationProvider
      session={{
        actorName: loaded.gate.actor.displayName,
        authMode: loaded.gate.mode,
        venueId: loaded.gate.venueId,
        wall: loaded.wall,
        supabaseEnv: loaded.supabaseEnv,
        scenes: loaded.approved.scenes,
        artistScenes: loaded.approved.artistScenes,
        houseScenes: loaded.approved.houseScenes,
        playlists: loaded.approved.playlists,
        defaultPlaylistId: loaded.approved.defaultPlaylistId,
        menusEnabled: loaded.menusEnabled,
        canProgram: canManageProgramming(loaded.gate.actor.role),
        assistantConfigured: isOpenAiConfigured(),
        events: loaded.events,
        eventsError: loaded.eventsError,
      }}
    >
      <StationScreen />
      {children}
    </StationProvider>
  );
}
