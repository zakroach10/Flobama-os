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
