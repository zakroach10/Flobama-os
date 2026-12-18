import { describe, expect, it } from "vitest";
import { ecammIsActive, ecammIsIdle } from "../src/lib/occupancy/schema";
const now=Date.now();
const row={reported_at:new Date(now).toISOString(),last_success_at:new Date(now).toISOString(),last_error:null,button_label:"Start Recording",pause_button_label:null,endpoint_status:{live:{connected:true,broadcast:{active:false,kind:"idle"}}}};
describe("passive preview production status",()=>{
 it("distinguishes unknown runner telemetry from confirmed recording and verified idle",()=>{
  expect(ecammIsActive(row,now)).toBe(false);
  expect(ecammIsIdle(row,now)).toBe(true);
  const unknown={...row,last_success_at:null};
  expect(ecammIsActive(unknown,now)).toBe(false);
  expect(ecammIsIdle(unknown,now)).toBe(false);
  const active={...row,button_label:"Stop Recording",endpoint_status:{live:{connected:true,broadcast:{active:true,kind:"recording"}}}};
  expect(ecammIsActive(active,now)).toBe(true);
  expect(ecammIsIdle(active,now)).toBe(false);
  expect(ecammIsActive({...active,reported_at:new Date(now-9000).toISOString()},now)).toBe(false);
  expect(ecammIsIdle({...active,reported_at:new Date(now-9000).toISOString()},now)).toBe(false);
 });
 it("keeps paused recording blocked",()=>{
  const paused={...row,pause_button_label:"Resume Recording"};
  expect(ecammIsActive(paused,now)).toBe(true);
  expect(ecammIsIdle(paused,now)).toBe(false);
 });
});
