import { redirect } from "next/navigation";
import { getStaffContext } from "@/lib/auth/staff";
import { authorizeAudienceRun, authorizeLiveTv } from "@/lib/auth/permissions";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  AUDIENCE_CORNER_SPONSOR_CONTACT_SQL,
  AUDIENCE_CORNER_SPONSOR_SQL,
  AUDIENCE_PICTURE_SQL,
  AUDIENCE_PRESETS_SQL,
  AUDIENCE_SETTINGS_SQL,
  AUDIENCE_SQL_ROLE,
  AUDIENCE_SQL_TABLES,
  LED_AUDIENCE_SCENE_SEED_SQL,
  LED_AUDIENCE_SCENE_SQL,
} from "@/lib/constants";
import { audienceWallShareUrl } from "@/lib/audience/wall-share";
import { LiveTvPanel } from "@/components/live-tv/live-tv-panel";
import { getPublicAppUrl, getPublicSupabaseEnv, getTriviaPublicUrl } from "@/lib/env";
import { loadLiveTvAdmin } from "@/lib/live-tv/admin-data";
import { advanceFlixSync } from "@/lib/live-tv/sync";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { liveTvShareUrl } from "@/lib/live-tv/share";
import { loadAudienceWorkspace } from "@/lib/queries/audience";
import { AudienceWorkspace } from "@/components/audience/audience-workspace";
import { ErrorState } from "@/components/states";

export const dynamic = "force-dynamic";

export default async function AudiencePage() {
  const context = await getStaffContext();
  if (context.status !== "ok") redirect("/login?next=/audience");
  const allowed = authorizeAudienceRun(context.role);
  if (!allowed.allowed) redirect("/dashboard");

  const supabase = await createServerSupabaseClient();
  if (!supabase) redirect("/login?next=/audience");

  const writer = createServiceRoleClient() ?? supabase;
  const [data, liveTv, sync] = await Promise.all([
    loadAudienceWorkspace(supabase, context.venue.id),
    loadLiveTvAdmin(supabase, context.venue.id),
    advanceFlixSync(writer, context.venue.id, { budgetMs: 4000 }),
  ]);
  if (data.missingTable) {
    return (
      <ErrorState
        title="Audience Interactor needs a database update"
        description={`Apply ${AUDIENCE_SQL_ROLE}, then ${AUDIENCE_SQL_TABLES}, then ${AUDIENCE_SETTINGS_SQL}, then ${AUDIENCE_PRESETS_SQL}, then ${AUDIENCE_PICTURE_SQL}, then ${AUDIENCE_CORNER_SPONSOR_SQL}, then ${AUDIENCE_CORNER_SPONSOR_CONTACT_SQL}, then ${LED_AUDIENCE_SCENE_SQL} and ${LED_AUDIENCE_SCENE_SEED_SQL} in the Supabase SQL editor.`}
      />
    );
  }
  if (data.error) {
    return <ErrorState title="Could not load Audience Interactor" description={data.error} />;
  }

  return (
    <AudienceWorkspace
      session={data.session}
      tools={data.tools}
      questions={data.questions}
      presets={data.presets}
      settings={data.settings}
      apiBase={getPublicAppUrl() ?? ""}
      venueId={context.venue.id}
      supabaseEnv={getPublicSupabaseEnv()}
      missingPresetsTable={data.missingPresetsTable}
      missingCornerSponsor={data.missingCornerSponsor}
      missingCornerSponsorContact={data.missingCornerSponsorContact}
      obsSolidUrl={audienceWallShareUrl(getTriviaPublicUrl(), context.venue.id, "solid")}
      obsTransparentUrl={audienceWallShareUrl(getTriviaPublicUrl(), context.venue.id, "transparent")}
      liveTv={
        <LiveTvPanel
          snapshot={liveTv.ok ? liveTv.snapshot : null}
          message={liveTv.ok ? null : liveTv.message}
          solidUrl={liveTvShareUrl(getTriviaPublicUrl(), context.venue.id, { background: "solid" })}
          transparentUrl={liveTvShareUrl(getTriviaPublicUrl(), context.venue.id, { background: "transparent" })}
          canControl={authorizeLiveTv(context.role).allowed}
          canOwn={context.role === "admin"}
          syncing={sync.syncing}
        />
      }
    />
  );
}
