import Link from "next/link";
import { CreateEventDialog } from "@/components/events/create-event-dialog";
import { searchActiveArtists } from "@/lib/queries/artists";
import { ADD_EVENT_QUERY, eventDialogHref, newEventDefaults, type EventDialogParams } from "@/lib/events/create-event-dialog";
import { getStaffContext } from "@/lib/auth/staff";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { loadDashboard } from "@/lib/queries/dashboard";
import { artistNames } from "@/lib/queries/events";
import { getLedWallAgentStatus, getLedWallRuntime, listLedWallScenes } from "@/lib/queries/led-wall";
import { listStaffDisplayDevices } from "@/lib/queries/display-devices";
import { listCameraDevices, listCameraSources } from "@/lib/queries/cameras";
import { visibleRoomCameras } from "@/lib/cameras/flobama-room-camera";
import { dashboardRoomSources } from "@/lib/cameras/dashboard-room-view";
import { ROOM_PRESET_SLOT_PATTERN } from "@/lib/cameras/view-labels";
import { roomViewHostEnabled } from "@/lib/cameras/room-view-session";
import { formatVenueDate, formatVenueTime, formatVenueTodayHeading } from "@/lib/timezone";
import { authorizeLedWallActivate, canConfigureCameraConnector, canOperateCameras, canManageProgramming, canManageScreensControls } from "@/lib/auth/permissions";
import { FLO_BAMA_VENUE_ID, type EventStatus } from "@/lib/constants";
import { describeLedRunnerLink, freshestLedRunner } from "@/lib/display-devices/types";
import { isAgentStale, ledSceneKindLabel } from "@/lib/screens/led-wall";
import { Button } from "@/components/ui/button";
import { TodayHeading } from "@/components/dashboard/today-heading";
import { DashboardRoomView, type DashboardRoomCamera } from "@/components/dashboard/dashboard-room-view";
import { LedWallControl } from "@/components/dashboard/led-wall-control";
import { ExportWeekSocialButton } from "@/components/print/export-week-social-button";
import { PrintWeekFlyerButton } from "@/components/print/print-week-flyer-button";
import { StatusBadge } from "@/components/status-badge";
import { redirect } from "next/navigation";
import { ownerProgrammingAttention, ownerShowSummary } from "@/lib/dashboard/owner-overview";
import type { EventRow } from "@/lib/queries/events";
import type { DashboardLedScene } from "@/components/dashboard/led-wall-control";

export const dynamic = "force-dynamic";

const TODAY_CAP = 5;
const UPCOMING_CAP = 5;
const ATTENTION_CAP = 6;

export default async function DashboardPage({searchParams}: {searchParams?: Promise<EventDialogParams>} = {}) {
  const context = await getStaffContext();
  if (context.status !== "ok") redirect("/login");
  const supabase = await createServerSupabaseClient();
  if (!supabase) redirect("/login");

  const allowRoomView = canConfigureCameraConnector(context.role) &&
    roomViewHostEnabled(process.env.FLOBAMA_LAN_ROOM_VIEW, process.env.VERCEL_ENV, context.venue.id);
  const cameraResults = allowRoomView
    ? Promise.all([listCameraSources(supabase, context.venue.id), listCameraDevices(supabase, context.venue.id)])
    : Promise.resolve(null);
  const [{ data, error }, scenesRes, runtimeRes, agentRes, devicesRes, room] = await Promise.all([
    loadDashboard(supabase, context.venue.id, context.venue.timezone),
    listLedWallScenes(supabase, context.venue.id),
    getLedWallRuntime(supabase, context.venue.id),
    getLedWallAgentStatus(supabase, context.venue.id),
    listStaffDisplayDevices(supabase, context.venue.id),
    cameraResults,
  ]);
  const roomSources = room ? visibleRoomCameras(room[0].cameras, context.venue.id) : [];
  const roomDevices = room?.[1].devices ?? [];
  const canControlRoomCamera = allowRoomView && canOperateCameras(context.role) && context.menus.includes("cameras");
  const roomCameras: DashboardRoomCamera[] = dashboardRoomSources(roomSources, roomDevices).map((view) => {
    const camera = roomSources.find(({ id }) => view.id === id);
    if (!canControlRoomCamera || !camera?.supportsPtz ||
        camera.linkStatus === "ndi_pending" || camera.linkStatus === "visca_pending") return view;
    const presets = camera.supportsPresets && camera.capabilities.roomPresetRecall
      ? camera.roomPresets?.filter(({ id, label }) => ROOM_PRESET_SLOT_PATTERN.test(id) && label.trim())
      : undefined;
    return {
      ...view,
      presets,
      movement: { speeds: camera.capabilities.speeds, zoom: camera.supportsZoom },
      externalControlsOn: roomDevices.find(({ id }) => id === camera.deviceId)?.remoteControlEnabled === true,
    };
  });
  const ledMissing = scenesRes.missingTable || runtimeRes.missingTable || agentRes.missingTable;
  const ledError = scenesRes.error || runtimeRes.error || agentRes.error;
  const ledScenes: DashboardLedScene[] = scenesRes.scenes
    .filter((scene) => scene.enabled)
    .map((scene) => ({
      id: scene.id,
      title: scene.title,
      preview: scene.kind === "media" && scene.storage_path && scene.public_url?.startsWith("https://") &&
        (scene.media_kind === "image" || scene.media_kind === "video")
        ? { kind: scene.media_kind, url: scene.public_url } : undefined,
      detail: ledSceneKindLabel({
        kind: scene.kind,
        mediaKind: scene.media_kind,
        obsSceneName: scene.obs_scene_name,
      }),
    }));
  const runner = describeLedRunnerLink(freshestLedRunner(devicesRes.devices), {
    fresh: Boolean(agentRes.agent.lastSeenAt) && !isAgentStale(agentRes.agent.lastSeenAt),
    programScene: agentRes.agent.programScene,
  });
  const canPushUpdate = canManageScreensControls(context.role, context.email, {
    userId: context.userId,
    wallOpsUserId: context.venue.wall_ops_user_id,
  });
  const canOpenSchedule = context.menus.includes("programming");
  const canOpenScreens = context.menus.includes("screens");
  const canOpenArtists = context.menus.includes("artists");
  const canProgram = canOpenSchedule && canManageProgramming(context.role);
  const params = (await searchParams) ?? {};
  const openAdd = canProgram && params[ADD_EVENT_QUERY] === "1";
  const addArtists = openAdd ? (await searchActiveArtists(supabase,context.venue.id,"")).artists : [];
  const now = new Date();
  const timeZone = context.venue.timezone;
  const showOpeningClock = context.venue.id === FLO_BAMA_VENUE_ID;
  const today = data?.today ?? [];
  const upcoming = data?.upcoming ?? [];
  const { inProgress, next } = ownerShowSummary(today, upcoming, now);
  const attention = data ? ownerProgrammingAttention(data) : [];
  const wallIssue = ledMissing ? {
    title: "LED Wall isn’t set up yet",
    detail: "Ask your FloBama admin to finish setup before sending visuals.",
  } : ledError || devicesRes.error ? {
    title: "LED Wall status unavailable",
    detail: "Check the wall at the venue before sending another change.",
  } : !runner.online ? {
    title: "LED Wall connection not confirmed",
    detail: "The wall may still be playing locally. Ask the booth to check the connection.",
  } : null;

  const rowsFor = (events: EventRow[], includeDay = false) => events.map((event) => ({
    id: event.id,
    href: canOpenSchedule ? `/programming/${event.id}` : undefined,
    title: event.title,
    detail: [
      includeDay ? formatVenueDate(event.starts_at, timeZone) : null,
      formatVenueTime(event.starts_at, timeZone),
      ...artistNames(event),
    ].filter(Boolean).join(" · "),
    status: event.status,
  }));

  return (
    <div className="flo-home-dashboard mx-auto flex w-full max-w-[96rem] flex-col gap-3 pb-4 sm:gap-4 sm:pb-6">
      <TodayHeading dateLabel={formatVenueTodayHeading(now, timeZone)} openingClockMs={showOpeningClock ? now.getTime() : undefined}
        action={canProgram ? <Button size="sm" render={<Link href={eventDialogHref("/dashboard",params,true)} scroll={false} prefetch={false} />}>Add event</Button> : undefined} />
      <section aria-label="Today at a glance" className="grid gap-3 sm:grid-cols-2">
        <div className="flo-home-pane rounded-xl border bg-card p-3 sm:p-4">
          <p className="text-sm font-semibold">{inProgress ? "Scheduled now" : "Next up"}</p>
          {error || !data ? (
            <p className="mt-1 text-sm text-muted-foreground">The schedule is unavailable. {canOpenSchedule ? "Try opening Show Schedule." : "Ask your venue team."}</p>
          ) : inProgress || next ? (
            <ShowBrief event={(inProgress ?? next)!} timeZone={timeZone} link={canOpenSchedule} />
          ) : (
            <p className="mt-1 text-sm text-muted-foreground">No published shows coming up.</p>
          )}
          {inProgress && next ? (
            <p className="mt-2 text-sm text-muted-foreground">Next: {next.title} · {formatVenueTime(next.starts_at, timeZone)}</p>
          ) : null}
          {canOpenSchedule && <Link className="mt-2 inline-flex min-h-11 items-center sm:min-h-9 text-sm font-medium text-primary hover:underline" href="/programming">Open Show Schedule</Link>}
        </div>
        <div className="flo-home-pane rounded-xl border bg-card p-3 sm:p-4">
          <p className="text-sm font-semibold">LED Wall</p>
          <p className="mt-1 flex items-center gap-2 text-base font-medium">
            <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${wallIssue ? "bg-amber-500" : "bg-emerald-500"}`} />
            {wallIssue ? wallIssue.title : "Connected"}
          </p>
          <p className="mt-1 break-words text-sm text-muted-foreground">
            {wallIssue ? wallIssue.detail : runner.programScene ? `OBS reported on page load: ${runner.programScene}` : "The wall computer is connected. Check the display to confirm what’s playing."}
          </p>
          <div className="mt-1 flex flex-wrap gap-x-4">
            {canOpenScreens && <Link className="inline-flex min-h-11 items-center sm:min-h-9 text-sm font-medium text-primary hover:underline" href="/screens">{wallIssue ? "Open wall status" : "Open LED Wall"}</Link>}
            {allowRoomView && <a className="inline-flex min-h-11 items-center sm:min-h-9 text-sm font-medium text-primary hover:underline" href="#dashboard-room">Open Room Cam</a>}
          </div>
        </div>
      </section>

      {attention.length > 0 && (
        <details className="flo-home-pane flo-home-pane-alert rounded-xl border border-amber-500/40 bg-card px-4 py-3">
          <summary className="cursor-pointer py-1.5 text-sm font-semibold sm:py-0">Needs attention <span className="ml-1 font-normal text-muted-foreground">{attention.length} {attention.length === 1 ? "event" : "events"} · earliest first</span></summary>
          <ul className="mt-2 divide-y border-t">
            {attention.slice(0, ATTENTION_CAP).map((event) => (
              <li key={event.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium">{event.title}</p>
                  <p className="text-xs text-muted-foreground">{formatVenueDate(event.startsAt, timeZone)} · {event.issues.join(" · ")}</p>
                </div>
                {canOpenSchedule && <Link href={canProgram ? `/programming/${event.id}/edit` : `/programming/${event.id}`} className="inline-flex min-h-11 items-center sm:min-h-9 text-sm text-primary hover:underline">{canProgram ? "Review event" : "View event"}</Link>}
                {canOpenArtists && event.logoArtistId && <Link href={`/artists/${event.logoArtistId}`} className="inline-flex min-h-11 items-center sm:min-h-9 text-sm text-primary hover:underline">Artist profile</Link>}
              </li>
            ))}
          </ul>
          {attention.length > ATTENTION_CAP && <p className="mt-2 text-xs text-muted-foreground">{attention.length - ATTENTION_CAP} more to review in Show Schedule.</p>}
        </details>
      )}

      <div className={`grid items-start gap-3 ${allowRoomView && (data || canOpenScreens) ? "xl:grid-cols-[minmax(0,1.12fr)_minmax(0,1fr)]" : ""}`}>
        {allowRoomView && <div id="dashboard-room" className="min-w-0 scroll-mt-3 lg:scroll-mt-28"><DashboardRoomView cameras={roomCameras} /></div>}
        <div className="grid min-w-0 gap-3">
          {canOpenScreens && !ledMissing && !ledError && (
            <div className="min-w-0">
              <LedWallControl scenes={ledScenes} activeSceneId={runtimeRes.runtime?.active_scene_id ?? null}
                runner={runner} canPushUpdate={canPushUpdate} canActivate={authorizeLedWallActivate(context.role).allowed} setupHref="/screens" />
            </div>
          )}

          {data && <>
          <Panel title="Today’s lineup" href={canOpenSchedule ? "/programming" : undefined} action="Full schedule"
            empty="Nothing on the schedule today." rows={rowsFor(today.slice(0, TODAY_CAP))}
            extra={Math.max(0, today.length - TODAY_CAP)} />
          <Panel title="Upcoming" href={canOpenSchedule ? "/programming" : undefined} action="Full schedule"
            empty="No upcoming events." rows={rowsFor(upcoming.slice(0, UPCOMING_CAP), true)}
            extra={Math.max(0, upcoming.length - UPCOMING_CAP)} />
          </>}
        </div>
      </div>
      {openAdd && <CreateEventDialog defaults={newEventDefaults(timeZone)} artists={addArtists}
        closeHref={eventDialogHref("/dashboard",params,false)} />}
      {data && (
        <details className="flo-home-pane rounded-xl border bg-card px-4 py-3">
          <summary className="cursor-pointer py-1.5 text-sm font-semibold sm:py-0">Reports and exports</summary>
          <div className="mt-3 grid gap-2 sm:grid-cols-3">
            <Stat label="Next 7 days" value={data.nextSevenCount} />
            <Stat label="Upcoming drafts" value={data.upcomingDraftCount} />
            <Stat label="Active artists" value={data.activeArtistCount} />
          </div>
          <div className="mt-3 flex flex-wrap gap-2"><PrintWeekFlyerButton /><ExportWeekSocialButton /></div>
        </details>
      )}
    </div>
  );
}

function ShowBrief({ event, timeZone, link }: { event: EventRow; timeZone: string; link: boolean }) {
  return (
    <div className="mt-1">
      {link ? <Link className="break-words text-lg font-semibold hover:underline" href={`/programming/${event.id}`}>{event.title}</Link>
        : <p className="break-words text-lg font-semibold">{event.title}</p>}
      <p className="text-sm text-muted-foreground">{[formatVenueDate(event.starts_at, timeZone), formatVenueTime(event.starts_at, timeZone), ...artistNames(event)].join(" · ")}</p>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-baseline justify-between gap-3 rounded-lg border bg-card px-3 py-2">
      <p className="truncate text-xs font-medium tracking-wide text-muted-foreground uppercase">{label}</p>
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
    </div>
  );
}

function Panel({
  title,
  href,
  action,
  empty,
  rows,
  extra,
}: {
  title: string;
  href?: string;
  action: string;
  empty: string;
  rows: Array<{ id: string; href?: string; title: string; detail: string; status: EventStatus }>;
  extra: number;
}) {
  return (
    <section className="flo-home-pane min-w-0 rounded-xl border bg-card">
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        {extra > 0 ? <span className="text-xs text-muted-foreground">+{extra} more</span> : null}
        {href && <Link href={href} className="ml-auto inline-flex min-h-10 items-center text-xs font-medium text-primary underline-offset-4 hover:underline sm:min-h-7">{action}</Link>}
      </div>
      {rows.length === 0 ? (
        <p className="px-3 py-3 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="min-h-0 flex-1 divide-y overflow-hidden">
          {rows.map((row) => (
            <li key={row.id}>
              <div className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  {row.href ? <Link href={row.href} className="block break-words py-1 text-sm font-medium hover:underline sm:py-0">{row.title}</Link>
                    : <p className="break-words text-sm font-medium">{row.title}</p>}
                  <p className="break-words text-xs text-muted-foreground">{row.detail}</p>
                </div>
                <StatusBadge status={row.status} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
