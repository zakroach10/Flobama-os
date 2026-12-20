"use server";

import { revalidatePath } from "next/cache";
import { getStaffContext } from "@/lib/auth/staff";
import { assignJobPositionSchema, saveJobPositionTemplateSchema } from "@/lib/auth/job-position-template-schema";
import { getWallOpsEmail, isWallOpsAccount } from "@/lib/auth/wall-ops";
import { createServiceRoleClient } from "@/lib/supabase/admin";

export async function saveJobPositionTemplateAction(input: unknown) {
  const context = await getStaffContext();
  if (context.status !== "ok" || context.role !== "admin" || isWallOpsAccount({
    userId: context.userId, email: context.email, wallOpsUserId: context.venue.wall_ops_user_id,
  })) {
    return { ok: false, message: "Only venue admins can manage job positions." };
  }
  const parsed = saveJobPositionTemplateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Check the position details." };
  const admin = createServiceRoleClient();
  if (!admin) return { ok: false, message: "Job Positions is not configured yet." };
  const { draft, id, revision, roleBundle } = parsed.data;
  const { error } = await admin.rpc("job_position_admin_save", {
    p_venue_id: context.venue.id,
    p_actor_id: context.userId,
    p_position_id: id,
    p_revision: revision,
    p_name: draft.name,
    p_menus: draft.menus,
    p_permissions: draft.permissions,
    p_role_bundle: roleBundle,
  });
  if (error) {
    const message = ({
      "23505": "There is already a job position with that name.",
      "40001": "This position changed. Refresh and try again.",
      "42501": "Only venue admins can manage job positions.",
      "55000": "This position cannot be edited while assigned.",
    } as Record<string, string>)[error.code] ?? "Could not save the job position.";
    return { ok: false, message };
  }
  revalidatePath("/settings");
  return { ok: true, message: id ? "Position template updated." : "Position template created." };
}

export async function assignJobPositionAction(input: unknown) {
  const context = await getStaffContext();
  if (context.status !== "ok" || context.role !== "admin" || isWallOpsAccount({
    userId: context.userId, email: context.email, wallOpsUserId: context.venue.wall_ops_user_id,
  })) {
    return { ok: false, message: "Only venue admins can assign job positions." };
  }
  const parsed = assignJobPositionSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Check the assignment." };
  const admin = createServiceRoleClient();
  if (!admin) return { ok: false, message: "Job Positions is not configured yet." };
  const data = parsed.data;
  const { error } = await admin.rpc("job_position_admin_assign", {
    p_venue_id: context.venue.id,
    p_actor_id: context.userId,
    p_target_id: data.userId,
    p_position_id: data.positionId,
    p_revision: data.revision,
    p_expected_position_id: data.expectedPositionId,
    p_wall_ops_email: getWallOpsEmail(),
  });
  if (error) {
    const message = ({
      "40001": "The position or assignment changed. Refresh and try again.",
      "42501": "This position is not allowed for that account or would expand their original role or menus.",
      "55000": "This staff member’s access needs review before making changes.",
    } as Record<string, string>)[error.code] ?? "Could not update the assignment.";
    return { ok: false, message };
  }
  revalidatePath("/settings");
  return { ok: true, message: data.positionId ? "Job Position assigned." : "Original staff access restored." };
}
