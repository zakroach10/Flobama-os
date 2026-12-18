import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { issueDesktopGrant, type DesktopActor } from "../src/lib/auth/desktop-session";
import { FLO_BAMA_VENUE_ID } from "../src/lib/constants";
import { POST } from "../src/app/api/agent/v1/occupancy/route";

const createAdmin = vi.hoisted(()=>vi.fn());
vi.mock("@/lib/supabase/admin",()=>({createServiceRoleClient:createAdmin}));
const runId="88888888-8888-4888-8888-888888888888";
const revision="2026-12-18T18:00:00.000Z";
const zones=Array.from({length:6},(_,i)=>({label:"Zone "+i,preset:20+i,left:0,right:1}));
const camera={source_key:"room",title:"Room camera",connection_target:"NDI Room",protocol:"ndi_ptz",is_program_output:false,is_simulated:false};
const mock=(extra:Record<string,unknown>={},blocked=false)=>{
  const settings={venue_id:"venue",enabled:true,calibrated:true,ecamm_device_id:null,camera_source_key:"room",presets:zones,
    return_preset:9,automatic:false,updated_at:revision,active_run:null,run_started_at:null,...extra};
  const lookup:Record<string,unknown>={occupancy_client_credentials:{venue_id:settings.venue_id},occupancy_settings:settings,
    camera_sources:[camera],production_device_status:{error:true},camera_control_leases:blocked?[{camera_id:1}]:[],camera_commands:[],camera_hidden_sources:[]};
  const reads:string[]=[];const writes:Record<string,unknown>[]=[];
  createAdmin.mockReturnValue({from(table:string){
    reads.push(table);
    let changed=false;
    const many=lookup[table];
    const result={data:many,error:null};
    const builder={
      select(){return builder},eq(){return builder},gt(){return builder},limit(){return builder},order(){return builder},or(){return builder},is(){return builder},
      update(value:Record<string,unknown>){writes.push(value);changed=true;return builder},
      maybeSingle(){return Promise.resolve({data:changed?{active_run:runId}:Array.isArray(many)?many[0]??null:many,error:null})},
      then(resolve:(value:unknown)=>unknown){return Promise.resolve(resolve(result))},
    };
    return builder;
  }});
  return {reads,writes};
};
const post=async(body:object)=>(await POST(new Request("https://example.test/api/agent/v1/occupancy",{
  method:"POST",headers:{authorization:"Bearer "+"a".repeat(43),"content-type":"application/json"},body:JSON.stringify(body),
}))).json();
describe("operator-pause room sweeps",()=>{
  beforeEach(()=>createAdmin.mockReset());
  it("claims six ordered optical presets without an Ecamm client",async()=>{
    const f=mock();
    const response=await post({operation:"poll",localReady:true,manual:true,scanMode:"operator-pause"});
    expect(response.run).toMatchObject({scanMode:"operator-pause",zones,returnPreset:9,source:"NDI Room"});
    expect(f.reads).not.toContain("production_device_status");
  });
  it("still refuses a disarmed client, master-disable and an active PTZ lease",async()=>{
    for(const [patch,blocked,armed] of [[{},false,false],[{enabled:false},false,true],[{},true,true]] as const){
      const f=mock(patch,blocked);
      const response=await post({operation:"poll",localReady:armed,manual:true,scanMode:"operator-pause"});
      expect(response.run).toBeNull();
      expect(f.writes.some(w=>"active_run" in w)).toBe(false);
    }
  });
  it("legacy desktops are never granted a six-zone sweep",async()=>{
    mock();
    expect(await post({operation:"poll",localReady:true,manual:true})).toMatchObject({run:null,reason:"Update FloBama OS to scan more than three zones."});
  });
  it("requires the current run, settings revision and exact configured camera for a scan preview",async()=>{
    const input={operation:"monitor",passive:false,scanMode:"operator-pause",revision,sourceKey:"room",runId};
    const active={active_run:runId,run_started_at:new Date().toISOString()};
    const f=mock(active);
    expect(await post(input)).toMatchObject({allowed:true,source:"NDI Room"});
    expect(f.reads).not.toContain("production_device_status");
    expect(await post({...input,revision:"previous"})).toMatchObject({allowed:false});
    expect(await post({...input,sourceKey:"another"})).toMatchObject({allowed:false});
    mock();
    expect(await post(input)).toMatchObject({allowed:false});
  });
});

describe("off-show calibration permission",()=>{
  it("requires venue scans disabled and the exact registered camera without a lease",async()=>{
    const old=mock({enabled:false});
    expect(await post({operation:"calibrate"})).toMatchObject({allowed:true,sourceKey:"room",source:"NDI Room"});
    expect(old.writes).toEqual([]);
    mock({enabled:true});
    expect(await post({operation:"calibrate"})).toMatchObject({allowed:false});
    mock({enabled:false,active_run:runId,run_started_at:new Date().toISOString()});
    expect(await post({operation:"calibrate"})).toMatchObject({allowed:false});
    mock({enabled:false},true);
    expect(await post({operation:"calibrate"})).toMatchObject({allowed:false,reason:"Paused: PTZ control is in use."});
  });
});

describe("Mac-only sweep settings",()=>{
  const challenge="c".repeat(64), key="synthetic-no-production-key";
  const actor:DesktopActor={userId:"mac-user",name:"Staff",role:"admin",modules:["cameras"],occupancy:true,configureOccupancy:true,localSettings:true,configureRunner:false,runnerStatus:true};
  beforeEach(()=>{createAdmin.mockReset();vi.stubEnv("CRON_SECRET",key);});
  afterEach(()=>vi.unstubAllEnvs());
  const proof=(configure=true)=>({grant:issueDesktopGrant({...actor,configureOccupancy:configure},challenge,key),challenge});
  const write={operation:"setupSave",revision,sourceKey:"room",zones:zones.slice(0,1),returnPreset:9,verified:true,automatic:true,interval:5};
  it("requires both the paired venue and an authentic administrator grant",async()=>{
    for(const [patch,attempt] of [
      [{venue_id:FLO_BAMA_VENUE_ID,enabled:false},{...write,proof:proof(false)}],
      [{venue_id:FLO_BAMA_VENUE_ID,enabled:false},{...write,proof:{...proof(),challenge:"a".repeat(64)}}],
      [{enabled:false},{...write,proof:proof()}],
    ] as const){
      const f=mock(patch);
      expect(await post(attempt)).toMatchObject({ok:false});
      expect(f.writes).toEqual([]);
    }
  });
  it("cannot write from a stale revision or while scanning is enabled",async()=>{
    for(const patch of [{enabled:true},{enabled:false,updated_at:"2026-12-18T19:00:00.000Z"},{enabled:false,active_run:runId}]){
      const f=mock({venue_id:FLO_BAMA_VENUE_ID,...patch});
      expect(await post({...write,proof:proof()})).toMatchObject({ok:false});
      expect(f.writes).toEqual([]);
    }
  });
  it("saves a schedule without enabling movement, then enables separately",async()=>{
    const f=mock({venue_id:FLO_BAMA_VENUE_ID,enabled:false});
    expect(await post({...write,proof:proof()})).toMatchObject({ok:true});
    expect(f.writes[0]).toMatchObject({enabled:false,automatic:true,interval_minutes:5,presets:zones.slice(0,1)});
    expect(await post({operation:"setupEnable",revision,proof:proof()})).toMatchObject({ok:true});
    expect(f.writes[1]).toMatchObject({enabled:true});
  });
  it("permits a supported armed client to claim a due single-view scan",async()=>{
    const f=mock({presets:zones.slice(0,1),automatic:true,last_started_at:null,interval_minutes:5});
    const base={operation:"poll",localReady:true,scanMode:"operator-pause"};
    expect(await post(base)).toMatchObject({run:null});
    expect(await post({...base,singleZone:true})).toMatchObject({run:{zones:zones.slice(0,1),source:"NDI Room"}});
    expect(f.writes.filter(w=>"active_run" in w)).toHaveLength(1);
  });
});
