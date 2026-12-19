import { expect,it } from "vitest";
import { createLatestPtzInput,freshestRoomSample } from "../src/lib/cameras/latest-ptz-input";

const flush=async()=>{await Promise.resolve();await Promise.resolve();await Promise.resolve();};

it("keeps the latest held direction and never plays earlier presses in order",async()=>{
 let now=100,done!:()=>void;
 const log:string[]=[];
 const q=createLatestPtzInput({now:()=>now});
 q.move(now,()=>{log.push("left");return new Promise<void>(r=>{done=r;});});
 q.move(now,()=>{log.push("up");});
 q.move(now,()=>{log.push("right");});
 expect(log).toEqual(["left"]);
 now+=30;done();await flush();
 expect(log).toEqual(["left","right"]);
});

it("release cancels pending motion and gets priority over the next still-held direction",async()=>{
 let now=50,done!:()=>void;
 const log:string[]=[];
 const q=createLatestPtzInput({now:()=>now});
 q.move(now,()=>{log.push("left");return new Promise<void>(r=>{done=r;});});
 q.move(now,()=>{log.push("stale");});
 q.release(()=>{log.push("stop");});
 q.move(now,()=>{log.push("right");});
 done();await flush();
 expect(log).toEqual(["left","stop","right"]);
});

it("discards a held input that is stale before it can leave the browser",async()=>{
 let now=1000,done!:()=>void;
 const log:string[]=[];
 const q=createLatestPtzInput({now:()=>now});
 q.move(now,()=>new Promise<void>(r=>{done=r;}));
 q.move(now,()=>{log.push("late");});
 now+=351;done();await flush();
 expect(log).toEqual([]);
});

it("caps the sender clock to server receipt and rejects expired gestures",()=>{
 expect(freshestRoomSample(2050,2000)).toBe(2000);
 expect(freshestRoomSample(1150,2000)).toBe(1150);
 expect(freshestRoomSample(800,2000)).toBe(800);
 expect(freshestRoomSample(201,2000)).toBe(201);
 expect(freshestRoomSample(200,2000)).toBeNull();
 expect(freshestRoomSample(3500,2000)).toBeNull();
 expect(freshestRoomSample("2000",2000)).toBeNull();
});
