import { readSocialAppearance } from "@/lib/screens/social-appearance";
import { FLO_BAMA_VENUE_ID } from "@/lib/constants";
import { isGhlConfigured } from "@/lib/env";
import { listSocialAccounts } from "@/lib/ghl/social";
import { listPublicWeekEvents } from "@/lib/public/queries";
import {
  isWeekSocialFormatId,
  weekSocialHeadline,
  weekSocialDesignPageCounts,
  weekSocialFormat,
  weekSocialTemplate,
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
  searchParams: Promise<{ size?: string; page?: string; template?: string; headline?: string; textSize?: string; background?: string; accent?: string; ink?: string; headlineText?: string; footerText?: string }>;
}) {
  const params = await searchParams;
  const format = weekSocialFormat(isWeekSocialFormatId(params.size) ? params.size : undefined);
  const template = weekSocialTemplate(params.template);
  const appearance = readSocialAppearance(new URLSearchParams(params));
  const headline = weekSocialHeadline(params.headline);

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
  const designPageCounts = weekSocialDesignPageCounts(week.days);

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Compose week graphic</h2>
        <p className="text-sm text-muted-foreground">
          {week.rangeLabel} lineup. Choose the size and style, add any closed dates,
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
        headlineId={headline.id}
        appearance={appearance}
        designPageCounts={designPageCounts}
        closureDates={closureDates}
        weekStart={weekStart}
      />
    </div>
  );
}
