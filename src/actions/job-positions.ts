"use server";

import { revalidatePath } from "next/cache";
import { getStaffContext } from "@/lib/auth/staff";
import { saveJobPositionTemplateSchema } from "@/lib/auth/job-position-template-schema";
import { createServiceRoleClient } from "@/lib/supabase/admin";

export async function saveJobPositionTemplateAction(input: unknown) {
  const context = await getStaffContext();
  if (context.status !== "ok" || context.role !== "admin") {
    return { ok: false, message: "Only venue admins can manage job positions." };
  }
  const parsed = saveJobPositionTemplateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Check the position details." };
  const admin = createServiceRoleClient();
  if (!admin) return { ok: false, message: "Job Positions is not configured yet." };
  const { draft, id, revision } = parsed.data;
  const { error } = await admin.rpc("job_position_admin_save", {
    p_venue_id: context.venue.id,
    p_actor_id: context.userId,
    p_position_id: id,
    p_revision: revision,
    p_name: draft.name,
    p_menus: draft.menus,
    p_permissions: draft.permissions,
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
