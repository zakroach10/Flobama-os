import { cache } from "react";
import { hasMenu } from "@/lib/auth/menus";
import { requireStaffMenu } from "@/lib/auth/require-menu";
import { getStaffContext } from "@/lib/auth/staff";

/** Memoized only within a React render request; route checks are not authorization for actions. */
export const requireBookingPage = cache(() => requireStaffMenu("booking"));

export async function canReadBookingAction() {
  const context = await getStaffContext();
  return context.status === "ok" && hasMenu(context.menus, "booking");
}
