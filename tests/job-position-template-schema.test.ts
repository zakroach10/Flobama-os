import { describe, expect, it } from "vitest";
import { saveJobPositionTemplateSchema } from "@/lib/auth/job-position-template-schema";

const draft = { name: "Programming manager", menus: ["programming"], permissions: ["programming.edit"] };
const id = "c16813f9-8cc9-4ab7-89bc-6cd0ace8feef";

describe("position editor input", () => {
  it("accepts creating without a revision and editing with an exact revision", () => {
    expect(saveJobPositionTemplateSchema.safeParse({ draft, id: null, revision: null }).success).toBe(true);
    expect(saveJobPositionTemplateSchema.safeParse({ draft, id, revision: 1 }).success).toBe(true);
    expect(saveJobPositionTemplateSchema.safeParse({ draft, id, revision: null }).success).toBe(false);
    expect(saveJobPositionTemplateSchema.safeParse({ draft, id: null, revision: 1 }).success).toBe(false);
  });
  it("rejects actor spoofing, unauthorized action names and action grants without a matching menu", () => {
    expect(saveJobPositionTemplateSchema.safeParse({ draft, id: null, revision: null, p_actor_id: id }).success).toBe(false);
    expect(saveJobPositionTemplateSchema.safeParse({ draft: { ...draft, permissions: ["admin"] }, id, revision: 1 }).success).toBe(false);
    expect(saveJobPositionTemplateSchema.safeParse({ draft: { ...draft, menus: [] }, id, revision: 1 }).success).toBe(false);
  });
});
