import { describe, expect, it } from "vitest";
import { ecammIsIdle, presetsSchema } from "../src/lib/occupancy/schema";

const now=Date.parse("2026-12-17T15:00:00Z");
const idle={reported_at:new Date(now).toISOString(),last_success_at:new Date(now).toISOString(),last_error:null,button_label:"Start Recording",pause_button_label:null,endpoint_status:{live:{connected:true,broadcast:{active:false,kind:"idle"}}}};
describe("occupancy production guard",()=>{
  it("permits only fresh, explicitly idle Ecamm telemetry",()=>expect(ecammIsIdle(idle,now)).toBe(true));
  it("blocks active recording, streaming, pause, unknown and stale status",()=>{
    for(const patch of [{button_label:"Stop Recording"},{button_label:"End Live"},{pause_button_label:"Resume Recording"},{button_label:"Unknown"},{reported_at:new Date(now-9000).toISOString()},{last_success_at:null},{last_error:"offline"},{endpoint_status:{live:{connected:true,broadcast:{active:true,kind:"recording"}}}},{endpoint_status:{live:{connected:false,broadcast:{active:false,kind:"idle"}}}}]) expect(ecammIsIdle({...idle,...patch},now)).toBe(false);
  });
  it("requires 2–3 distinct wide presets with ordered crop boundaries",()=>{
    const a={label:"Floor",preset:1,left:0,right:0.7};
    expect(presetsSchema.safeParse([a,{label:"Bar",preset:2,left:0.3,right:1}]).success).toBe(true);
    expect(presetsSchema.safeParse([a,a]).success).toBe(false);
    expect(presetsSchema.safeParse([a,{label:"Bar",preset:2,left:0.9,right:0.1}]).success).toBe(false);
  });
});

it("supports up to six close-up coverage zones with unique presets",()=>{
  const six=Array.from({length:6},(_,i)=>({label:"Area "+i,preset:i+20,left:0.1,right:0.94}));
  expect(presetsSchema.safeParse(six).success).toBe(true);
  expect(presetsSchema.safeParse([...six,{...six[0],label:"Extra",preset:40}]).success).toBe(false);
  expect(presetsSchema.safeParse([...six.slice(0,5),{...six[5],preset:six[0].preset}]).success).toBe(false);
});

it("bounds screen exclusions per saved view",()=>{
  const m={left:.2,top:.1,right:.4,bottom:.3};
  const z={label:"Floor",preset:1,left:0,right:1};
  expect(presetsSchema.safeParse([{...z,screenMasks:[m]},{...z,label:"Bar",preset:2}]).success).toBe(true);
  expect(presetsSchema.safeParse([{...z,screenMasks:[{...m,top:.8}]},{...z,label:"Bar",preset:2}]).success).toBe(false);
});
