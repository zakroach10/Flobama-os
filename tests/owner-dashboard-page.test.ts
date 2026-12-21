import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import DashboardPage from "../src/app/(staff)/dashboard/page";

const stub = vi.hoisted(() => ({
  role: "admin",
  menus: ["dashboard", "programming", "screens", "cameras"],
  wallError: null as string | null,
  devices: [] as unknown[],
  cameras: [] as unknown[],
}));
vi.mock("@/lib/auth/staff", () => ({ getStaffContext: async () => ({
  status: "ok", role: stub.role, menus: stub.menus, venue: { id: "11111111-1111-4111-8111-111111111111", name: "FloBama", timezone: "America/Chicago" },
}) }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabaseClient: async () => ({}) }));
vi.mock(import("@/lib/cameras/room-view-session"), async (original) => ({ ...await original(), roomViewHostEnabled: () => true }));
vi.mock("@/lib/queries/cameras", () => ({ listCameraDevices: async () => ({ devices: stub.devices }), listCameraSources: async () => ({ cameras: stub.cameras }) }));
vi.mock("@/lib/queries/display-devices", () => ({ listStaffDisplayDevices: async () => ({ devices: [] }) }));
vi.mock("@/lib/queries/led-wall", () => ({
  listLedWallScenes: async () => ({ scenes: [], error: stub.wallError }),
  getLedWallRuntime: async () => ({ runtime: null }),
  getLedWallAgentStatus: async () => ({ agent: { lastSeenAt: null, programScene: null } }),
}));
vi.mock("@/lib/queries/dashboard", () => ({ loadDashboard: async () => ({ data: {
  today: [], upcoming: [{ id: "next", title: "Next test show", status: "published", starts_at: "2099-01-01T01:00:00Z", ends_at: "2099-01-01T03:00:00Z", event_artists: [] }],
  nextSevenCount: 1, upcomingDraftCount: 1, activeArtistCount: 1,
  draftEvents: [{ id: "draft", title: "Draft to review", starts_at: "2099-01-01T03:00:00Z" }],
  liveMusicMissingArtists: [], artistsMissingLogos: [],
} }) }));
vi.mock("@/components/dashboard/dashboard-room-view", () => ({ DashboardRoomView: ({ cameras }: { cameras: { presets?: { label: string }[]; movement?: {zoom: boolean}; externalControlsOn?: boolean }[] }) =>
  ["Room View fixture", ...cameras.flatMap((camera) => [...(camera.presets?.map((p) => p.label) ?? []), ...(camera.movement?.zoom && camera.externalControlsOn ? ["Tile PTZ with zoom"] : [])])].join(" ") }));
vi.mock("@/components/dashboard/led-wall-control", () => ({ LedWallControl: () => "Wall scenes fixture" }));
vi.mock("@/components/print/export-week-social-button", () => ({ ExportWeekSocialButton: () => "Export fixture" }));
vi.mock("@/components/print/print-week-flyer-button", () => ({ PrintWeekFlyerButton: () => "Print fixture" }));

async function dashboardMarkup() {
  Reflect.set(globalThis, "React", React);
  try { return renderToStaticMarkup(await DashboardPage()); }
  finally { Reflect.deleteProperty(globalThis, "React"); }
}

it("puts Today, next show and wall status ahead of tools and exports", async () => {
  const markup = await dashboardMarkup();
  const markers = ["Next test show", "LED Wall connection not confirmed", "Needs attention", "Room View fixture", "Reports and exports", "Print fixture"];
  const indexes = markers.map((label) => markup.indexOf(label));
  expect(indexes.every((index) => index >= 0)).toBe(true);
  expect(indexes).toEqual([...indexes].sort((a, b) => a - b));
});

it("does not show raw errors or action links to areas the account cannot open", async () => {
  stub.role = "viewer";
  stub.menus = ["dashboard"];
  stub.wallError = "An internal schema error";
  try {
    const markup = await dashboardMarkup();
    expect(markup).toContain("LED Wall status unavailable");
    expect(markup).not.toContain(stub.wallError);
    for (const label of ['href="/screens"', 'href="/programming', "Room View fixture", "Wall scenes fixture"]) {
      expect(markup).not.toContain(label);
    }
  } finally {
    stub.role = "admin";
    stub.menus = ["dashboard", "programming", "screens", "cameras"];
    stub.wallError = null;
  }
});


it("pins the opening counter on desktop only so the phone heading cannot cover content", async()=>{
  const markup = await dashboardMarkup();
  const header = markup.match(/<header[^>]*>[\s\S]*?<\/header>/)?.[0];
  expect(header).toContain("lg:sticky lg:top-0");
  expect(header).not.toMatch(/\s(?:sticky|top-0)(?:\s|")/);
  expect(header).toContain("justify-self-end");
  expect(header).toContain("July 26, 2011 at 5 p.m.");
});

it("passes only authorized motion and named presets from the Room camera", async () => {
  const room = {
    id: "3196a0c6-a409-41c4-84c9-aecaad63776a", title: "Room 1", deviceId: "booth", online: true,
    protocol: "ndi_ptz", isProgramOutput: false, isSimulated: false, supportsPresets: true, supportsPtz: true, supportsZoom: true,
    capabilities: { roomView: true, roomPresetRecall: true, speeds: [4, 8] },
    roomPresets: [{ id: "2", label: "Front tables" }, { id: "invalid", label: "Invalid slot" }],
  };
  stub.devices = [{ id: "booth", online: true, revokedAt: null, statusDetail: "Room View ready · Mac", remoteControlEnabled: true }];
  stub.cameras = [room, { ...room, id: "other", roomPresets: [{ id: "3", label: "Other room" }] }];
  try {
    const markup = await dashboardMarkup();
    expect(markup).toContain("Front tables");
    expect(markup).not.toContain("Invalid slot");
    expect(markup).not.toContain("Other room");
    expect(markup).toContain("Tile PTZ with zoom");
    stub.cameras = [{...room, supportsPresets: false, roomPresets: [] }];
    expect(await dashboardMarkup()).toContain("Tile PTZ with zoom");
    stub.menus = ["dashboard"];
    const viewer = await dashboardMarkup();
    expect(viewer).not.toContain("Tile PTZ with zoom");
    expect(viewer).not.toContain("Front tables");
  } finally {
    stub.cameras = [];
    stub.devices = [];
    stub.menus = ["dashboard", "programming", "screens", "cameras"];
  }
});
