// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SocialArtworkEntries, type SocialArtworkDraft } from "@/components/social/social-artwork-entries";
import { SocialLineupEditor } from "@/components/social/social-lineup-editor";

describe("artwork-only entries inside Edit lineup text", () => {
  let root: ReturnType<typeof createRoot> | null = null;
  afterEach(async () => {
    if (root) await act(() => root?.unmount());
    root = null;
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  it("reveals holiday/closed date/event in one Add control and saves, edits and removes a closure", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.createElement("main");
    document.body.append(host);
    root = createRoot(host);
    const saved = vi.fn();
    const dates = [
      { dateKey: "2026-12-25", label: "Friday, Dec 25", hasShows: false },
      { dateKey: "2026-12-26", label: "Saturday, Dec 26", hasShows: true },
    ];
    function Editor() {
      const [entries, setEntries] = useState<SocialArtworkDraft[]>([]);
      return createElement(SocialLineupEditor, { days: [], onApply: () => {} },
        createElement(SocialArtworkEntries, { dates, entries, disabled: false,
          onSave: async (items) => {
            saved(items);
            setEntries(items);
            return { ok: true };
          } }));
    }
    function button(name: string) {
      const target = [...host.querySelectorAll("button")].find((item) => (item.getAttribute("aria-label") || item.textContent?.trim()) === name);
      expect(target, name).toBeDefined();
      return target!;
    }
    const selectDate = async (dateKey: string) => {
      const select = host.querySelector("select")!;
      await act(() => {
        select.value = dateKey;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
    };
    await act(() => root!.render(createElement(Editor)));
    expect(host.querySelector("details summary")?.textContent).toContain("Edit lineup text");
    const add = button("Add holiday, closed date, or event");
    expect(add.closest("details")).not.toBeNull();
    await act(() => add.click());
    expect(button("Holiday")).toBeDefined();
    expect(button("Event")).toBeDefined();
    await act(() => button("Closed date").click());
    expect([...host.querySelectorAll("select option")].map((option) => (option as HTMLOptionElement).value)).toEqual(["", "2026-12-25"]);
    await selectDate("2026-12-25");
    await act(async () => button("Save to graphic").click());
    expect(saved.mock.lastCall?.[0]).toMatchObject([{ dateKey: "2026-12-25", kind: "closed", label: "" }]);
    await act(() => button("Edit closed date").click());
    expect((host.querySelector("select") as HTMLSelectElement).value).toBe("2026-12-25");
    await act(() => button("Cancel").click());
    await act(async () => button("Remove closed date").click());
    expect(saved.mock.lastCall?.[0]).toEqual([]);
  });
});
