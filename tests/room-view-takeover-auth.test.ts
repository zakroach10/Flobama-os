import { beforeEach, expect, it, vi } from "vitest";
import { beginRoomTakeoverAction,endRoomTakeoverAction } from "@/actions/room-view-takeover";

const h=vi.hoisted(()=>{
  const userId="00000000-0000-4000-8000-000000000001";
  const id="00000000-0000-4000-8000-000000000009";
  const state={ viewer:true, device:true, validPassword:true, rateAllowed:true, role:"admin" };
  const signIn=vi.fn(async({password}:{password:string})=>state.validPassword && password==="test-only"
    ? {data:{user:{id:userId},session:{}},error:null}
    : {data:{user:null,session:null},error:{message:"invalid"}});
  const signOut=vi.fn(async()=>({error:null}));
  const upsert=vi.fn(async()=>({error:null}));
  const insert=vi.fn(async()=>({error:null}));
  const deleted=vi.fn(async()=>({error:null}));
  const builder=(table:string)=>{
    const o={select:vi.fn(),eq:vi.fn(),gt:vi.fn(),is:vi.fn(),like:vi.fn(),upsert,insert,
      delete:vi.fn(()=>{
        o.eq.mockImplementationOnce(()=>deleted());
        return o;
      }),
      maybeSingle:vi.fn(async()=>({data:table==="camera_preview_sessions" && state.viewer
        ? {id,camera_id:"cam",device_id:"booth"} : table==="camera_connector_devices" && state.device ? {id:"booth"} : null})),
    };
    for(const f of [o.select,o.eq,o.gt,o.is,o.like]) f.mockReturnValue(o);
    return o;
  };
  const from=vi.fn(builder);
  const rpc=vi.fn(async()=>({data:{allowed:state.rateAllowed},error:null}));
  return {id,userId,state,signIn,signOut,upsert,insert,deleted,from,rpc};
});
vi.mock("@/lib/auth/staff",()=>({getStaffContext:async()=>({status:"ok",userId:h.userId,email:"owner@example.test",role:h.state.role,venue:{id:"venue"}})}));
vi.mock("@/lib/auth/permissions",()=>({canConfigureCameraConnector:(role:string)=>role==="admin"}));
vi.mock("@/lib/supabase/admin",()=>({createServiceRoleClient:()=>({from:h.from,rpc:h.rpc})}));
vi.mock("@/lib/supabase/anon",()=>({createAnonSupabaseClient:()=>({auth:{signInWithPassword:h.signIn,signOut:h.signOut}})}));

beforeEach(()=>{
  vi.clearAllMocks();
  Object.assign(h.state,{viewer:true,device:true,validPassword:true,rateAllowed:true,role:"admin"});
  vi.stubEnv("FLOBAMA_LAN_ROOM_VIEW","1");
  vi.stubEnv("FLOBAMA_ROOM_TAKEOVER_USER_ID",h.userId);
});
const request=()=>({sessionId:h.id,password:"test-only"});

it("confirms only the signed-in owner's password and records a five-minute session-bound grant",async()=>{
  const result=await beginRoomTakeoverAction(request());
  expect(result.ok).toBe(true);
  expect(h.signIn).toHaveBeenCalledExactlyOnceWith({email:"owner@example.test",password:"test-only"});
  expect(h.signOut).toHaveBeenCalledExactlyOnceWith({scope:"local"});
  const row=h.upsert.mock.calls[0] as unknown as [{session_id:string,confirmed_at:string,expires_at:string}];
  expect(row[0].session_id).toBe(h.id);
  expect(Date.parse(row[0].expires_at)-Date.parse(row[0].confirmed_at)).toBe(300_000);
  expect(JSON.stringify(h.insert.mock.calls)).not.toContain("test-only");
});

it("never checks passwords for a non-owner admin or the owner without admin permissions",async()=>{
  vi.stubEnv("FLOBAMA_ROOM_TAKEOVER_USER_ID","different");
  expect((await beginRoomTakeoverAction(request())).ok).toBe(false);
  vi.stubEnv("FLOBAMA_ROOM_TAKEOVER_USER_ID",h.userId);
  h.state.role="viewer";
  expect((await beginRoomTakeoverAction(request())).ok).toBe(false);
  expect(h.signIn).not.toHaveBeenCalled();
  expect(h.upsert).not.toHaveBeenCalled();
});

it("rate limits before checking passwords and refuses incorrect passwords",async()=>{
  h.state.rateAllowed=false;
  expect((await beginRoomTakeoverAction(request())).ok).toBe(false);
  expect(h.signIn).not.toHaveBeenCalled();
  h.state.rateAllowed=true;h.state.validPassword=false;
  expect((await beginRoomTakeoverAction(request())).ok).toBe(false);
  expect(h.upsert).not.toHaveBeenCalled();
});

it("requires an active viewer and an upgraded, paired booth",async()=>{
  h.state.viewer=false;
  expect((await beginRoomTakeoverAction(request())).ok).toBe(false);
  h.state.viewer=true;h.state.device=false;
  expect((await beginRoomTakeoverAction(request())).ok).toBe(false);
  expect(h.upsert).not.toHaveBeenCalled();
});

it("ends an owned takeover, without touching the video row",async()=>{
  expect((await endRoomTakeoverAction(h.id)).ok).toBe(true);
  expect(h.deleted).toHaveBeenCalledOnce();
  expect(h.upsert).not.toHaveBeenCalled();
});
