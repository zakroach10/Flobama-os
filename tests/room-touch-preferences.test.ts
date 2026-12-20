import { describe, expect, it } from "vitest";
import { parseRoomTouchPreferences } from "@/components/cameras/room-touch-preferences";

describe("Room Cam touch preferences", () => {
  it("uses safe defaults when no preference exists or storage is malformed", () => {
    for (const raw of ["", "{broken", "null", "true", '{"speed":"12","leftHanded":"true"}']) {
      expect(parseRoomTouchPreferences(raw)).toEqual({leftHanded:false,speed:8});
    }
  });
  it("restores independently saved max speed and zoom placement", () => {
    expect(parseRoomTouchPreferences('{"leftHanded":true,"speed":12}')).toEqual({leftHanded:true,speed:12});
    expect(parseRoomTouchPreferences('{"leftHanded":true,"speed":-6}')).toEqual({leftHanded:true,speed:8});
    expect(parseRoomTouchPreferences('{"speed":0}')).toEqual({leftHanded:false,speed:8});
  });
});
