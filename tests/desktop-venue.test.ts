import { describe, expect, it, vi, beforeEach } from "vitest";
import { desktopAccessToken, desktopBearer, withDesktopAccessToken } from "@/lib/auth/desktop-request";

const mock = vi.hoisted(()=>({
  context: vi.fn(), actor: vi.fn(), db: vi.fn(), scene: vi.fn(), stationScene: vi.fn(), stationDashboard: vi.fn(), schedule: vi.fn(), artist: vi.fn(), interact:vi.fn(), trivia:vi.fn(), createMedia:vi.fn(), storageInfo:vi.fn(), mediaLookup:vi.fn(),
}));
vi.mock("@/lib/auth/staff",()=>({getStaffContext:mock.context}));
vi.mock("@/lib/auth/desktop-session",()=>({desktopActor:mock.actor}));
vi.mock("@/lib/supabase/server",()=>({createServerSupabaseClient:mock.db}));
vi.mock("@/actions/led-wall",()=>({activateLedWallSceneAction:mock.scene,createLedMediaSceneAction:mock.createMedia}));
vi.mock("@/actions/server-station",()=>({activateServerStationSceneAction:mock.stationScene}));
vi.mock("@/lib/queries/artist-led",()=>({listTodayLedListings:mock.schedule}));
vi.mock("@/actions/artist-led",()=>({activateArtistLedAction:mock.artist}));
vi.mock("@/actions/audience",()=>({startAudienceSessionAction:mock.interact}));
vi.mock("@/actions/trivia",()=>({startTriviaAction:mock.trivia}));
import { POST } from "@/app/api/desktop/venue/route";
const token="a.b.c";
const body=(module:string, operation:string, input:object={})=>JSON.stringify({module,operation,input});
function call(raw:string,authorization?:string,origin?:string){
  return POST(new Request("https://flobama-os.vercel.app/api/desktop/venue",{method:"POST",headers:{"content-type":"application/json",...(authorization?{authorization}:{}),...(origin?{origin}:{})},body:raw}));
}
beforeEach(()=>{
  vi.clearAllMocks();
  mock.context.mockResolvedValue({status:"ok",role:"admin",menus:["screens"],venue:{id:"venue",timezone:"America/Chicago"},userId:"user"});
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
  it("requires scene, artist and event to match the current venue listing before starting a scheduled visual",async()=>{
    const ids={eventId:"00000000-0000-4000-8000-000000000001",artistId:"00000000-0000-4000-8000-000000000002",sceneId:"00000000-0000-4000-8000-000000000003"};
    mock.schedule.mockResolvedValue({ listings:[{eventId:ids.eventId,artists:[{artistId:ids.artistId,scenes:[{sceneId:ids.sceneId}]}]}] });
    mock.artist.mockResolvedValue({ok:true,message:"Accepted"});
    const wrong=await call(body("wall","artist",{...ids,sceneId:"00000000-0000-4000-8000-000000000004"}),"Bearer "+token);
    expect((await wrong.json()).ok).toBe(false);
    expect(mock.artist).not.toHaveBeenCalled();
    const result=await call(body("wall","artist",{...ids,venueId:"elsewhere"}),"Bearer "+token);
    expect((await result.json()).ok).toBe(true);
    expect(mock.schedule).toHaveBeenCalledWith({}, "venue", "America/Chicago");
    expect(mock.artist).toHaveBeenCalledWith(ids);
  });
  it("does not let basic wall permission bypass the Interactor menu or limited station access",async()=>{
    expect((await call(body("wall","interactorStart"),"Bearer "+token)).status).toBe(403);
    expect(mock.interact).not.toHaveBeenCalled();
    mock.actor.mockResolvedValue({modules:["stationWall"],role:"server"});
    expect((await call(body("stationWall","triviaStart"),"Bearer "+token)).status).toBe(400);
    expect(mock.trivia).not.toHaveBeenCalled();
  });
  it("saves only a matching verified upload under the authorized user and venue",async()=>{
    const id="00000000-0000-4000-8000-000000000003";
    const bucket={info:mock.storageInfo,getPublicUrl:vi.fn((path:string)=>({data:{publicUrl:"https://assets.example.test/"+path}}))};
    const query={select:vi.fn(),eq:vi.fn(),maybeSingle:mock.mediaLookup};
    query.select.mockReturnValue(query);query.eq.mockReturnValue(query);
    mock.db.mockResolvedValue({storage:{from:vi.fn(()=>bucket)},from:vi.fn(()=>query)});
    mock.mediaLookup.mockResolvedValue({data:null,error:null});
    mock.storageInfo.mockResolvedValue({data:{size:101,contentType:"image/png"},error:null});
    const input={id,title:"Verified ad",contentType:"image/png",sizeBytes:100};
    const denied=await call(body("wall","wallMediaSave",input),"Bearer "+token);
    expect(denied.status).toBe(409);
    expect(mock.createMedia).not.toHaveBeenCalled();
    mock.storageInfo.mockResolvedValue({data:{size:100,contentType:"image/png"},error:null});
    mock.createMedia.mockResolvedValue({ok:true,message:"Saved"});
    const response=await call(body("wall","wallMediaSave",{...input,storagePath:"outside/other.png",publicUrl:"https://elsewhere.test/x.png"}),"Bearer "+token);
    expect(await response.json()).toMatchObject({ok:true,sceneId:id});
    expect(mock.createMedia.mock.lastCall?.[0].storagePath).toMatch(/^venue\/led\/desktop-[a-f0-9]{24}-[a-f0-9-]+\.png$/);
    expect(mock.createMedia.mock.lastCall?.[0].publicUrl).toMatch(/^https:\/\/assets\.example\.test\/venue\//);
    expect(mock.scene).not.toHaveBeenCalled();
  });
  it("keeps concurrent desktop request tokens isolated",async()=>{
    const result=await Promise.all(["one","two"].map(t=>withDesktopAccessToken(t,async()=>{await new Promise(r=>setTimeout(r,2));return desktopAccessToken()})));
    expect(result).toEqual(["one","two"]);expect(desktopAccessToken()).toBeUndefined();
    expect(desktopBearer(new Request("https://example.test",{headers:{authorization:"Bearer a.b.c"}}))).toBe(token);
  });
});
