import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { isWallOpsAccount } from "@/lib/auth/wall-ops";
import type { getStaffContext } from "@/lib/auth/staff";

type StaffContext = Awaited<ReturnType<typeof getStaffContext>>;

export async function listJobPositions(context: StaffContext) {
  if (context.status !== "ok" || context.role !== "admin" || isWallOpsAccount({
    userId: context.userId, email: context.email, wallOpsUserId: context.venue.wall_ops_user_id,
  })) return null;
  const admin = createServiceRoleClient();
  if (!admin) return { ready: false as const, positions: [], assignments: [] };
  const { data, error } = await admin.rpc("job_position_admin_list", {
    p_venue_id: context.venue.id,
    p_actor_id: context.userId,
  });
  if (error || !data) return { ready: false as const, positions: [], assignments: [] };
  const assignments = await admin.rpc("job_position_admin_assignments", {
    p_venue_id: context.venue.id,
    p_actor_id: context.userId,
  });
  if (assignments.error || !assignments.data) return { ready: false as const, positions: [], assignments: [] };
  return { ready: true as const, positions: data, assignments: assignments.data };
}
