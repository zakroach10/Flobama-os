import { redirect } from "next/navigation";
import { getStaffContext } from "@/lib/auth/staff";
import { canConfigureCameraConnector, canOperateCameras } from "@/lib/auth/permissions";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { presetsSchema, parseTaughtZones } from "@/lib/occupancy/schema";
import { OccupancyWorkspace } from "@/components/occupancy/occupancy-workspace";

export const dynamic = "force-dynamic";

export default async function OccupancyPage({searchParams}:{searchParams:Promise<{camera?:string;preset?:string;taught?:string}>}) {
  const context = await getStaffContext();
  if (context.status !== "ok") redirect("/login?next=/cameras/occupancy");
  if (!canOperateCameras(context.role)) redirect("/cameras");
  const db = await createServerSupabaseClient();
  if (!db) redirect("/login");
  const venueId = context.venue.id;
  const [settings, history, cameras] = await Promise.all([
    db.from("occupancy_settings").select("*").eq("venue_id",venueId).maybeSingle(),
    db.from("occupancy_scans").select("*").eq("venue_id",venueId).order("captured_at",{ascending:false}).limit(30),
    db.from("camera_sources").select("source_key,title,connection_target").eq("venue_id",venueId)
      .eq("protocol","ndi_ptz").eq("is_program_output",false).eq("is_simulated",false).order("title"),
  ]);
  if (settings.error || history.error || cameras.error) return (
    <section className="mx-auto max-w-4xl space-y-3 rounded-xl border bg-card p-6">
      <h1 className="text-2xl font-semibold">Occupancy</h1>
      <p className="text-muted-foreground">Occupancy is not available. Ask an administrator to apply the occupancy migration and verify that camera tables exist.</p>
    </section>
  );
  const parsed = presetsSchema.safeParse(settings.data?.presets);
  const draft = await searchParams;
  const draftPreset = draft.camera === settings.data?.camera_source_key && typeof draft.preset==="string" && /^(?:[0-9]|[1-9][0-9])$/.test(draft.preset) ? Number(draft.preset) : null;
  const taught=draft.camera===settings.data?.camera_source_key&&!settings.data?.enabled
    ?parseTaughtZones(draft.taught).filter(z=>z.preset!==settings.data?.return_preset):[];
  return <OccupancyWorkspace taught={taught} draftPreset={draftPreset} settings={settings.data} history={history.data ?? []}
    cameras={cameras.data ?? []} zones={parsed.success ? parsed.data : []}
    canConfigure={canConfigureCameraConnector(context.role)} />;
}
