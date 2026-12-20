import { expect, it, vi } from "vitest";
import { checkRoomPresetSession, roomCommandMatchesViewer } from "@/lib/cameras/room-preset-session";

const sessionId = "11111111-1111-4111-8111-111111111111";
const request = { sessionId, venueId:"venue",cameraId:"camera",deviceId:"booth",userId:"owner",now:"2026-12-20T04:00:00Z" };
function fixture(data: {id:string} | null, error: unknown = null) {
  const chain = {
    select:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),gt:vi.fn().mockReturnThis(),
    not:vi.fn().mockReturnThis(),maybeSingle:vi.fn(async()=>({data,error})),
  };
  const from = vi.fn(()=>chain);
  return {chain,from,admin:{from} as unknown as Parameters<typeof checkRoomPresetSession>[0]};
}
it("verifies the exact currently playing session without selecting the signal payload",async()=>{
  const {admin,chain,from}=fixture({id:sessionId});
  expect(await checkRoomPresetSession(admin,request)).toEqual({status:"live",id:sessionId});
  expect(from).toHaveBeenCalledOnce();
  expect(from).toHaveBeenCalledWith("camera_preview_sessions");
  expect(chain.select).toHaveBeenCalledExactlyOnceWith("id");
  expect(chain.eq.mock.calls).toEqual([
    ["id",sessionId],["venue_id","venue"],["camera_id","camera"],["device_id","booth"],
    ["requester_user_id","owner"],["mode","webrtc"],["status","active"],
  ]);
  expect(chain.gt).toHaveBeenCalledExactlyOnceWith("expires_at",request.now);
  expect(chain.not).toHaveBeenCalledExactlyOnceWith("answer_sdp","is",null);
});
it("rejects missing, malformed, expired or wrong-owner sessions and treats database errors separately",async()=>{
  const {admin,from}=fixture(null);
  expect(await checkRoomPresetSession(admin,{...request,sessionId:null})).toEqual({status:"not_live"});
  expect(from).not.toHaveBeenCalled();
  expect(await checkRoomPresetSession(admin,request)).toEqual({status:"not_live"});
  expect(await checkRoomPresetSession(fixture(null,{code:"offline"}).admin,request)).toEqual({status:"unavailable"});
});
it("delivers a Room View preset only to its own active session while leaving ordinary pan unchanged",()=>{
  expect(roomCommandMatchesViewer("ptz_preset_recall",{presetId:"8",roomSessionId:sessionId},sessionId)).toBe(true);
  expect(roomCommandMatchesViewer("ptz_preset_recall",{presetId:"8",roomSessionId:"earlier"},sessionId)).toBe(false);
  expect(roomCommandMatchesViewer("ptz_preset_recall",{presetId:"8"},sessionId)).toBe(false);
  expect(roomCommandMatchesViewer("ptz_move",{direction:"left"},sessionId)).toBe(true);
});
