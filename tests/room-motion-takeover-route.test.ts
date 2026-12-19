import {beforeEach,expect,it,vi} from "vitest";
import {POST} from "@/app/api/agent/v1/cameras/room-motion/route";

const h=vi.hoisted(()=>{
  const id="00000000-0000-4000-8000-000000000011";
  const pause={remote_control_enabled:false,status_detail:"Room View ready · PTZ takeover v1 · Mac 1.4.5"};
  const override={confirmed_at:"2026-12-19T01:00:00Z",expires_at:"2026-12-19T01:05:00Z"};
  const state={viewer:true, approved:true, authenticated:true};
  const eq=vi.fn(),gte=vi.fn();
  const from=vi.fn((name:string)=>{
    const builder={eq, gte, select:vi.fn(), gt:vi.fn(), in:vi.fn(), match:vi.fn(), order:vi.fn(),
      maybeSingle:async()=>({data:name==="camera_preview_sessions" && state.viewer
        ? {camera_id:"cam", requester_user_id:"owner", created_at:"2026-12-19T00:59:00Z"} : null,error:null}),
      limit:async()=>({data:[],error:null}),
    };
    for(const fn of [eq,gte,builder.select,builder.gt,builder.in,builder.match,builder.order]) fn.mockReturnValue(builder);
    return builder;
  });
  const grant=vi.fn(async()=>state.approved?override:null);
  return {id,pause,override,state,from,grant,gte,eq};
});
vi.mock("@/lib/cameras/agent-auth",()=>({
  readBearerToken:()=> "test-token",
  authenticateCameraDevice:async()=>h.state.authenticated
    ? {ok:true,admin:{from:h.from},device:{id:"booth",venue_id:"venue",...h.pause}} : {ok:false,status:401,error:"bad token"},
}));
vi.mock("@/lib/cameras/room-view-takeover",()=>({ROOM_TAKEOVER_CAPABILITY:"Room View ready · PTZ takeover v1 ·",activeRoomTakeover:h.grant}));
vi.mock("@/lib/cameras/room-view-session",()=>({roomViewHostEnabled:()=>true}));
beforeEach(()=>{
  vi.clearAllMocks();
  Object.assign(h.state,{viewer:true,approved:true,authenticated:true});
  h.pause.remote_control_enabled=false;
  h.pause.status_detail="Room View ready · PTZ takeover v1 · Mac 1.4.5";
});
function motion() {
 return POST(new Request("https://example.test/api/agent/v1/cameras/room-motion",{
   method:"POST",body:JSON.stringify({sessionId:h.id,results:[]}),
 }));
}

it("allows an approved takeover from a paired booth with local controls disabled",async()=>{
 const result=await motion();
 expect(result.status).toBe(200);
 expect((await result.json()).takeoverUntil).toBe(h.override.expires_at);
 expect(h.grant).toHaveBeenCalledWith(expect.anything(),h.id,"owner",expect.any(String));
 expect(h.eq).toHaveBeenCalledWith("device_id","booth");
 expect(h.gte).toHaveBeenCalledWith("issued_at",h.override.confirmed_at);
});

it("keeps controls locked without approval or an upgraded connector",async()=>{
 h.state.approved=false;
 expect((await motion()).status).toBe(403);
 h.state.approved=true;
 h.pause.status_detail="Room View ready · Mac 1.4.5";
 expect((await motion()).status).toBe(403);
 expect(h.from).not.toHaveBeenCalledWith("camera_commands");
});

it("disallows an unpaired client or an ended viewer even with approval",async()=>{
 h.state.authenticated=false;
 expect((await motion()).status).toBe(401);
 h.state.authenticated=true; h.state.viewer=false;
 expect((await motion()).status).toBe(403);
 expect(h.grant).not.toHaveBeenCalled();
});

it("keeps ordinary control working with the booth switch enabled",async()=>{
 h.pause.remote_control_enabled=true;
 const result=await motion();
 expect(result.status).toBe(200);
 expect((await result.json()).takeoverUntil).toBeNull();
 expect(h.grant).not.toHaveBeenCalled();
});
