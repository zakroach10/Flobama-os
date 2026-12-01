import { redirect } from "next/navigation";
import { LiveTvPanel } from "@/components/live-tv/live-tv-panel";
import { authorizeLiveTv } from "@/lib/auth/permissions";
import { getStaffContext } from "@/lib/auth/staff";
import { getTriviaPublicUrl } from "@/lib/env";
import { loadLiveTvAdmin } from "@/lib/live-tv/admin-data";
import { advanceFlixSync } from "@/lib/live-tv/sync";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { liveTvShareUrl } from "@/lib/live-tv/share";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default async function LiveTvPage() {
  const context = await getStaffContext();
  if (context.status !== "ok") redirect("/login?next=/audience/tv");
  const supabase = await createServerSupabaseClient();
  if (!supabase) redirect("/login?next=/audience/tv");
  const writer = createServiceRoleClient() ?? supabase;
  const sync = await advanceFlixSync(writer, context.venue.id, { budgetMs: 4000 });
  const liveTv = await loadLiveTvAdmin(supabase, context.venue.id);
  return (
    <div className="flex flex-col gap-4 pb-24 lg:pb-4">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Live TV</h1>
        <p className="text-sm text-muted-foreground">
          Channels for the venue OBS browser source. Audience tools stay on the Audience page.
        </p>
      </header>
      <LiveTvPanel
        snapshot={liveTv.ok ? liveTv.snapshot : null}
        message={liveTv.ok ? null : liveTv.message}
        solidUrl={liveTvShareUrl(getTriviaPublicUrl(), context.venue.id, { background: "solid" })}
        transparentUrl={liveTvShareUrl(getTriviaPublicUrl(), context.venue.id, { background: "transparent" })}
        canControl={authorizeLiveTv(context.role).allowed}
        canOwn={context.role === "admin"}
        standalone
        syncing={sync.syncing}
      />
    </div>
  );
}
