import { expect, it } from "vitest";
import { createRoomStartupTiming, roomLoadingStep } from "@/lib/cameras/room-startup-timing";

it("reports elapsed intervals separately and stops total at the first picture",()=>{
  let now=150;
  const tracker=createRoomStartupTiming(()=>now);
  now+=200;tracker.mark("relay-credentials");
  now+=3300;tracker.mark("browser-candidates");
  now+=450;tracker.mark("request-session");
  now+=8100;tracker.mark("booth-answer");
  now+=4800;tracker.mark("answer-to-picture");
  now+=5000;
  expect(tracker.mark("answer-to-picture")).toBeNull();
  const timing=tracker.snapshot(true,false);
  expect(timing.totalMs).toBe(16850);
  expect(timing.phases.map((step)=>step.ms)).toEqual([200,3300,450,8100,4800]);
});
it("labels unfinished work and distinguishes autoplay waits",()=>{
  let now=0;const tracker=createRoomStartupTiming(()=>now);
  now=650;tracker.mark("relay-credentials");
  now=5000;
  expect(tracker.snapshot(false,true)).toMatchObject({totalMs:5000,complete:false,manualPlay:true});
  expect(tracker.snapshot(false,true).phases.at(-1)?.ms).toBeNull();
});


it("advances only on reported steps and never fills the bar before a picture",()=>{
  expect(roomLoadingStep(0)).toMatchObject({index:0,label:"Preparing a private connection"});
  expect(roomLoadingStep(3)).toMatchObject({index:3,label:"Connecting to the booth"});
  expect(roomLoadingStep(4)).toMatchObject({index:4,label:"Waiting for the first picture"});
  expect(roomLoadingStep(12).index).toBe(4);
});
