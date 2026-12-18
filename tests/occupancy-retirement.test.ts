import { describe, expect, it } from "vitest";
import { POST } from "../src/app/api/agent/v1/occupancy/route";

describe("retired occupancy entry point", () => {
  it("does not grant any older client permission to scan, pair or move a camera", async () => {
    const response = POST();
    expect(response.status).toBe(410);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "Occupancy has been retired." });
  });
});
