import { describe, expect, it } from "vitest";
import { assignJobPositionSchema, saveJobPositionTemplateSchema } from "@/lib/auth/job-position-template-schema";

const draft = { name: "Programming manager", menus: ["programming"], permissions: ["programming.edit"] };
const id = "c16813f9-8cc9-4ab7-89bc-6cd0ace8feef";

describe("position editor input", () => {
  it("accepts creating without a revision and editing with an exact revision", () => {
    expect(saveJobPositionTemplateSchema.safeParse({ draft, id: null, revision: null }).success).toBe(true);
    expect(saveJobPositionTemplateSchema.safeParse({ draft, id, revision: 1 }).success).toBe(true);
    expect(saveJobPositionTemplateSchema.safeParse({ draft, id, revision: null }).success).toBe(false);
    expect(saveJobPositionTemplateSchema.safeParse({ draft, id: null, revision: 1 }).success).toBe(false);
  });
  it("rejects combining role bundles with granular action drafts", () => {
    expect(saveJobPositionTemplateSchema.safeParse({ draft, id, revision: 1, roleBundle: "viewer" }).success).toBe(false);
    expect(saveJobPositionTemplateSchema.safeParse({ draft: { ...draft, permissions: [] }, id, revision: 1, roleBundle: "viewer" }).success).toBe(true);
    expect(saveJobPositionTemplateSchema.safeParse({ draft: { ...draft, permissions: [] }, id, revision: 1, roleBundle: "admin" }).success).toBe(false);
  });
  it("rejects lockout menu selections and Manager-only menus for a Viewer bundle", () => {
    for (const menus of [[], ["spoton"], ["dashboard", "booking"]]) {
      expect(saveJobPositionTemplateSchema.safeParse({
        draft: { name: "Viewer", menus, permissions: [] }, id, revision: 1, roleBundle: "viewer",
      }).success).toBe(false);
    }
  });
  it("validates assignment and restoration revisions", () => {
    expect(assignJobPositionSchema.safeParse({ userId: id, positionId: id, revision: 1, expectedPositionId: null }).success).toBe(true);
    expect(assignJobPositionSchema.safeParse({ userId: id, positionId: null, revision: null, expectedPositionId: id }).success).toBe(true);
    expect(assignJobPositionSchema.safeParse({ userId: id, positionId: id, revision: null, expectedPositionId: null }).success).toBe(false);
  });
  it("rejects actor spoofing, unauthorized action names and action grants without a matching menu", () => {
    expect(saveJobPositionTemplateSchema.safeParse({ draft, id: null, revision: null, p_actor_id: id }).success).toBe(false);
    expect(saveJobPositionTemplateSchema.safeParse({ draft: { ...draft, permissions: ["admin"] }, id, revision: 1 }).success).toBe(false);
    expect(saveJobPositionTemplateSchema.safeParse({ draft: { ...draft, menus: [] }, id, revision: 1 }).success).toBe(false);
  });
});
