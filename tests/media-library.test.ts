import { expect, it } from "vitest";
import { groupLibraryRecords, type LibraryRecord } from "@/lib/screens/media-library";

const canonical = (path: string) => `https://storage.example.test/screen-ads/${path}`;
const record: LibraryRecord = {
  id:"a",title:"Lanterns",group:"wall",kind:"image",path:"venue/house/a.png",url:canonical("venue/house/a.png"),
  createdAt:"2026-12-20T00:00:00Z",state:"Enabled",uses:["In a wall playlist"],
};

it("groups only exact shared file paths and preserves references", () => {
  const rows = groupLibraryRecords([record,{ ...record,id:"b",group:"uploads",state:"Expired",uses:[] }],canonical);
  expect(rows).toHaveLength(1);
  expect(rows[0].preview).toBe(record.url);
  expect(rows[0].records.map((r)=>r.group)).toEqual(["wall","uploads"]);
  expect(rows[0].records[0].uses).toEqual(["In a wall playlist"]);
});

it("keeps external, mismatched, or dynamic records separate and does not embed them", () => {
  const rows = groupLibraryRecords([
    record,{ ...record,id:"b",url:"https://external.invalid/filename" },
    { ...record,id:"c",group:"uploads",url:canonical("other/house/a.png") },
    { ...record,id:"d",url:null,path:null,kind:"obs" },
  ],canonical);
  expect(rows).toHaveLength(4);
  expect(rows.slice(1).map((r)=>r.preview)).toEqual([null,null,null]);
});

it("finds a record older than the newest 250 and keeps nonmatching aliases", async () => {
  const {readMediaSource} = await import("@/lib/screens/media-library");
  const older = { ...record, title: "Old house logo" };
  const alias = { ...record, id:"alias",title:"Rotation A",group:"uploads" as const };
  const catalog = [...Array.from({length:250}, (_,i)=>({ ...record,id:`new-${i}`,path:null,url:null })), older,alias];
  const {data,truncated} = await readMediaSource((from,to)=>Promise.resolve({data:catalog.slice(from,to+1),error:null}),2000);
  const hits = groupLibraryRecords(data, canonical).filter((g)=>g.records.some((entry)=>entry.title === older.title));
  expect(truncated).toBe(false);
  expect(hits[0].records.map((r)=>r.title)).toEqual(["Old house logo","Rotation A"]);
});

it("reports truncation or failed pages rather than a complete negative result", async()=>{
  const {readMediaSource} = await import("@/lib/screens/media-library");
  const catalog = Array.from({length:300},()=>record);
  expect((await readMediaSource((f,t)=>Promise.resolve({data:catalog.slice(f,t+1),error:null}),250)).truncated).toBe(true);
  const result = await readMediaSource((f,t)=>Promise.resolve(f===0?{data:catalog.slice(f,t+1),error:null}:{data:null,error:"offline"}),2000);
  expect(result.error).toBe("offline");
  expect(result.data).toHaveLength(250);
});
