import { redirect } from "next/navigation";
import { OccupancySettingsCard } from "@/components/occupancy/occupancy-settings-card";
import { getStaffContext } from "@/lib/auth/staff";
import { SettingsForms } from "@/components/settings/settings-forms";
import { WebsiteEmbedCard } from "@/components/settings/website-embed-card";
import { GhlIntegrationsCard } from "@/components/settings/ghl-integrations-card";
import { RolePermissionGuide, StaffDirectory } from "@/components/settings/staff-admin";
import { ServerStationAdminPanel } from "@/components/settings/server-station-admin";
import { getPublicAppUrl, isServiceRoleConfigured } from "@/lib/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { listVenueStaff, withWallOpsMenus } from "@/lib/queries/staff";
import { canManageStaff, canConfigureServerStation, canManageVenueSettings } from "@/lib/auth/permissions";
import { isMissingWallOpsColumn } from "@/lib/auth/wall-ops";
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

export default async function SettingsPage() {
  const context = await getStaffContext();
  if (context.status !== "ok") redirect("/login");
  const supabase = await createServerSupabaseClient();
  if (!supabase) redirect("/login");

  const { members, error, menusReady } = await listVenueStaff(supabase, context.venue.id);

  let wallOpsUserId = context.venue.wall_ops_user_id ?? null;
  let wallOpsReady = true;
  if (wallOpsUserId === null) {
    const venueRes = await supabase.from("venues").select("wall_ops_user_id").eq("id", context.venue.id).maybeSingle();
    if (venueRes.error && isMissingWallOpsColumn(venueRes.error.message)) {
      wallOpsReady = false;
    } else if (!venueRes.error) {
      wallOpsUserId = venueRes.data?.wall_ops_user_id ?? null;
    }
  }

  const { settings: serverStationSettings, missingTable: serverStationMissing } =
    await getServerStationSettings(supabase, context.venue.id);

  const scenesRes = await supabase
    .from("led_wall_scenes")
    .select("id, title, server_approved, artist_id")
    .eq("venue_id", context.venue.id)
    .eq("enabled", true)
    .order("title", { ascending: true });
  const playlistsRes = await supabase
    .from("led_wall_playlists")
    .select("id, name")
    .eq("venue_id", context.venue.id)
    .is("archived_at", null)
    .order("name", { ascending: true });
  const devicesRes = await supabase
    .from("server_station_devices")
    .select("id, label, last_seen_at, revoked_at")
    .eq("venue_id", context.venue.id)
    .order("created_at", { ascending: false });
  const pinsRes = await supabase
    .from("server_station_pins")
    .select("user_id")
    .eq("venue_id", context.venue.id);
  const operatorsRes = await supabase
    .from("server_station_operators")
    .select("id, display_name")
    .eq("venue_id", context.venue.id)
    .is("archived_at", null)
    .order("display_name", { ascending: true });
  const auditRes = await supabase
    .from("server_station_audit_log")
    .select("id, actor_name, action, created_at")
    .eq("venue_id", context.venue.id)
    .order("created_at", { ascending: false })
    .limit(25);

  const pinUserIds = new Set((pinsRes.data ?? []).map((row) => row.user_id));
  const staffPinOptions = members
    .filter((member) => member.role === "admin" || member.role === "manager" || member.role === "server")
    .map((member) => ({
      userId: member.userId,
      displayName: member.displayName || member.email || "Staff",
      hasPin: pinUserIds.has(member.userId),
    }));

  const serverStationTableMissing =
    serverStationMissing ||
    Boolean(scenesRes.error && isMissingServerStationRelation(scenesRes.error.message)) ||
    Boolean(devicesRes.error && isMissingServerStationRelation(devicesRes.error.message));

  const canManageIntegrationCredentials = canManageStaff(context.role);
  let integrationCredentials: StaffIntegrationCredential[] = [];
  let integrationCredentialsError: string | null = null;
  if (canManageIntegrationCredentials && isServiceRoleConfigured()) {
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
  const runnerAlerts = canManageAlerts
    ? await loadRunnerAlertSettings(supabase, context.venue.id)
    : null;
  const occupancy = canManageAlerts ? await supabase.from("occupancy_settings").select("enabled").eq("venue_id",context.venue.id).maybeSingle() : null;
  let mcpStatus: McpAccessCardStatus = {
    configured: false,
    last4: null,
    createdAt: null,
    createdByName: null,
    lastUsedAt: null,
    missingTable: false,
  };
  if (canManageMcp && isServiceRoleConfigured()) {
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
    <div className="mx-auto max-w-3xl space-y-10">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Settings</h1>
        <p className="text-muted-foreground">Account, roles, and venue defaults for this staff workspace.</p>
      </div>
      <section className="space-y-3 rounded-xl border p-5">
        <h2 className="text-lg font-semibold">FloBama OS for Mac</h2>
        <p className="text-sm text-muted-foreground">
          Control the LED wall, Server Station and production from the desktop. Optional Occupancy uses local NDI analysis.
          Keep the existing Local Runner running; venue permissions still apply.
        </p>
        <a className="inline-flex rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
          href="/downloads/FloBama-OS-Mac.zip?release=0.4.0" download="FloBama-OS-Mac.zip">
          Download FloBama OS 0.4.0 for Mac
        </a>
      </section>
      {occupancy ? <OccupancySettingsCard enabled={occupancy.data?.enabled ?? false} available={!occupancy.error} /> : null}
      {runnerAlerts ? (
        <RunnerAlertsCard
          key={`${runnerAlerts.enabled}:${runnerAlerts.webhookUrls}`}
          enabled={runnerAlerts.enabled}
          webhookUrls={runnerAlerts.webhookUrls}
          missingTable={runnerAlerts.missingTable}
          loadError={runnerAlerts.error}
        />
      ) : null}
      {canManageMcp ? (
        <McpAccessCard
          endpointUrl={joinPublicUrl(TRIVIA_PUBLIC_ORIGIN, "/api/mcp")}
          status={mcpStatus}
          serviceRoleConfigured={isServiceRoleConfigured()}
        />
      ) : null}
      <ServerStationAdminPanel
        settings={serverStationSettings}
        scenes={(scenesRes.data ?? []).map((scene) => ({
          id: scene.id,
          title: scene.title,
          server_approved: Boolean((scene as { server_approved?: boolean }).server_approved),
          artist_id: (scene as { artist_id?: string | null }).artist_id ?? null,
        }))}
        playlists={playlistsRes.data ?? []}
        devices={devicesRes.data ?? []}
        staffOptions={staffPinOptions}
        operators={(operatorsRes.data ?? []).map((row) => ({
          id: row.id,
          displayName: row.display_name,
        }))}
        operatorsMissing={Boolean(
          operatorsRes.error && isMissingServerStationRelation(operatorsRes.error.message),
        )}
        audit={auditRes.data ?? []}
        missingTable={serverStationTableMissing}
        canManage={canConfigureServerStation(context.role)}
      />
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">LED wall OBS client</h2>
        <p className="text-sm text-muted-foreground">
          Download 1.0.2 onto the booth Mac. Eject any older FloBama LED OBS disk first. Terminal must start with FloBama LED OBS 1.0.2, then ask for the token from Screens → OBS Setup.
        </p>
        <ObsClientDownload />
      </section>
      <RolePermissionGuide />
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
      <WebsiteEmbedCard siteUrl={getPublicAppUrl()} />
      <GhlIntegrationsCard
        integrationCredentials={integrationCredentials}
        canManageIntegrationCredentials={canManageIntegrationCredentials}
        serviceRoleConfigured={isServiceRoleConfigured()}
        apiBaseUrl={getPublicAppUrl()}
        integrationCredentialsError={integrationCredentialsError}
      />
      <SettingsForms
        displayName={context.profile?.display_name ?? ""}
        venueName={context.venue.name}
        timeZone={context.venue.timezone}
        role={context.role}
        email={context.email}
      />
    </div>
  );
}
