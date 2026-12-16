import { getGhlConnectionStatus } from "@/lib/ghl/booking";
import { isOpenAiConfigured, DEFAULT_OPENAI_MODEL, getOpenAiConfig } from "@/lib/env";
import { Badge } from "@/components/ui/badge";
import { IntegrationCredentialsCard } from "@/components/settings/integration-credentials-card";
import type { StaffIntegrationCredential } from "@/lib/integrations/credentials-admin";

export async function GhlIntegrationsCard({
  integrationCredentials,
  canManageIntegrationCredentials,
  serviceRoleConfigured,
  apiBaseUrl,
  integrationCredentialsError,
}: {
  integrationCredentials: StaffIntegrationCredential[];
  canManageIntegrationCredentials: boolean;
  serviceRoleConfigured: boolean;
  apiBaseUrl: string;
  integrationCredentialsError: string | null;
}) {
  const status = await getGhlConnectionStatus();
  const openAi = getOpenAiConfig();
  const openAiConfigured = isOpenAiConfigured();

  return (
    <section className="space-y-4">
      <h2 className="text-lg font-semibold">Integrations</h2>
      <IntegrationCredentialsCard
        credentials={integrationCredentials}
        canManage={canManageIntegrationCredentials}
        serviceRoleConfigured={serviceRoleConfigured}
        apiBaseUrl={apiBaseUrl}
        loadError={integrationCredentialsError}
      />
      <div className="space-y-3 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-medium">GoHighLevel</h3>
          <Badge variant={status.configured ? "default" : "secondary"}>
            {status.configured ? "Connected" : "Not configured"}
          </Badge>
        </div>
        <p className="text-sm text-muted-foreground">
          Private Integration Token lives in Vercel / <code>.env.local</code> only (
          <code>GHL_PRIVATE_TOKEN</code>, <code>GHL_LOCATION_ID</code>). It is never shown here, stored in Postgres, or
          sent to the browser. Booking uses custom objects <strong>Band Submission</strong> and{" "}
          <strong>Private events</strong> as the source of truth. Social uses Social Planner accounts and posts for the
          weekly event graphic desk. Food Challenge uses the same token to read Waiver Signed contacts and to add
          Challenge Won or Challenge Lost. The token stays on the server.
        </p>
        {status.configured ? (
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">Location id</dt>
              <dd className="font-mono text-xs">{status.locationId}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">API version</dt>
              <dd className="font-mono text-xs">{status.apiVersion}</dd>
            </div>
          </dl>
        ) : (
          <p className="text-sm text-muted-foreground">
            Booking stays off until both environment variables are set, same as Stripe when{" "}
            <code>STRIPE_SECRET_KEY</code> is unset.
          </p>
        )}
        {status.error ? <p className="text-sm text-destructive">{status.error}</p> : null}
        <div>
          <p className="text-sm font-medium">Discovered objects</p>
          <ul className="mt-2 space-y-1 text-sm">
            {status.objects.map((object) => (
              <li key={object.kind}>
                {object.title}:{" "}
                {object.key ? (
                  <span className="font-mono text-xs">
                    {object.key}
                    {object.matchedBy === "override" ? " (env override)" : object.matchedBy === "key" ? " (known key)" : ""}
                  </span>
                ) : (
                  <span className="text-muted-foreground">not found</span>
                )}
              </li>
            ))}
          </ul>
          {status.discoveredLabels.length > 0 ? (
            <p className="mt-2 text-xs text-muted-foreground">Also in this location: {status.discoveredLabels.join(", ")}</p>
          ) : null}
        </div>
        <div>
          <p className="text-sm font-medium">Required PIT scopes</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            {status.requiredScopes.map((scope) => (
              <li key={scope}>{scope}</li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted-foreground">
            Names vary slightly in the Private Integration UI — pick the Objects / Records read and write pair, plus
            Social Planner account/post scopes (<code>socialplanner/account.readonly</code>,{" "}
            <code>socialplanner/post.readonly</code>, <code>socialplanner/post.write</code>, optional{" "}
            <code>socialplanner/statistics.readonly</code>), and <code>users.readonly</code> so Post now / Schedule can
            send a GHL <code>userId</code>. Optional override: <code>GHL_SOCIAL_USER_ID</code>. Band submissions default
            to <code>custom_objects.band_inquiries</code>. Optional object overrides:{" "}
            <code>GHL_OBJECT_BAND_SUBMISSION</code>, <code>GHL_OBJECT_PRIVATE_EVENTS</code>.
          </p>
        </div>
      </div>

      <div className="space-y-3 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-medium">OpenAI</h3>
          <Badge variant={openAiConfigured ? "default" : "secondary"}>
            {openAiConfigured ? "Connected" : "Not configured"}
          </Badge>
        </div>
        <p className="text-sm text-muted-foreground">
          Band Submission booking-fit analysis, the staff assistant, and the ready-to-paste public title and
          description on Programming use <code>OPENAI_API_KEY</code> on the server only. The key is never shown here
          or sent to the browser. If the key is missing or the request fails, Programming keeps the template text.
        </p>
        {openAi ? (
          <p className="text-sm text-muted-foreground">
            Model: <span className="font-mono text-xs">{openAi.model}</span>
          </p>
        ) : (
          <div className="space-y-2 text-sm text-muted-foreground">
            <p>
              This deployment does not see <code>OPENAI_API_KEY</code>. In Vercel → Project → Settings → Environment
              Variables, add exactly <code>OPENAI_API_KEY</code> (optional <code>OPENAI_MODEL</code>, default{" "}
              {DEFAULT_OPENAI_MODEL}).
            </p>
            <ul className="list-disc space-y-1 pl-5">
              <li>Enable the variable for the same environment you are viewing (Production and/or Preview).</li>
              <li>Redeploy after saving — new env vars are not applied to an already-running deployment.</li>
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
