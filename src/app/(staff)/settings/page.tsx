import Link from "next/link";
import { redirect } from "next/navigation";
import { getStaffContext } from "@/lib/auth/staff";
import { JobPositionEditor } from "@/components/settings/job-position-editor";
import { listJobPositions } from "@/lib/queries/job-positions";
import { CameraSettingsSection, canOpenCameraSettings } from "@/components/settings/camera-settings-section";
import { WorkspaceSettingsPicker } from "@/components/settings/workspace-settings-picker";
import { SettingsForms } from "@/components/settings/settings-forms";
import { WebsiteEmbedCard } from "@/components/settings/website-embed-card";
import { GhlIntegrationsCard } from "@/components/settings/ghl-integrations-card";
import { RolePermissionGuide, StaffDirectory } from "@/components/settings/staff-admin";
import { ServerStationAdminPanel } from "@/components/settings/server-station-admin";
import { getPublicAppUrl, isServiceRoleConfigured } from "@/lib/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { listVenueStaff, withWallOpsMenus } from "@/lib/queries/staff";
import { canManageStaff, canConfigureServerStation, canManageVenueSettings, isMasterAdminEmail } from "@/lib/auth/permissions";
import { isMissingWallOpsColumn, isWallOpsAccount } from "@/lib/auth/wall-ops";
import { isMissingServerStationRelation } from "@/lib/auth/server-station";
import { getServerStationSettings } from "@/lib/server-station/settings";
import { ErrorState } from "@/components/states";
import { ObsClientDownload } from "@/components/screens/obs-client-download";
import { McpAccessCard, type McpAccessCardStatus } from "@/components/settings/mcp-access-card";
import { RunnerAlertsCard } from "@/components/settings/runner-alerts-card";
import { loadRunnerAlertSettings } from "@/lib/runner-alerts/settings";
import { loadActiveMcpKey } from "@/lib/mcp/access-store";
import { TRIVIA_PUBLIC_ORIGIN } from "@/lib/public/urls";
import { joinPublicUrl } from "@/lib/public/urls";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import {
  listIntegrationCredentialsForVenue,
  type StaffIntegrationCredential,
} from "@/lib/integrations/credentials-admin";

export const dynamic = "force-dynamic";

const sections = [
  { id: "account", label: "My account", description: "Profile, appearance, and venue defaults." },
  { id: "staff", label: "Staff & access", description: "Manage staff accounts and see what each role can do." },
  { id: "station", label: "Server Station", description: "Set up station devices, staff PINs, and approved controls." },
  { id: "cameras", label: "Room Cam", description: "Pair the booth Mac, manage sources, and name camera presets." },
  { id: "wall", label: "LED Wall & desktop", description: "Get the Mac app, configure OBS, and manage runner alerts." },
  { id: "integrations", label: "Integrations", description: "Connect the website and other tools to FloBama OS." },
] as const;

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ section?: string | string[] }>;
}) {
  const requested = (await searchParams).section;
  const context = await getStaffContext();
  if (context.status !== "ok") redirect("/login");
  const availableSections = sections.filter(section => section.id !== "cameras" || canOpenCameraSettings(context));
  const selected = availableSections.find((section) => section.id === requested) ?? sections[0];
  const supabase = await createServerSupabaseClient();
  if (!supabase) redirect("/login");

  const showStaff = selected.id === "staff";
  const jobPositions = showStaff ? await listJobPositions(context) : null;
  const showStation = selected.id === "station";
  const showIntegrations = selected.id === "integrations";
  const { members, error, menusReady } = showStaff || showStation || showIntegrations
    ? await listVenueStaff(supabase, context.venue.id)
    : { members: [], error: null, menusReady: true };

  let wallOpsUserId = context.venue.wall_ops_user_id ?? null;
  let wallOpsReady = true;
  if (showStaff && wallOpsUserId === null) {
    const venueRes = await supabase.from("venues").select("wall_ops_user_id").eq("id", context.venue.id).maybeSingle();
    if (venueRes.error && isMissingWallOpsColumn(venueRes.error.message)) {
      wallOpsReady = false;
    } else if (!venueRes.error) {
      wallOpsUserId = venueRes.data?.wall_ops_user_id ?? null;
    }
  }

  // Don't query setup data on the everyday account page.
  const station = showStation ? await Promise.all([
    getServerStationSettings(supabase, context.venue.id),
    supabase.from("led_wall_scenes").select("id, title, server_approved, artist_id")
      .eq("venue_id", context.venue.id).eq("enabled", true).order("title", { ascending: true }),
    supabase.from("led_wall_playlists").select("id, name")
      .eq("venue_id", context.venue.id).is("archived_at", null).order("name", { ascending: true }),
    supabase.from("server_station_devices").select("id, label, last_seen_at, revoked_at")
      .eq("venue_id", context.venue.id).order("created_at", { ascending: false }),
    supabase.from("server_station_pins").select("user_id").eq("venue_id", context.venue.id),
    supabase.from("server_station_operators").select("id, display_name")
      .eq("venue_id", context.venue.id).is("archived_at", null).order("display_name", { ascending: true }),
    supabase.from("server_station_audit_log").select("id, actor_name, action, created_at")
      .eq("venue_id", context.venue.id).order("created_at", { ascending: false }).limit(25),
  ]) : null;
  const [stationConfig, scenesRes, playlistsRes, devicesRes, pinsRes, operatorsRes, auditRes] = station ?? [];

  const pinUserIds = new Set((pinsRes?.data ?? []).map((row) => row.user_id));
  const staffPinOptions = members
    .filter((member) => member.role === "admin" || member.role === "manager" || member.role === "server")
    .map((member) => ({
      userId: member.userId,
      displayName: member.displayName || member.email || "Staff",
      hasPin: pinUserIds.has(member.userId),
    }));

  const serverStationTableMissing =
    stationConfig?.missingTable ||
    Boolean(scenesRes?.error && isMissingServerStationRelation(scenesRes.error.message)) ||
    Boolean(devicesRes?.error && isMissingServerStationRelation(devicesRes.error.message));

  const canManageIntegrationCredentials = canManageStaff(context.role);
  let integrationCredentials: StaffIntegrationCredential[] = [];
  let integrationCredentialsError: string | null = null;
  if (showIntegrations && canManageIntegrationCredentials && isServiceRoleConfigured()) {
    const admin = createServiceRoleClient();
    if (admin) {
      const listed = await listIntegrationCredentialsForVenue(admin, context.venue.id);
      if (listed.ok) integrationCredentials = listed.credentials;
      else integrationCredentialsError = listed.message;
    } else {
      integrationCredentialsError = "Set SUPABASE_SERVICE_ROLE_KEY before managing integration tokens.";
    }
  }

  const canManageMcp = canManageVenueSettings(context.role);
  const canManageAlerts = canManageVenueSettings(context.role);
  const runnerAlerts = selected.id === "wall" && canManageAlerts
    ? await loadRunnerAlertSettings(supabase, context.venue.id)
    : null;
  let mcpStatus: McpAccessCardStatus = {
    configured: false,
    last4: null,
    createdAt: null,
    createdByName: null,
    lastUsedAt: null,
    missingTable: false,
  };
  if (showIntegrations && canManageMcp && isServiceRoleConfigured()) {
    const admin = createServiceRoleClient();
    if (admin) {
      const loaded = await loadActiveMcpKey(admin, context.venue.id);
      const creator = members.find((member) => member.userId === loaded.key?.createdBy);
      mcpStatus = {
        configured: Boolean(loaded.key),
        last4: loaded.key?.last4 ?? null,
        createdAt: loaded.key?.createdAt ?? null,
        createdByName: creator?.displayName || creator?.email || null,
        lastUsedAt: loaded.key?.lastUsedAt ?? null,
        missingTable: loaded.missingTable,
      };
    }
  }

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 sm:space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Settings</h1>
        <p className="mt-1 hidden text-muted-foreground sm:block">Manage your account and how FloBama OS is set up.</p>
      </header>
      <WorkspaceSettingsPicker value={selected.id} sections={availableSections} />
      <div className="grid gap-4 md:grid-cols-[12rem_minmax(0,1fr)] md:gap-6">
        <nav aria-label="Settings sections" className="hidden gap-1 self-start md:flex md:flex-col">
          {availableSections.map((section) => (
            <Link key={section.id} href={section.id === "account" ? "/settings" : `/settings?section=${section.id}`}
              aria-current={section.id === selected.id ? "page" : undefined}
              className="rounded-md px-3 py-2.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground aria-[current=page]:bg-muted aria-[current=page]:font-semibold aria-[current=page]:text-foreground">
              {section.label}
            </Link>
          ))}
        </nav>
        <section aria-labelledby="settings-section-title" className="min-w-0 space-y-6">
          <header className="border-b pb-4">
            <h2 id="settings-section-title" className="text-xl font-semibold">{selected.label}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{selected.description}</p>
          </header>
          {selected.id === "cameras" ? <CameraSettingsSection context={context} /> : null}
          {selected.id === "account" ? <>
            <SettingsForms
              displayName={context.profile?.display_name ?? ""}
              venueName={context.venue.name}
              timeZone={context.venue.timezone}
              role={context.role}
              email={context.email}
            />
          </> : null}
          {selected.id === "staff" ? <>
            {error ? (
              <ErrorState
                title="Could not load staff"
                description={`${error} Apply supabase/migrations/20260908000003_staff_admin.sql if the staff directory function is missing.`}
              />
            ) : (
              <StaffDirectory
                members={withWallOpsMenus(members, wallOpsUserId)}
                currentUserId={context.userId}
                canManage={canManageStaff(context.role)}
                serviceRoleConfigured={isServiceRoleConfigured()}
                menusReady={menusReady}
                wallOpsUserId={wallOpsUserId}
                wallOpsReady={wallOpsReady}
              />
            )}
            {jobPositions ? <JobPositionEditor
              positions={jobPositions.positions}
              ready={jobPositions.ready}
              assignments={jobPositions.assignments}
              staff={members.filter((m) => (m.role === "manager" || m.role === "viewer") &&
                m.userId !== context.userId && !isMasterAdminEmail(m.email) &&
                !isWallOpsAccount({ userId: m.userId, email: m.email, wallOpsUserId })
              ).map((m) => ({ id: m.userId, name: m.displayName, role: m.role === "manager" ? "manager" as const : "viewer" as const }))}
            /> : null}
            <details className="rounded-lg border p-4">
              <summary className="cursor-pointer font-medium">Role and permission guide</summary>
              <div className="mt-4"><RolePermissionGuide /></div>
            </details>
          </> : null}
          {stationConfig ? <>
            <ServerStationAdminPanel
              settings={stationConfig.settings}
              scenes={(scenesRes?.data ?? []).map((scene) => ({
                id: scene.id,
                title: scene.title,
                server_approved: Boolean((scene as { server_approved?: boolean }).server_approved),
                artist_id: (scene as { artist_id?: string | null }).artist_id ?? null,
              }))}
              playlists={playlistsRes?.data ?? []}
              devices={devicesRes?.data ?? []}
              staffOptions={staffPinOptions}
              operators={(operatorsRes?.data ?? []).map((row) => ({
                id: row.id,
                displayName: row.display_name,
              }))}
              operatorsMissing={Boolean(
                operatorsRes?.error && isMissingServerStationRelation(operatorsRes.error.message),
              )}
              audit={auditRes?.data ?? []}
              missingTable={serverStationTableMissing}
              canManage={canConfigureServerStation(context.role)}
            />
          </> : null}
          {selected.id === "wall" ? <>
            <section className="space-y-3 rounded-xl border p-5">
              <h3 className="text-lg font-semibold">FloBama OS for Mac</h3>
              <p className="text-sm text-muted-foreground">
                Use the desktop app to run the LED wall and manage local camera connections. The Mac running the wall or cameras has its own Settings.
              </p>
              <a className="inline-flex rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
                href="/downloads/FloBama-OS-Mac.zip" download="FloBama-OS-Mac.zip">
                Download FloBama OS for Mac
              </a>
            </section>
            {runnerAlerts ? (
              <RunnerAlertsCard
                key={`${runnerAlerts.enabled}:${runnerAlerts.webhookUrls}`}
                enabled={runnerAlerts.enabled}
                webhookUrls={runnerAlerts.webhookUrls}
                missingTable={runnerAlerts.missingTable}
                loadError={runnerAlerts.error}
              />
            ) : null}
            <details className="rounded-lg border p-4">
              <summary className="cursor-pointer font-medium">OBS client setup</summary>
              <div className="mt-4">
            <section className="space-y-3">
              <h2 className="text-lg font-semibold">LED wall OBS client</h2>
              <p className="text-sm text-muted-foreground">
                Use this only on the Mac running OBS. Eject any older FloBama LED OBS disk before installing. Get the pairing token from Screens → OBS Setup.
              </p>
              <ObsClientDownload />
            </section>
              </div>
            </details>
          </> : null}
          {selected.id === "integrations" ? <>
            <WebsiteEmbedCard siteUrl={getPublicAppUrl()} />
            <GhlIntegrationsCard
              integrationCredentials={integrationCredentials}
              canManageIntegrationCredentials={canManageIntegrationCredentials}
              serviceRoleConfigured={isServiceRoleConfigured()}
              apiBaseUrl={getPublicAppUrl()}
              integrationCredentialsError={integrationCredentialsError}
            />
            {canManageMcp ? (
              <McpAccessCard
                endpointUrl={joinPublicUrl(TRIVIA_PUBLIC_ORIGIN, "/api/mcp")}
                status={mcpStatus}
                serviceRoleConfigured={isServiceRoleConfigured()}
              />
            ) : null}
          </> : null}
        </section>
      </div>
    </div>
  );
}
