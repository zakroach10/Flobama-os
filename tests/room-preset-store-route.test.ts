import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/agent/v1/cameras/room-motion/route";
import { signRoomPresetStore } from "@/lib/cameras/room-preset-store";

const h = vi.hoisted(() => ({
  id:"123e4567-e89b-42d3-a456-426614174000", viewerId:"123e4567-e89b-42d3-a456-426614174001",
  otherId:"123e4567-e89b-42d3-a456-426614174002",
  venue:"venue", device:"device", camera:"camera", user:"user",
  key:"authorized test workspace key",
  pending: [] as unknown[],
  accepted: null as null | {id:string; payload:unknown; expires_at:string},
  labelWrites: [] as unknown[],
  statusWrites: [] as unknown[],
  external: true, lease: true, answer: true,
  from: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({getServiceRoleKey:()=>h.key}));
vi.mock("@/lib/cameras/agent-auth", () => ({
  readBearerToken:()=> "camera-token",
  authenticateCameraDevice:async()=>({ ok:true, admin:{from:h.from}, device:{id:h.device,venue_id:h.venue,remote_control_enabled:h.external} }),
}));
vi.mock("@/lib/cameras/room-view-takeover",()=>({ROOM_TAKEOVER_CAPABILITY:"test",activeRoomTakeover:async()=>null}));
vi.mock("@/lib/cameras/room-view-session",()=>({roomViewHostEnabled:()=>true}));

beforeEach(() => {
  h.pending = []; h.accepted = null; h.labelWrites = []; h.statusWrites = [];
  h.external = true; h.lease = true; h.answer = true;
  h.from.mockImplementation((table:string) => {
    let patch: unknown;
    const query = {
      select:()=>query, eq:()=>query, gt:()=>query, in:()=>query, match:()=>query, gte:()=>query, order:()=>query,
      update(value: unknown) { patch = value; return query; },
      then(resolve: (value:{error:null})=>unknown) { h.statusWrites.push(patch); return Promise.resolve(resolve({error:null})); },
      limit:async()=>({data:h.pending,error:null}),
      maybeSingle:async()=> {
        if (table === "camera_preview_sessions") return {data:{ camera_id:h.camera, requester_user_id:h.user,
          answer_sdp:h.answer?"answered":null, created_at:new Date(Date.now()-1000).toISOString() },error:null};
        if (table === "camera_control_leases") return {data:h.lease?{expires_at:new Date(Date.now()+1000).toISOString()}:null,error:null};
        if (table === "camera_sources") return {data:{ source_key:"room" },error:null};
        if (patch) {
          h.statusWrites.push(patch);
          h.accepted = h.pending.shift() as typeof h.accepted;
          return {data:h.accepted?{id:h.accepted.id}:null,error:null};
        }
        return {data:h.accepted,error:null};
      },
      upsert:async(value: unknown)=> { h.labelWrites.push(value); return {error:null}; },
    };
    return query;
  });
});

function fakeCommand(sessionId = h.viewerId) {
  const expiresAt = new Date(Date.now()+3000).toISOString();
  return {
    id:h.id, kind:"ptz_preset_save", expires_at:expiresAt,
    payload:signRoomPresetStore({id:h.id,venueId:h.venue,cameraId:h.camera,deviceId:h.device,userId:h.user,expiresAt}, {
      roomSessionId:sessionId,sourceKey:"room",slot:8,label:"Stage",confirmOverwrite:true,
    }),
  };
}
function tick(results: unknown[] = [], presetStore = true) {
  return POST(new Request("https://example.test/api/agent/v1/cameras/room-motion", { method:"POST",
    body:JSON.stringify({ sessionId:h.viewerId, results, ...(presetStore?{presetStore:true}:{}) }) }));
}

describe("paired Room Cam preset delivery",()=>{
  it("claims one command, doesn't redeliver, and names the preset only after the store receipt",async()=>{
    h.pending.push(fakeCommand());
    expect(await (await tick()).json()).toMatchObject({commands:[{id:h.id, kind:"ptz_preset_save"}],directControlMs:0});
    expect(h.statusWrites).toMatchObject([{status:"accepted"}]);
    expect(h.labelWrites).toEqual([]);
    expect(await (await tick()).json()).toMatchObject({commands:[]});
    const receipt = await tick([{id:h.id,status:"completed",presetStore:true}]);
    expect(receipt.status).toBe(200);
    expect(h.labelWrites).toEqual([{venue_id:h.venue, source_key:"room", slot:8, label:"Stage"}]);
    expect(h.statusWrites).toMatchObject([{status:"accepted"},{status:"completed"}]);
  });
  it("won't issue a store for the old worker, inactive lease, unready video, wrong session or fabricated payload",async()=>{
    h.pending.push(fakeCommand());
    expect(await (await tick([],false)).json()).toMatchObject({commands:[]});
    h.lease = false;
    expect(await (await tick()).json()).toMatchObject({commands:[]});
    h.lease = true; h.answer = false;
    expect(await (await tick()).json()).toMatchObject({commands:[]});
    h.answer = true;
    h.pending = [fakeCommand(h.otherId)];
    expect(await (await tick()).json()).toMatchObject({commands:[]});
    const command = fakeCommand();
    h.pending = [{...command,payload:{...command.payload, label:"Tampered"}}];
    expect(await (await tick()).json()).toMatchObject({commands:[]});
    expect(h.statusWrites).toEqual([]);
    expect(h.labelWrites).toEqual([]);
  });
  it("doesn't name an unconfirmed or rejected camera store",async()=>{
    h.accepted = fakeCommand(h.otherId);
    await tick([{id:h.id,status:"completed",presetStore:true}]);
    expect(h.labelWrites).toEqual([]);
    h.accepted = fakeCommand();
    await tick([{id:h.id,status:"rejected",reason:"The camera rejected the PTZ command.",presetStore:true}]);
    expect(h.labelWrites).toEqual([]);
    expect(h.statusWrites).toMatchObject([{status:"rejected"}]);
  });
});
