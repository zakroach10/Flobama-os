import { describe, expect, it, vi, beforeEach } from "vitest";
import { desktopAccessToken, desktopBearer, withDesktopAccessToken } from "@/lib/auth/desktop-request";

const mock = vi.hoisted(()=>({
  context: vi.fn(), actor: vi.fn(), db: vi.fn(), scene: vi.fn(), stationScene: vi.fn(), stationDashboard: vi.fn(),
}));
vi.mock("@/lib/auth/staff",()=>({getStaffContext:mock.context}));
vi.mock("@/lib/auth/desktop-session",()=>({desktopActor:mock.actor}));
vi.mock("@/lib/supabase/server",()=>({createServerSupabaseClient:mock.db}));
vi.mock("@/actions/led-wall",()=>({activateLedWallSceneAction:mock.scene}));
vi.mock("@/actions/server-station",()=>({activateServerStationSceneAction:mock.stationScene}));
import { POST } from "@/app/api/desktop/venue/route";
const token="a.b.c";
const body=(module:string, operation:string, input:object={})=>JSON.stringify({module,operation,input});
function call(raw:string,authorization?:string,origin?:string){
  return POST(new Request("https://flobama-os.vercel.app/api/desktop/venue",{method:"POST",headers:{"content-type":"application/json",...(authorization?{authorization}:{}),...(origin?{origin}:{})},body:raw}));
}
beforeEach(()=>{
  vi.clearAllMocks();
  mock.context.mockResolvedValue({status:"ok",role:"admin",venue:{id:"venue"},userId:"user"});
  mock.actor.mockResolvedValue({modules:["wall"],role:"admin",configureRunner:true});
  mock.db.mockResolvedValue({});
  mock.scene.mockImplementation(async()=>({ok:true,message:"Saved",token:desktopAccessToken()}));
  mock.stationScene.mockResolvedValue({ok:true,message:"Queued"});
});
describe("native desktop venue endpoint",()=>{
  it("rejects missing token, cross-origin callers, and unknown commands before accessing the database",async()=>{
    expect((await call(body("wall","scene"))).status).toBe(401);
    expect((await call(body("wall","scene"),"Bearer "+token,"https://elsewhere.test")).status).toBe(403);
    expect((await call(body("wall","arbitrary"),"Bearer "+token)).status).toBe(400);
    expect(mock.context).not.toHaveBeenCalled();
    expect(mock.scene).not.toHaveBeenCalled();
  });
  it("reuses the existing wall action only inside the authenticated bearer context",async()=>{
    const r=await call(body("wall","scene",{sceneId:"example",venueId:"another"}),"Bearer "+token);
    expect(r.status).toBe(200);
    expect(mock.scene).toHaveBeenCalledWith({sceneId:"example"});
    expect(await r.json()).toEqual({ok:true,message:"Saved",token});
    expect(desktopAccessToken()).toBeUndefined();
  });
  it("rejects revoked or missing feature access, including server requests for unrestricted wall control",async()=>{
    mock.actor.mockResolvedValue({modules:["stationWall"],role:"server"});
    expect((await call(body("wall","scene"),"Bearer "+token)).status).toBe(403);
    expect(mock.scene).not.toHaveBeenCalled();
    expect((await call(body("stationWall","scene",{sceneId:"approved"}),"Bearer "+token)).status).toBe(200);
    expect(mock.stationScene).toHaveBeenCalledWith({sceneId:"approved"});
    mock.context.mockResolvedValue({status:"unauthenticated"});
    expect((await call(body("stationWall","scene"),"Bearer "+token)).status).toBe(401);
  });
  it("keeps concurrent desktop request tokens isolated",async()=>{
    const result=await Promise.all(["one","two"].map(t=>withDesktopAccessToken(t,async()=>{await new Promise(r=>setTimeout(r,2));return desktopAccessToken()})));
    expect(result).toEqual(["one","two"]);expect(desktopAccessToken()).toBeUndefined();
    expect(desktopBearer(new Request("https://example.test",{headers:{authorization:"Bearer a.b.c"}}))).toBe(token);
  });
});
