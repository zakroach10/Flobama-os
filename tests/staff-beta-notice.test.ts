// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const location = vi.hoisted(() => ({ pathname: "/dashboard", tab: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => location.pathname,
  useSearchParams: () => new URLSearchParams({ tab: location.tab }),
}));
import { StaffBetaNotice } from "@/components/layout/staff-beta-notice";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(() => vi.unstubAllGlobals());

it("shows an accessible warning on entering beta, dismisses on Continue, and reopens for another beta tool", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const render = async (pathname: string, tab = "") => {
    location.pathname = pathname;
    location.tab = tab;
    await act(async () => {
      root.render(createElement(StaffBetaNotice, { menus: ["screens", "production"], allowVertical: true }));
    });
  };
  try {
    await render("/screens");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await render("/screens", "vertical");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Vertical Screens is in Beta");
    const continueButton = Array.from(document.querySelectorAll("button"))
      .find((button) => button.textContent === "Continue to Vertical Screens");
    expect(continueButton).toBeDefined();
    await act(async () => { continueButton?.click(); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(container.textContent).toContain("Don’t rely on it");
    await render("/production");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Production is in Beta");
    await render("/screens");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  } finally {
    await act(async () => { root.unmount(); });
    container.remove();
  }
});
