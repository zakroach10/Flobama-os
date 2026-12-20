import { z } from "zod";
import type { StaffRole } from "@/lib/constants";
import { STAFF_MENU_IDS, normalizeMenuList, type StaffMenuId } from "@/lib/auth/menus";
import {
  authorizeCameraOperate,
  authorizeLedWallActivate,
  authorizeProductionControl,
  authorizeStaffAdmin,
  canManageProgramming,
  isMasterAdminEmail,
} from "@/lib/auth/permissions";
import { isWallOpsAccount } from "@/lib/auth/wall-ops";

export const JOB_POSITION_PERMISSIONS = [
  "programming.edit",
  "cameras.move",
  "production.operate",
  "wall.take",
] as const;
export type JobPositionPermission = (typeof JOB_POSITION_PERMISSIONS)[number];

const permissionMenu: Record<JobPositionPermission, StaffMenuId> = {
  "programming.edit": "programming",
  "cameras.move": "cameras",
  "production.operate": "production",
  "wall.take": "screens",
};

export const jobPositionDraftSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  menus: z.array(z.enum(STAFF_MENU_IDS)).max(STAFF_MENU_IDS.length).transform(normalizeMenuList),
  permissions: z.array(z.enum(JOB_POSITION_PERMISSIONS)).max(JOB_POSITION_PERMISSIONS.length)
    .transform((selected) => JOB_POSITION_PERMISSIONS.filter((permission) => selected.includes(permission))),
}).superRefine((value, ctx) => {
  for (const permission of value.permissions) {
    if (!value.menus.includes(permissionMenu[permission])) {
      ctx.addIssue({ code: "custom", path: ["permissions"], message: `${permission} requires the ${permissionMenu[permission]} menu.` });
    }
  }
});

/** Draft only; these checks must not be used as a substitute for RLS or route authorization. */
export function authorizeJobPositionAssignmentDraft(input: {
  actor: { userId: string; venueId: string; role: StaffRole };
  target: { userId: string; venueId: string; role: StaffRole; email?: string | null };
  positionVenueId: string;
  wallOpsUserId?: string | null;
}) {
  const { actor, target } = input;
  const actorAccess = authorizeStaffAdmin(actor.role);
  if (!actorAccess.allowed) return actorAccess;
  if (actor.venueId !== target.venueId || actor.venueId !== input.positionVenueId) {
    return { allowed: false as const, reason: "Choose a position and staff member from this venue." };
  }
  if (actor.userId === target.userId || target.role === "admin" || isMasterAdminEmail(target.email)) {
    return { allowed: false as const, reason: "Owner and administrator access cannot be assigned through job positions." };
  }
  if ((target.role !== "manager" && target.role !== "viewer") ||
      isWallOpsAccount({ userId: target.userId, email: target.email, wallOpsUserId: input.wallOpsUserId })) {
    return { allowed: false as const, reason: "Dedicated server, audience and wall accounts keep their existing access." };
  }
  return { allowed: true as const };
}

/** Preview only. Each permission requires the menu, the template grant, and the existing role approval. */
export function previewJobPositionPermissions(
  role: StaffRole,
  draft: z.output<typeof jobPositionDraftSchema>,
): JobPositionPermission[] {
  if (role !== "manager" && role !== "viewer") return [];
  const roleAllows: Record<JobPositionPermission, boolean> = {
    "programming.edit": canManageProgramming(role),
    "cameras.move": authorizeCameraOperate(role).allowed,
    "production.operate": authorizeProductionControl(role).allowed,
    "wall.take": authorizeLedWallActivate(role).allowed,
  };
  return draft.permissions.filter((permission) =>
    roleAllows[permission] && draft.menus.includes(permissionMenu[permission]),
  );
}
