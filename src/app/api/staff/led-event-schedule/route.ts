import { getStaffContext } from "@/lib/auth/staff";
import { isLedScheduleWeek } from "@/lib/screens/led-event-schedule";
import { canCreateLedEventSchedule, loadLedEventSchedule } from "@/lib/screens/led-event-schedule-data";
import { renderLedEventScheduleImage } from "@/lib/screens/led-event-schedule-image";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const staff = await getStaffContext();
  if (staff.status !== "ok") return new Response(null, { status: 401 });
  if (!canCreateLedEventSchedule(staff)) return new Response(null, { status: 403 });
  const params = new URL(request.url).searchParams;
  const week = params.get("week");
  const revision = params.get("revision");
  const rawPage = params.get("page");
  if (!isLedScheduleWeek(week) || !revision || !/^[a-f0-9]{64}$/.test(revision) || !rawPage || !/^\d{1,2}$/.test(rawPage)) {
    return new Response(null, { status: 400 });
  }
  const pageIndex = Number(rawPage) - 1;
  try {
    const schedule = await loadLedEventSchedule(staff, week);
    if (revision !== schedule.revision) return new Response(null, { status: 409 });
    if (pageIndex < 0 || !schedule.pages[pageIndex]) return new Response(null, { status: 404 });
    return await renderLedEventScheduleImage(schedule, pageIndex);
  } catch {
    return new Response(null, { status: 503 });
  }
}
