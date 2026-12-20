import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import type { getStaffContext } from "@/lib/auth/staff";

type StaffContext = Awaited<ReturnType<typeof getStaffContext>>;

export async function listJobPositions(context: StaffContext) {
  if (context.status !== "ok" || context.role !== "admin") return null;
  const admin = createServiceRoleClient();
  if (!admin) return { ready: false as const, positions: [] };
  const { data, error } = await admin.rpc("job_position_admin_list", {
    p_venue_id: context.venue.id,
    p_actor_id: context.userId,
  });
  if (error || !data) return { ready: false as const, positions: [] };
  return { ready: true as const, positions: data };
}
