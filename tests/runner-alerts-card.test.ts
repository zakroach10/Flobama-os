/** @vitest-environment jsdom */

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => undefined }),
}));

vi.mock("sonner", () => ({
  toast: { success: () => undefined, error: () => undefined },
}));

import { RunnerAlertsCard } from "@/components/settings/runner-alerts-card";

describe("runner alerts settings card", () => {
  it("renders the webhook field, the enable toggle, and the send test button", () => {
    const html = renderToStaticMarkup(
      createElement(RunnerAlertsCard, {
        enabled: true,
        webhookUrls: "https://discord.com/api/webhooks/123456789012345678/super-secret-token",
        missingTable: false,
        loadError: null,
      }),
    );
    expect(html).toContain("Local Runner offline alerts");
    expect(html).toContain("Send offline and recovery alerts");
    expect(html).toContain("Send test");
    expect(html).toContain("Webhook URLs");
    expect(html).toContain("super-secret-token");
    expect(html).toContain("4 minutes");
  });

  it("hides the form until the migration is applied", () => {
    const html = renderToStaticMarkup(
      createElement(RunnerAlertsCard, {
        enabled: false,
        webhookUrls: "",
        missingTable: true,
        loadError: null,
      }),
    );
    expect(html).toContain("20261207000075_runner_offline_alerts.sql");
    expect(html).not.toContain("Send test");
  });
});
