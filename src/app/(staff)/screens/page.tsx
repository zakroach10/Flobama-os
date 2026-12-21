import Link from "next/link";
import { redirect } from "next/navigation";
import { getStaffContext } from "@/lib/auth/staff";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { authorizeLedWallActivate, canConfigureLedWall, canManageScreensControls } from "@/lib/auth/permissions";
import { isWallOpsShell } from "@/lib/auth/menus";
import { LED_WALL_SQL, TRIVIA_SQL } from "@/lib/constants";
import { getPublicAppUrl, getPublicSupabaseEnv, getTriviaPublicUrl } from "@/lib/env";
import { joinPublicUrl } from "@/lib/public/urls";
import { listArtistLedConfigs, listTodayLedListings } from "@/lib/queries/artist-led";
import { getLedWallAgentStatus, getLedWallRuntime, getLedWallSettings, listLedWallScenes } from "@/lib/queries/led-wall";
import { getStaffDisplayReloadSignal } from "@/lib/queries/display-signals";
import { listStaffLedPlaylistItems, listStaffLedPlaylists } from "@/lib/queries/led-playlists";
import { listStaffMenuSpecials, listStaffPlaylistItems, listStaffPlaylists } from "@/lib/queries/playlists";
import { getStaffTakeover, listStaffScreenAds } from "@/lib/queries/screens";
import { getStaffTriviaSession, listTriviaPacks } from "@/lib/queries/trivia";
import { LedEventSchedulePanel } from "@/components/screens/led-event-schedule-panel";
import { LedPlaylistsPanel } from "@/components/screens/led-playlists-panel";
import { LedPreloadPanel } from "@/components/screens/led-preload-panel";
import { LedSchedulePanel } from "@/components/screens/led-schedule-panel";
import { LedWallPanel, TriviaWallScenePanel } from "@/components/screens/led-wall-panel";
import { PhotoBoothLink } from "@/components/screens/photo-booth-link";
import { PlaylistsPanel } from "@/components/screens/playlists-panel";
import { RefreshWallButton } from "@/components/screens/refresh-wall-button";
import type { ScreensTab } from "@/components/screens/screens-workspace";
import { SpecialsPanel } from "@/components/screens/specials-panel";
import { TakeoverPanel } from "@/components/screens/takeover-panel";
import { TriviaPanel } from "@/components/screens/trivia-panel";
import { VerticalAdsPanel } from "@/components/screens/vertical-ads-panel";
import { WallOpsControlCenter } from "@/components/screens/wall-ops-control-center";
import { DisplayDevicesPanel } from "@/components/screens/display-devices-panel";
import { PerformanceLibraryPanel } from "@/components/screens/performance-library-panel";
import { ErrorState } from "@/components/states";
import { listStaffDisplayDevices } from "@/lib/queries/display-devices";
import {
  getPerformanceLibrarySettings,
  getPerformancePlaybackState,
  listStaffPerformanceRecordings,
} from "@/lib/queries/performance-library";
import { describeLedRunnerLink, freshestLedRunner } from "@/lib/display-devices/types";
import { isAgentStale } from "@/lib/screens/led-wall";
import { listPreloadPins, listPreloadReports, preloadReportSummary } from "@/lib/screens/led-preload-data";
import { authorizePerformanceConfigure, authorizePerformancePlayback } from "@/lib/auth/permissions";
import { triviaWallShareUrl } from "@/lib/trivia/wall-share";
import { webWallHref, webWallSection, webWallSections } from "@/lib/screens/web-wall-navigation";
import { formatVenueTime } from "@/lib/timezone";
import { WallObsVisibilityToggle } from "@/components/screens/wall-obs-visibility";
import { WebWallStudio } from "@/components/screens/web-wall-studio";
import wallLive from "@/components/screens/web-wall-studio.module.css";
import { webWallCue } from "@/lib/screens/web-wall-studio";

export const dynamic = "force-dynamic";

export default async function ScreensPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; playlist?: string; ledPlaylist?: string; wall?: string }>;
}) {
  const context = await getStaffContext();
  if (context.status !== "ok") redirect("/wall?next=/screens&reason=expired");
  const wallOps = isWallOpsShell(context.menus);
  const canProgram = canManageScreensControls(context.role, context.email, {
    userId: context.userId,
    wallOpsUserId: context.venue.wall_ops_user_id,
  });
  const canConfigure = canConfigureLedWall(context.role);
  const supabase = await createServerSupabaseClient();
  if (!supabase) redirect("/wall?next=/screens&reason=expired");

  const params = await searchParams;
  const requested = params.tab;
  const wallSection = webWallSection(params.wall, Boolean(params.ledPlaylist), canConfigure, canProgram);
  const tab: ScreensTab =
    !wallOps && requested === "trivia"
      ? "trivia"
      : canProgram && requested === "vertical"
        ? "vertical"
        : "led";

  const [
    { scenes, missingTable, error: scenesError },
    runtimeRes,
    agentRes,
    settingsRes,
    adsRes,
    takeoverRes,
    packsRes,
    triviaSessionRes,
    playlistsRes,
    specialsRes,
    ledPlaylistsRes,
    displaySignalRes,
    todayLedRes,
    artistLedRes,
    displayDevicesRes,
    preloadPinsRes,
    preloadReportsRes,
    performanceRecordingsRes,
    performanceSettingsRes,
  ] = await Promise.all([
    listLedWallScenes(supabase, context.venue.id),
    getLedWallRuntime(supabase, context.venue.id),
    getLedWallAgentStatus(supabase, context.venue.id),
    getLedWallSettings(supabase, context.venue.id),
    canProgram ? listStaffScreenAds(supabase, context.venue.id) : Promise.resolve(null),
    canProgram ? getStaffTakeover(supabase, context.venue.id) : Promise.resolve(null),
    listTriviaPacks(supabase, context.venue.id),
    getStaffTriviaSession(supabase, context.venue.id),
    canProgram
      ? listStaffPlaylists(supabase, context.venue.id)
      : Promise.resolve({ playlists: [], missingTable: false, error: null }),
    canProgram
      ? listStaffMenuSpecials(supabase, context.venue.id)
      : Promise.resolve({ specials: [], missingTable: false, error: null }),
    listStaffLedPlaylists(supabase, context.venue.id),
    getStaffDisplayReloadSignal(supabase, context.venue.id),
    listTodayLedListings(supabase, context.venue.id, context.venue.timezone),
    listArtistLedConfigs(supabase, context.venue.id),
    listStaffDisplayDevices(supabase, context.venue.id),
    listPreloadPins(supabase, context.venue.id),
    listPreloadReports(supabase, context.venue.id),
    canProgram
      ? listStaffPerformanceRecordings(supabase, context.venue.id)
      : Promise.resolve({ recordings: [], missingTable: false, error: null }),
    canProgram
      ? getPerformanceLibrarySettings(supabase, context.venue.id)
      : Promise.resolve({ settings: null, missingTable: false, error: null }),
  ]);

  if (missingTable || runtimeRes.missingTable || agentRes.missingTable || settingsRes.missingTable) {
    return (
      <ErrorState
        title="Could not load LED wall scenes"
        description={`Apply ${LED_WALL_SQL} in the Supabase SQL editor, then reload Screens.`}
      />
    );
  }
  if (scenesError) return <ErrorState title="Could not load LED wall scenes" description={scenesError} />;
  if (runtimeRes.error) return <ErrorState title="Could not load the active scene" description={runtimeRes.error} />;
  if (agentRes.error) return <ErrorState title="Could not load booth client status" description={agentRes.error} />;
  if (settingsRes.error && canConfigure) {
    return <ErrorState title="Could not load LED wall settings" description={settingsRes.error} />;
  }
  if (todayLedRes.error && !todayLedRes.missingColumn) {
    return <ErrorState title="Could not load today’s LED schedule" description={todayLedRes.error} />;
  }
  if (artistLedRes.error && !artistLedRes.missingColumn) {
    return <ErrorState title="Could not load artist LED configs" description={artistLedRes.error} />;
  }
  const ledSettings = settingsRes.error ? null : settingsRes.settings;
  if (tab === "vertical" && adsRes?.error) return <ErrorState title="Could not load ads" description={adsRes.error} />;
  if (tab === "vertical" && playlistsRes.error) return <ErrorState title="Could not load playlists" description={playlistsRes.error} />;
  if (tab === "vertical" && specialsRes.error) return <ErrorState title="Could not load specials" description={specialsRes.error} />;
  if (ledPlaylistsRes.error) {
    return <ErrorState title="Could not load LED playlists" description={ledPlaylistsRes.error} />;
  }
  if (displaySignalRes.error) {
    return <ErrorState title="Could not load wall refresh status" description={displaySignalRes.error} />;
  }
  if (tab === "trivia" && packsRes.error) {
    return <ErrorState title="Could not load trivia packs" description={packsRes.error} />;
  }
  if (tab === "trivia" && triviaSessionRes.error) {
    return <ErrorState title="Could not load trivia session" description={triviaSessionRes.error} />;
  }

  const activePlaylist =
    playlistsRes.playlists.find((playlist) => playlist.is_active) ?? playlistsRes.playlists[0] ?? null;
  const selectedPlaylist =
    playlistsRes.playlists.find((playlist) => playlist.id === params.playlist) ?? activePlaylist;
  const itemsRes =
    canProgram && selectedPlaylist && !playlistsRes.missingTable
      ? await listStaffPlaylistItems(supabase, context.venue.id, selectedPlaylist.id)
      : { items: [], missingTable: playlistsRes.missingTable, error: null as string | null };
  if (tab === "vertical" && itemsRes.error) return <ErrorState title="Could not load playlist items" description={itemsRes.error} />;

  const activeLedPlaylistId = runtimeRes.runtime?.active_playlist_id ?? null;
  const selectedLedPlaylist =
    ledPlaylistsRes.playlists.find((playlist) => playlist.id === params.ledPlaylist) ??
    ledPlaylistsRes.playlists.find((playlist) => playlist.id === activeLedPlaylistId) ??
    ledPlaylistsRes.playlists[0] ??
    null;
  const ledItemsRes =
    selectedLedPlaylist && !ledPlaylistsRes.missingTable
      ? await listStaffLedPlaylistItems(supabase, context.venue.id, selectedLedPlaylist.id)
      : { items: [], missingTable: ledPlaylistsRes.missingTable, error: null as string | null };
  if ((wallOps || (tab === "led" && wallSection === "schedule")) && ledItemsRes.error) {
    return <ErrorState title="Could not load LED playlist items" description={ledItemsRes.error} />;
  }

  const supabaseEnv = getPublicSupabaseEnv();
  const displayUrl = joinPublicUrl(getPublicAppUrl(), "/display/led");
  const timerUrl = joinPublicUrl(getPublicAppUrl(), "/display/timer");
  const joinBaseUrl = joinPublicUrl(getTriviaPublicUrl(), "/play");
  const triviaWallUrl = triviaWallShareUrl(getTriviaPublicUrl(), context.venue.id);
  const verticalDisplayUrl = joinPublicUrl(getPublicAppUrl(), "/display/vertical");
  const photoBoothUrl = joinPublicUrl(getPublicAppUrl(), "/display/photo-booth");
  const activeSceneId = activeLedPlaylistId ? null : (runtimeRes.runtime?.active_scene_id ?? null);
  const freshestRunner = freshestLedRunner(displayDevicesRes.devices);
  const runner = describeLedRunnerLink(freshestRunner, {
    fresh: Boolean(agentRes.agent.lastSeenAt) && !isAgentStale(agentRes.agent.lastSeenAt),
    programScene: agentRes.agent.programScene,
  });
  const performancePlaybackRes = freshestRunner
    ? await getPerformancePlaybackState(supabase, freshestRunner.id)
    : { state: null, missingTable: false, error: null as string | null };
  const canPerformanceConfigure = authorizePerformanceConfigure(context.role).allowed;
  const canPerformancePlayback = authorizePerformancePlayback(context.role, context.email, {
    userId: context.userId,
    wallOpsUserId: context.venue.wall_ops_user_id,
  }).allowed;

  const preloadScenes = scenes.flatMap((scene) => {
    if (!scene.enabled || scene.kind !== "media") return [];
    if (scene.media_kind !== "image" && scene.media_kind !== "video") return [];
    if (!scene.public_url) return [];
    return [{ id: scene.id, title: scene.title, mediaKind: scene.media_kind }];
  });
  const preloadReports = preloadReportSummary(preloadReportsRes.reports);
  const preloadMissingTable = preloadPinsRes.missingTable || preloadReportsRes.missingTable;

  if (wallOps) {
    return (
      <WallOpsControlCenter
        scenes={scenes}
        activeSceneId={activeSceneId}
        activePlaylistId={activeLedPlaylistId}
        defaultPlaylistId={ledSettings?.default_playlist_id ?? null}
        playlists={ledPlaylistsRes.playlists}
        listings={todayLedRes.listings}
        artistConfigs={artistLedRes.configs}
        agent={agentRes.agent}
        runner={runner}
        refreshMissing={displaySignalRes.missingTable}
        lastRefreshAt={displaySignalRes.signal?.reloadRequestedAt ?? null}
        timeZone={context.venue.timezone}
        venueId={context.venue.id}
        supabaseEnv={supabaseEnv}
        triviaWallUrl={triviaWallUrl}
        preloadScenes={preloadScenes}
        preloadPinnedIds={preloadPinsRes.sceneIds}
        preloadReports={preloadReports}
        preloadMissingTable={preloadMissingTable}
      />
    );
  }

  const selectedScene = scenes.find((scene) => scene.id === activeSceneId);
  const houseAdRoll = ledPlaylistsRes.playlists.find((playlist) => playlist.id === ledSettings?.default_playlist_id);
  const selectedProgram = ledPlaylistsRes.playlists.find((playlist) => playlist.id === activeLedPlaylistId);
  const nextShow = todayLedRes.listings.find((listing) => Date.parse(listing.startsAt) > Date.now());
  const refresh = <RefreshWallButton missingTable={displaySignalRes.missingTable} lastRequestedAt={displaySignalRes.signal?.reloadRequestedAt ?? null} />;

  if (tab === "led" && wallSection === "live") {
    return (
      <div className={wallLive.page} aria-label="LED Wall">
        <h1 className="sr-only">LED Wall</h1>
        <WebWallStudio
          cues={scenes.filter((scene) => scene.enabled && scene.kind !== "trivia").map((scene) =>
            webWallCue(scene, context.venue.id, (path) => supabase.storage.from("screen-ads").getPublicUrl(path).data.publicUrl),
          )}
          currentSceneId={activeSceneId}
          currentPlaylistId={activeLedPlaylistId}
          adRoll={houseAdRoll ? { id: houseAdRoll.id, name: houseAdRoll.name } : null}
          currentLabel={selectedScene?.title ?? selectedProgram?.name ?? "Nothing selected"}
          runnerLabel={runner.label}
          runnerOnline={runner.online}
          obsProgram={runner.online ? runner.programScene : null}
          nextShow={nextShow ? `${formatVenueTime(nextShow.startsAt, context.venue.timezone)} · ${nextShow.title}` : "No later shows today"}
          scheduleHref={webWallHref("schedule")}
          canTake={authorizeLedWallActivate(context.role).allowed}
          hostedPlaybackEnabled={displaySignalRes.signal?.hostedLedPublicEnabled !== false}
        />
        <nav className={wallLive.navigation} aria-label="LED Wall sections">
          <Link href={webWallHref("schedule")} className={wallLive.utility}>Schedule</Link>
          {canConfigure && <Link href="/screens/media" className={wallLive.utility}>Media Library</Link>}
          <details className={wallLive.overflowMenu}>
            <summary className={wallLive.utility}>Wall tools</summary>
            <div className={wallLive.toolbox}>
              <WallObsVisibilityToggle />
              {webWallSections(canConfigure, canProgram).filter(({ key }) => key !== "live" && key !== "schedule").map(({ key, label }) => (
                <Link key={key} href={webWallHref(key, params.ledPlaylist)} className={wallLive.utility}>{label}</Link>
              ))}
              {authorizeLedWallActivate(context.role).allowed && !canConfigure && <div className="p-2">{refresh}</div>}
            </div>
          </details>
        </nav>
      </div>
    );
  }

  const ledSections = (
      <div className="min-w-0 space-y-3 sm:space-y-4">
        <nav aria-label="LED Wall sections" className="grid min-w-0 grid-cols-2 gap-1 rounded-lg border bg-card p-1 sm:flex sm:flex-wrap">
          {webWallSections(canConfigure, canProgram).map(({ key, label }) => (
            <Link key={key} href={webWallHref(key, params.ledPlaylist)}
              aria-current={key === wallSection ? "page" : undefined}
              className="inline-flex min-h-11 min-w-0 items-center justify-center rounded-md px-2 py-1 text-center text-sm leading-tight font-medium wrap-anywhere text-muted-foreground hover:text-foreground aria-[current=page]:bg-muted aria-[current=page]:text-foreground sm:px-3">
              {label}
            </Link>
          ))}
        </nav>
        {(wallSection === "scenes" || wallSection === "setup" || wallSection === "schedule") && (
          <details className="rounded-lg border bg-card px-3">
            <summary className="cursor-pointer py-2 text-sm font-medium">View options</summary>
            <WallObsVisibilityToggle />
          </details>
        )}
        {canConfigure && (wallSection === "scenes" || wallSection === "schedule") && <LedEventSchedulePanel />}
        {(wallSection === "scenes" || wallSection === "setup") && (
        <LedWallPanel
          view={wallSection === "setup" ? "setup" : "scenes"}
          scenes={scenes}
          activeSceneId={activeSceneId}
          agent={agentRes.agent}
          canConfigure={canConfigure}
          mediaObsSceneName={ledSettings?.media_obs_scene_name ?? ""}
          tokenIssuedAt={ledSettings?.agent_token_issued_at ?? null}
          venueId={context.venue.id}
          displayUrl={displayUrl}
          timerUrl={timerUrl}
          timerObsSceneName={ledSettings?.timer_obs_scene_name ?? ""}
          timerReturnObsSceneName={ledSettings?.timer_return_obs_scene_name ?? ""}
          supabaseEnv={supabaseEnv}
        />
        )}
        {wallSection === "schedule" && <>
        <LedSchedulePanel
          listings={todayLedRes.listings}
          artistConfigs={artistLedRes.configs}
          playlists={ledPlaylistsRes.playlists}
          defaultPlaylistId={ledSettings?.default_playlist_id ?? null}
          activeSceneId={activeSceneId}
          activePlaylistId={activeLedPlaylistId}
          missingColumn={todayLedRes.missingColumn || artistLedRes.missingColumn}
          canConfigure={canConfigure}
          timeZone={context.venue.timezone}
        />
        <LedPlaylistsPanel
          playlists={ledPlaylistsRes.playlists}
          items={ledItemsRes.items}
          scenes={scenes}
          selectedPlaylistId={selectedLedPlaylist?.id ?? null}
          activePlaylistId={activeLedPlaylistId}
          missingTable={ledPlaylistsRes.missingTable}
          canConfigure={canConfigure}
        />
        </>}
        {wallSection === "setup" && <>
          <section className="space-y-2 rounded-xl border bg-card p-4">
            <h2 className="text-lg font-semibold">Display connection</h2>
            {refresh}
          </section>
        {canConfigure ? (
          <DisplayDevicesPanel
            devices={displayDevicesRes.devices}
            missingTable={displayDevicesRes.missingTable}
            canConfigure={canConfigure}
            apiBase={getPublicAppUrl()}
            hostedLedPublicEnabled={displaySignalRes.signal?.hostedLedPublicEnabled !== false}
            hostedVerticalPublicEnabled={
              displaySignalRes.signal?.hostedVerticalPublicEnabled !== false
            }
            signalsMissingTable={displaySignalRes.missingTable}
          />
        ) : null}
        <LedPreloadPanel
          scenes={preloadScenes}
          pinnedIds={preloadPinsRes.sceneIds}
          reports={preloadReports}
          missingTable={preloadMissingTable}
        />
        </>}
        {wallSection === "recordings" && <>
        {canProgram ? (
          <PerformanceLibraryPanel
            recordings={performanceRecordingsRes.recordings}
            missingTable={
              performanceRecordingsRes.missingTable || performanceSettingsRes.missingTable
            }
            listError={
              performanceRecordingsRes.missingTable
                ? null
                : performanceRecordingsRes.error || performanceSettingsRes.error
            }
            settings={performanceSettingsRes.settings}
            playback={performancePlaybackRes.state}
            ledRunner={freshestRunner}
            canConfigure={canPerformanceConfigure}
            canPlayback={canPerformancePlayback}
          />
        ) : null}
        </>}
      </div>
  );

  return (
    <div className="mx-auto w-full min-w-0 max-w-6xl space-y-4 pb-6 sm:space-y-5">
      <header className="flex flex-col items-start justify-between gap-2 sm:flex-row sm:gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{tab === "led" ? "LED Wall" : tab === "vertical" ? "Vertical Screens" : "Trivia"}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{tab === "led" ? "Run the wall, plan what plays next, and manage your displays." : tab === "vertical" ? "Manage portrait displays, ads, and specials." : "Manage the trivia game and its wall display."}</p>
        </div>
        {canConfigure && <Link href="/screens/media" className="inline-flex min-h-11 items-center rounded-md border px-3 text-sm font-medium hover:bg-muted">Media Library</Link>}
      </header>

      {tab === "led" && ledSections}
      {tab === "vertical" && canProgram && adsRes && takeoverRes && (
            <>
              <PhotoBoothLink url={photoBoothUrl} />
              <TakeoverPanel
                ads={adsRes.ads}
                takeover={takeoverRes.takeover}
                missingTable={takeoverRes.missingTable}
                venueId={context.venue.id}
                supabaseEnv={supabaseEnv}
              />
              <SpecialsPanel
                specials={specialsRes.specials}
                venueId={context.venue.id}
                activePlaylistId={activePlaylist?.id ?? null}
                missingTable={specialsRes.missingTable || playlistsRes.missingTable}
                supabaseEnv={supabaseEnv}
              />
              <PlaylistsPanel
                playlists={playlistsRes.playlists}
                items={itemsRes.items}
                selectedPlaylistId={selectedPlaylist?.id ?? null}
                venueId={context.venue.id}
                displayUrl={verticalDisplayUrl}
                missingTable={playlistsRes.missingTable}
                supabaseEnv={supabaseEnv}
              />
              {playlistsRes.missingTable ? (
                <VerticalAdsPanel
                  ads={adsRes.ads}
                  venueId={context.venue.id}
                  displayUrl={verticalDisplayUrl}
                  supabaseEnv={supabaseEnv}
                />
              ) : null}
            </>
      )}
      {tab === "trivia" && <>
          <TriviaPanel
            packs={packsRes.packs}
            session={triviaSessionRes.session}
            missingTable={packsRes.missingTable || triviaSessionRes.missingTable}
            canConfigure={canProgram}
            joinBaseUrl={joinBaseUrl}
            venueId={context.venue.id}
            supabaseEnv={supabaseEnv}
            shareUrl={triviaWallUrl}
          />
          {canConfigure && <TriviaWallScenePanel scenes={scenes} />}
      </>}
      {tab === "trivia" && packsRes.missingTable ? (
        <p className="text-sm text-muted-foreground">
          Trivia needs {TRIVIA_SQL} applied on the hosted Supabase project.
        </p>
      ) : null}
    </div>
  );
}
