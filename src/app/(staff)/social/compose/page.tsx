import { FLO_BAMA_VENUE_ID } from "@/lib/constants";
import { isGhlConfigured } from "@/lib/env";
import { listSocialAccounts, weekSocialPageCount } from "@/lib/ghl/social";
import { listPublicWeekEvents } from "@/lib/public/queries";
import {
  isWeekSocialFormatId,
  WEEK_SOCIAL_FORMATS,
  weekSocialFormat,
  weekSocialTemplate,
  type WeekSocialFormatId,
} from "@/lib/screens/social";
import { buildWeekSlidePayload } from "@/lib/screens/week";
import { socialClosureDates, socialClosureWeekStart } from "@/lib/screens/social-closures";
import { createAnonSupabaseClient } from "@/lib/supabase/anon";
import { ErrorState } from "@/components/states";
import { SocialComposeForm } from "@/components/social/social-compose-form";

export const dynamic = "force-dynamic";

export default async function SocialComposePage({
  searchParams,
}: {
  searchParams: Promise<{ size?: string; page?: string; template?: string }>;
}) {
  const params = await searchParams;
  const format = weekSocialFormat(isWeekSocialFormatId(params.size) ? params.size : undefined);
  const template = weekSocialTemplate(params.template);

  const connected = isGhlConfigured();
  const now = new Date();
  const client = createAnonSupabaseClient();
  const [accountResult, listing] = await Promise.all([
    connected
      ? listSocialAccounts().then((accounts) => ({ accounts, available: true as const }))
        .catch(() => ({ accounts: [], available: false as const }))
      : Promise.resolve({ accounts: [], available: false as const }),
    client ? listPublicWeekEvents(client, FLO_BAMA_VENUE_ID, now) : Promise.resolve(null),
  ]);
  const week = listing && !listing.error ? buildWeekSlidePayload(listing.events, now) : { days: [], rangeLabel: "This week" };
  const weekStart = socialClosureWeekStart(now);
  const closureDates = listing && !listing.error ? socialClosureDates(weekStart, listing.events) : [];
  const pageCountByFormat = Object.fromEntries(
    WEEK_SOCIAL_FORMATS.map((item) => [item.id, weekSocialPageCount(week.days, item.id)]),
  ) as Record<WeekSocialFormatId, number>;
  const pageCount = pageCountByFormat[format.id];

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Compose week graphic</h2>
        <p className="text-sm text-muted-foreground">
          {week.rangeLabel} lineup{pageCount > 1 ? ` · ${pageCount} pages` : ""}. Add closed dates, preview the graphic,
          then download it{connected ? " or send it to HighLevel" : ""}.
        </p>
      </div>
      {connected && !accountResult.available ? (
        <ErrorState title="Could not load social accounts" description="You can still prepare and download the graphic." />
      ) : null}
      <SocialComposeForm
        accounts={accountResult.accounts}
        canSend={accountResult.available}
        formatId={format.id}
        templateId={template.id}
        pageCountByFormat={pageCountByFormat}
        closureDates={closureDates}
        weekStart={weekStart}
      />
    </div>
  );
}
