import { expect, it } from "vitest";
import { roomCamFit } from "@/components/cameras/use-room-cam-fit";

it("compacts the control console using the remaining stage, not the viewport", () => {
  expect(roomCamFit(520)).toBe("normal");
  expect(roomCamFit(359)).toBe("compact");
  expect(roomCamFit(260)).toBe("compact");
  expect(roomCamFit(259)).toBe("tight");
});
