import { headers } from "next/headers";
import type { Metadata } from "next";
import { cache } from "react";
import { redirect } from "next/navigation";
import { canViewBandCosts } from "@/lib/auth/band-costs";
import { canSubmitSuggestions } from "@/lib/auth/suggestions";
import { getStaffContext } from "@/lib/auth/staff";
import { isOpenAiConfigured, isSupabaseConfigured, missingPublicEnvNames } from "@/lib/env";
import { SetupRequired } from "@/components/states";
import { ErrorState } from "@/components/states";
import { RoomPreviewContinuity } from "@/components/cameras/shared-room-preview";
import { AppShell } from "@/components/layout/app-shell";
import { StaffAssistant } from "@/components/assistant/staff-assistant";
import { WallOpsPwaRegister } from "@/components/pwa/wall-ops-pwa-register";
import { showStaffAssistant } from "@/lib/assistant/access";
import { authorizeLedWallActivate, canManageProgramming, canManageScreensControls } from "@/lib/auth/permissions";
import { STAFF_ROLE_LABELS } from "@/lib/constants";
import { firstMenuHref, isAudienceOnlyShell, isWallOpsShell } from "@/lib/auth/menus";
import { WALL_OPS_HOME_PATH, WALL_OPS_LOGIN_PATH } from "@/lib/auth/wall-ops";
import { canUseSignMaker } from "@/lib/sign-maker";
import { safeInternalPath } from "@/lib/auth/redirects";

export const dynamic = "force-dynamic";
const getLayoutStaff = cache(getStaffContext);
export async function generateMetadata(): Promise<Metadata> {
  if (!isSupabaseConfigured()) return {};
  const staff = await getLayoutStaff();
  if (staff.status !== "ok" || isWallOpsShell(staff.menus) || isAudienceOnlyShell(staff.menus)) return {};
  return {
    title: "FloBama OS",
    manifest: "/staff.webmanifest",
    icons: { apple: [{url:"/icons/flobama-os-180.png",sizes:"180x180",type:"image/png"}] },
  };
}

function unauthenticatedRedirect(pathname: string) {
  if (pathname === WALL_OPS_HOME_PATH || pathname.startsWith(`${WALL_OPS_HOME_PATH}/`)) {
    return `${WALL_OPS_LOGIN_PATH}?next=${encodeURIComponent(WALL_OPS_HOME_PATH)}&reason=expired`;
  }
  const next = safeInternalPath(pathname, "/dashboard");
  return `/login?next=${encodeURIComponent(next)}`;
}

export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  if (!isSupabaseConfigured()) {
    return <SetupRequired missing={missingPublicEnvNames()} />;
  }

  const headerStore = await headers();
  const pathname = headerStore.get("x-pathname") || headerStore.get("next-url") || "/dashboard";

  const context = await getLayoutStaff();
  if (context.status === "unauthenticated") {
    redirect(unauthenticatedRedirect(pathname));
  }
  if (context.status === "denied") {
    redirect("/access-denied");
  }
  if (context.status === "error" || context.status === "unconfigured") {
    return (
      <div className="p-8">
        <ErrorState
          title="Could not load staff session"
          description={context.status === "error" ? context.message : "Supabase is not configured."}
        />
      </div>
    );
  }

  const wallOps = isWallOpsShell(context.menus);

  return (
    <RoomPreviewContinuity>
    <AppShell
      venueName={context.venue.name}
      roleLabel={STAFF_ROLE_LABELS[context.role]}
      userLabel={context.profile?.display_name || context.email || "Staff"}
      menus={context.menus}
      showSignMaker={canUseSignMaker(context)}
      showSuggestions={canSubmitSuggestions(context)}
      showArtistCosts={canViewBandCosts(context)}
      allowVerticalTool={canManageScreensControls(context.role, context.email, {
        userId: context.userId, wallOpsUserId: context.venue.wall_ops_user_id,
      })}
      notificationScope={context.menus.includes("screens") || (context.menus.includes("programming") && canManageProgramming(context.role))
        ? `${context.venue.id}:${context.userId}:${context.role}` : undefined}
      homeHref={firstMenuHref(context.menus) ?? "/no-menus"}
    >
      {wallOps ? <WallOpsPwaRegister /> : null}
      {children}
      {showStaffAssistant(context.menus, context.role) ? (
        <StaffAssistant
          canProgram={canManageProgramming(context.role)}
          canChangeWall={authorizeLedWallActivate(context.role).allowed}
          configured={isOpenAiConfigured()}
        />
      ) : null}
    </AppShell>
    </RoomPreviewContinuity>
  );
}
