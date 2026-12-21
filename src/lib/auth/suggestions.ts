import { isAudienceOnlyShell, isWallOpsShell } from "@/lib/auth/menus";
import { isMasterAdminEmail } from "@/lib/auth/permissions";
import type { StaffContext } from "@/lib/auth/staff";

type Staff = Extract<StaffContext, { status: "ok" }>;

export function canSubmitSuggestions(context: StaffContext): context is Staff {
  return context.status === "ok" && context.menus.length > 0 &&
    context.role !== "server" && context.role !== "interactor" &&
    !isWallOpsShell(context.menus) && !isAudienceOnlyShell(context.menus);
}

export function canReviewSuggestions(context: StaffContext): context is Staff & { role: "admin" } {
  return canSubmitSuggestions(context) && context.role === "admin" && isMasterAdminEmail(context.email);
}
