import type { StaffContext } from "@/lib/auth/staff";
import { isWallOpsAccount } from "@/lib/auth/wall-ops";

export function canViewBandCosts(context: StaffContext): context is Extract<StaffContext,{status:"ok"}> {
  return context.status === "ok" && context.role === "admin" && context.menus.includes("programming") &&
    !isWallOpsAccount({ email: context.email, userId: context.userId, wallOpsUserId: context.venue.wall_ops_user_id });
}
