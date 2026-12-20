import { describe, expect, it, vi } from "vitest";
import { MASTER_ADMIN_EMAIL } from "@/lib/constants";
import {
  authorizeJobPositionAssignmentDraft,
  jobPositionDraftSchema,
  previewJobPositionPermissions,
} from "@/lib/auth/job-positions";

const actor = { userId: "admin", venueId: "venue-a", role: "admin" as const };
const target = { userId: "staff", venueId: "venue-a", role: "manager" as const };
const args = { actor, target, positionVenueId: "venue-a" };

describe("dormant job positions foundation", () => {
  it("canonicalizes grants and rejects unknown or mismatched permissions", () => {
    expect(jobPositionDraftSchema.parse({
      name: " Booth ", menus: ["production", "production", "screens"],
      permissions: ["production.operate", "production.operate"],
    })).toEqual({ name: "Booth", menus: ["screens", "production"], permissions: ["production.operate"] });
    expect(jobPositionDraftSchema.safeParse({ name:"Bad", menus:["screens"], permissions:["production.operate"] }).success).toBe(false);
    expect(jobPositionDraftSchema.safeParse({ name:"Bad", menus:["unknown"], permissions:[] }).success).toBe(false);
    expect(jobPositionDraftSchema.safeParse({ name:"Bad", menus:["screens"], permissions:["owner"] }).success).toBe(false);
    expect(jobPositionDraftSchema.safeParse({ name:"Bad", menus:["screens"], permissions:[], role:"admin" }).success).toBe(false);
  });

  it("allows only authorized venue owners to assign a local eligible member", () => {
    expect(authorizeJobPositionAssignmentDraft(args).allowed).toBe(true);
    expect(authorizeJobPositionAssignmentDraft({ ...args, actor: { ...actor, role: "manager" } }).allowed).toBe(false);
    expect(authorizeJobPositionAssignmentDraft({ ...args, positionVenueId: "venue-b" }).allowed).toBe(false);
    expect(authorizeJobPositionAssignmentDraft({ ...args, target: { ...target, venueId: "venue-b" } }).allowed).toBe(false);
    expect(authorizeJobPositionAssignmentDraft({ ...args, target: { ...target, userId: actor.userId } }).allowed).toBe(false);
  });

  it("protects both dedicated wall identity paths and all owner or dedicated roles", () => {
    for (const role of ["admin", "server", "interactor"] as const) {
      expect(authorizeJobPositionAssignmentDraft({ ...args, target: { ...target, role } }).allowed).toBe(false);
    }
    expect(authorizeJobPositionAssignmentDraft({ ...args, target: { ...target, email: MASTER_ADMIN_EMAIL } }).allowed).toBe(false);
    expect(authorizeJobPositionAssignmentDraft({ ...args, wallOpsUserId: target.userId }).allowed).toBe(false);
    vi.stubEnv("WALL_OPS_EMAIL", "booth@example.test");
    try {
      expect(authorizeJobPositionAssignmentDraft({ ...args, target: { ...target, email: "Booth@example.test" } }).allowed).toBe(false);
    } finally { vi.unstubAllEnvs(); }
  });

  it("does not grant operational privileges beyond the existing role", () => {
    const draft = jobPositionDraftSchema.parse({
      name: "Booth", menus: ["production", "cameras"], permissions: ["production.operate", "cameras.move"],
    });
    expect(previewJobPositionPermissions("manager", draft)).toEqual(["cameras.move", "production.operate"]);
    expect(previewJobPositionPermissions("viewer", draft)).toEqual([]);
    expect(previewJobPositionPermissions("admin", draft)).toEqual([]);
    expect(previewJobPositionPermissions("manager", { ...draft, menus: [] })).toEqual([]);
  });
});
