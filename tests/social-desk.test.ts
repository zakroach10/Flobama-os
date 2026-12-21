// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SocialDeskHome } from "@/components/social/social-desk-home";
import { loadSocialDeskHome, type SocialAccount, type SocialPost } from "@/lib/ghl/social";
import { formatSocialTime, socialAttachmentHref } from "@/lib/social/desk";

const venueConfig = { token: "pit_fixture", locationId: "loc-fixture", apiVersion: "2021-07-28", objectKeys: {} };

const account: SocialAccount = {
  id: "account-fixture", name: "FloBama Downtown", platform: "facebook", type: null, profileId: "fixture",
  isExpired: false, imageCapable: true,
};
const soon = "2026-12-25T02:30:00.000Z";
const post = (id: string, status: string): SocialPost => ({
  id, status, summary: `${status} lineup`, accountIds: [account.id], scheduleDate: soon,
  updatedAt: null, createdAt: null, media: [], type: "post", raw: { shouldNotRender: "private payload" },
});

function response(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status });
}

describe("social connection overview", () => {
  it("preserves account health when the list of posts is unavailable", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({ accounts: [account, { ...account, id: "other", name: "Another venue" }] }))
      .mockResolvedValueOnce(response({ message: "raw provider error" }, 503));
    const desk = await loadSocialDeskHome({ config: venueConfig, fetchImpl });
    expect(desk).toEqual({ configured: true, accounts: [account], posts: [], postsUnavailable: true });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(fetchImpl.mock.calls[1]?.[1]?.body))).toMatchObject({ accounts: account.id, limit: "25" });
  });

  it("distinguishes unconfigured, unavailable and empty account results", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(response({}, 503)).mockResolvedValueOnce(response({ accounts: [] }));
    await expect(loadSocialDeskHome({ config: null, fetchImpl })).resolves.toEqual({ configured: false });
    expect(fetchImpl).not.toHaveBeenCalled();
    await expect(loadSocialDeskHome({ config: venueConfig, fetchImpl })).resolves.toMatchObject({ accountsUnavailable: true });
    await expect(loadSocialDeskHome({ config: venueConfig, fetchImpl })).resolves.toEqual({ configured: true, accounts: [], posts: [] });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("uses Florence date and time and limits attachments to web links", () => {
    expect(formatSocialTime(soon)).toMatch(/Dec 24, 2026.*8:30 PM CST/);
    expect(formatSocialTime("2026-07-05T02:30:00.000Z")).toMatch(/Jul 4, 2026.*9:30 PM CDT/);
    expect(formatSocialTime("not a date")).toBeNull();
    expect(socialAttachmentHref("https://example.com/image.png")).toBe("https://example.com/image.png");
    expect(socialAttachmentHref("javascript:alert(1)")).toBeNull();
    expect(socialAttachmentHref("https://user:password@example.com/image.png")).toBeNull();
  });
});

describe("social desk UI", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it("filters loaded posts without navigating and shows venue time for scheduled posts", () => {
    act(() => root.render(createElement(SocialDeskHome, { desk: {
      configured: true, accounts: [account], posts: [post("one", "draft"), post("two", "scheduled"), post("three", "failed")],
    } })));
    expect(host.textContent).toContain("draft lineup");
    expect(host.textContent).toContain("Scheduled for Dec 24, 2026");
    expect(host.textContent).toContain("FloBama Downtown");
    expect(host.textContent).not.toContain("private payload");
    const failed = [...host.querySelectorAll("button")].find((element) => element.textContent === "Needs attention");
    expect(failed).toBeDefined();
    act(() => failed?.click());
    expect(failed?.getAttribute("aria-pressed")).toBe("true");
    expect(host.textContent).toContain("Showing 1 of 3 loaded posts");
    expect(host.textContent).toContain("failed lineup");
    expect(host.textContent).not.toContain("draft lineup");
    expect(host.textContent).not.toContain("scheduled lineup");
    expect(host.querySelector('a[href="/social/posts/three"]')).not.toBeNull();
  });

  it("offers graphic composition even without HighLevel", () => {
    act(() => root.render(createElement(SocialDeskHome, { desk: { configured: false } })));
    expect(host.querySelector('a[href="/social/compose"]')?.textContent).toBe("Compose graphic");
    expect(host.textContent).toContain("HighLevel is not connected.");
  });

  it("does not present an outage as an empty account list", () => {
    act(() => root.render(createElement(SocialDeskHome, { desk: {
      configured: true,
      accounts: [{ ...account, isExpired: true }],
      posts: [],
      postsUnavailable: true,
    } })));
    expect(host.textContent).toContain("Posts couldn’t load");
    expect(host.textContent).toContain("Reconnect needed");
    expect(host.textContent).not.toContain("No posts to show yet");
    expect(host.querySelector('a[href="/settings?section=integrations"]')).not.toBeNull();
  });
});
