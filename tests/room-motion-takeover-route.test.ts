import {beforeEach,expect,it,vi} from "vitest";
import {POST} from "@/app/api/agent/v1/cameras/room-motion/route";

const h=vi.hoisted(()=>{
  const id="00000000-0000-4000-8000-000000000011";
  const pause={remote_control_enabled:false,status_detail:"Room View ready · PTZ takeover v1 · Mac 1.4.5"};
  const override={confirmed_at:"2026-12-19T01:00:00Z",expires_at:"2026-12-19T01:05:00Z"};
  const state={viewer:true, approved:true, authenticated:true, direct:false, holder:false};
  const eq=vi.fn(),gte=vi.fn();
  const from=vi.fn((name:string)=>{
    const builder={eq, gte, select:vi.fn(), gt:vi.fn(), in:vi.fn(), match:vi.fn(), order:vi.fn(),
      maybeSingle:async()=>({data:name==="camera_preview_sessions" && state.viewer
        ? {camera_id:"cam", requester_user_id:"owner", created_at:"2026-12-19T00:59:00Z",offer_sdp:state.direct ? "v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=sctp-port:5000\r\n" : null} : name==="camera_control_leases" && state.holder ? {expires_at:new Date(Date.now()+10000).toISOString()} : null,error:null}),
      limit:async()=>({data:[],error:null}),
    };
    for(const fn of [eq,gte,builder.select,builder.gt,builder.in,builder.match,builder.order]) fn.mockReturnValue(builder);
    return builder;
  });
  const grant=vi.fn(async()=>state.approved?override:null);
  return {id,pause,override,state,from,grant,gte,eq};
});
vi.mock("server-only", () => ({}));
vi.mock("@/lib/cameras/agent-auth",()=>({
  readBearerToken:()=> "test-token",
  authenticateCameraDevice:async()=>h.state.authenticated
    ? {ok:true,admin:{from:h.from},device:{id:"booth",venue_id:"venue",...h.pause}} : {ok:false,status:401,error:"bad token"},
}));
vi.mock("@/lib/cameras/room-view-takeover",()=>({ROOM_TAKEOVER_CAPABILITY:"Room View ready · PTZ takeover v1 ·",activeRoomTakeover:h.grant}));
vi.mock("@/lib/cameras/room-view-session",()=>({roomViewHostEnabled:()=>true}));
beforeEach(()=>{
  vi.clearAllMocks();
  Object.assign(h.state,{viewer:true,approved:true,authenticated:true, direct:false, holder:false});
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


it("requires the existing holder lease for direct motion and never sends queued movement", async()=>{
 h.pause.remote_control_enabled=true;
 h.state.direct=true;
 expect((await (await motion()).json()).directControlMs).toBe(0);
 expect(h.eq).toHaveBeenCalledWith("holder_user_id","owner");
 expect(h.eq).toHaveBeenCalledWith("venue_id","venue");
 expect(h.eq).toHaveBeenCalledWith("camera_id","cam");
 h.state.holder=true;
 expect((await (await motion()).json()).directControlMs).toBe(1500);
 const query = h.from.mock.results.filter(({value})=> value.in.mock.calls.length).at(-1)!;
 expect(query.value.in).toHaveBeenCalledWith("kind",["ptz_stop","ptz_preset_recall"]);
 h.pause.remote_control_enabled=false;
 h.state.approved=false;
 expect((await motion()).status).toBe(403);
});
