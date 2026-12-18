import test from "node:test";
import assert from "node:assert/strict";
import {nextTeachingSlot,cleanTaughtZones} from "./lib.mjs";

test("allocates ordered slots without replacing a draft or venue presets",()=>{
 const pool={first:20,count:2};
 assert.equal(nextTeachingSlot(pool,[1,2,3],[]),20);
 assert.equal(nextTeachingSlot(pool,[1,2,3],[{preset:20}]),21);
 assert.equal(nextTeachingSlot(pool,[1,2,3],[{preset:20},{preset:21}]),null);
 assert.equal(nextTeachingSlot(pool,[21],[]),null);
});
test("fails closed on unknown protected slots and invalid ranges",()=>{
 for(const pool of [null,{first:-1,count:1},{first:98,count:3},{first:1,count:7},{first:"20",count:2}])
  assert.equal(nextTeachingSlot(pool,[],[]),null);
 assert.equal(nextTeachingSlot({first:20,count:1},null,[]),null);
});
test("reloads clean captured zones in their original order",()=>{
 assert.deepEqual(cleanTaughtZones([{preset:23,label:" Back "},{preset:20,label:"Front"},{preset:23,label:"Duplicate"},{preset:-1,label:"Invalid"}]),
  [{preset:23,label:"Back"},{preset:20,label:"Front"}]);
});
