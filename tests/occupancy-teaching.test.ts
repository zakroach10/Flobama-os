import {describe,expect,it} from "vitest";
import {addTaughtZones,parseTaughtZones,settingsSchema} from "../src/lib/occupancy/schema";
describe("camera teaching editor",()=>{
 it("parses bounded, distinct captured presets in capture order",()=>{
  expect(parseTaughtZones('[{"preset":23,"label":"Back"},{"preset":20,"label":"Front"}]')).toEqual([{preset:23,label:"Back"},{preset:20,label:"Front"}]);
  for(const bad of ['x','[{"preset":-1,"label":"Bad"}]','[{"preset":20,"label":"A"},{"preset":20,"label":"B"}]'])
   expect(parseTaughtZones(bad)).toEqual([]);
 });
 it("keeps existing geometry and adds safe draft defaults with unique names",()=>{
  const label="A".repeat(40),zone={preset:1,label,left:.1,right:.8,screenMasks:[{left:.2,right:.3,top:.4,bottom:.6}]};
  const combined=addTaughtZones([zone],[{preset:1,label:"Ignored"},{preset:20,label:label.toLowerCase()},{preset:21,label:"Side"}]);
  expect(combined[0]).toEqual(zone);
  expect(combined[1].label).toHaveLength(40);
  expect(combined[1].label.endsWith(" (2)")).toBe(true);
  expect(combined[2]).toEqual({preset:21,label:"Side",left:0,right:1});
  expect(settingsSchema.safeParse({enabled:false,automatic:false,intervalMinutes:5,sourceKey:"camera",zones:combined,returnPreset:9,calibrated:false,expectedRevision:"2026-12-18T18:00:00+00:00"}).success).toBe(true);
 });
});
