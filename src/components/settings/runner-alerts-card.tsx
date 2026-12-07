"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { saveRunnerAlertSettingsAction, sendRunnerAlertTestAction } from "@/actions/runner-alerts";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { RUNNER_ALERTS_SQL } from "@/lib/constants";
import { RUNNER_OFFLINE_AFTER_MS } from "@/lib/runner-alerts/evaluate";

const OFFLINE_MINUTES = Math.round(RUNNER_OFFLINE_AFTER_MS / 60_000);

export function RunnerAlertsCard({
  enabled,
  webhookUrls,
  missingTable,
  loadError,
}: {
  enabled: boolean;
  webhookUrls: string;
  missingTable: boolean;
  loadError: string | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [alertsOn, setAlertsOn] = useState(enabled);
  const [urls, setUrls] = useState(webhookUrls);

  function save() {
    startTransition(async () => {
      const result = await saveRunnerAlertSettingsAction({ enabled: alertsOn, webhookUrls: urls });
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      router.refresh();
    });
  }

  function sendTest() {
    startTransition(async () => {
      const result = await sendRunnerAlertTestAction(urls);
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
    });
  }

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Local Runner offline alerts</h2>
        <p className="text-sm text-muted-foreground">
          FloBama posts here when the Local Runner misses check-ins for {OFFLINE_MINUTES} minutes, and again when it
          comes back. Paste one or more https webhook URLs. Discord works. Any service that accepts a JSON POST works
          too. Only admins can see these URLs.
        </p>
      </div>
      <div className="space-y-4 rounded-xl border bg-card p-4">
        {missingTable ? (
          <p className="text-sm text-muted-foreground">
            Apply <code>{RUNNER_ALERTS_SQL}</code> in the Supabase SQL editor, then reload Settings.
          </p>
        ) : null}
        {loadError ? <p className="text-sm text-destructive">{loadError}</p> : null}
        {missingTable ? null : (
          <>
            <label className="flex items-center gap-2 text-sm" htmlFor="runner-alerts-enabled">
              <Checkbox
                id="runner-alerts-enabled"
                checked={alertsOn}
                disabled={pending}
                onCheckedChange={(checked) => setAlertsOn(checked === true)}
              />
              Send offline and recovery alerts
            </label>
            <div className="space-y-2">
              <Label htmlFor="runner-alert-urls">Webhook URLs</Label>
              <Textarea
                id="runner-alert-urls"
                value={urls}
                rows={4}
                spellCheck={false}
                disabled={pending}
                placeholder={"https://discord.com/api/webhooks/…\nhttps://example.com/hooks/runner"}
                className="font-mono text-xs"
                onChange={(event) => setUrls(event.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                One URL per line. A Discord channel webhook ends in /api/webhooks/…. Times in the message are Central
                Time. Send test uses the URLs in this box and does not require the toggle.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" disabled={pending} onClick={save}>
                {pending ? "Working…" : "Save"}
              </Button>
              <Button type="button" variant="outline" disabled={pending} onClick={sendTest}>
                Send test
              </Button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
