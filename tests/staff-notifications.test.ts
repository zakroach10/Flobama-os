import { beforeEach,expect,it,vi } from "vitest";
import { GET } from "@/app/api/staff/notifications/route";
import { mergeStaffNotificationReadKeys,notificationHref,unreadStaffNotifications } from "@/lib/navigation/staff-notifications";
const s=vi.hoisted(()=>({
  staff:{status:"ok",menus:["programming","screens"],role:"manager",venue:{id:"test-venue",timezone:"America/Chicago"}} as {
    status:string;menus:string[];role:string;venue:{id:string;timezone:string};
  },
  tables: {} as Record<string,{data:unknown,error:unknown}>,
  calls:[] as Array<[string,...unknown[]]>,
}));
vi.mock("@/lib/auth/staff",()=>({getStaffContext:async()=>s.staff}));
vi.mock("@/lib/supabase/server",()=>({createServerSupabaseClient:async()=>({
  from(name:string){
    s.calls.push(["from",name]);
    const result=Promise.resolve(s.tables[name]);
    const query:Record<string,unknown>={then:result.then.bind(result)};
    for(const method of ["select","eq","is","gte","lte","order","limit","maybeSingle"]){
      query[method]=(...args:unknown[])=>{s.calls.push([method,...args]);return query;};
    }
    return query;
  }
})}));
beforeEach(()=>{
  s.staff={status:"ok",menus:["programming","screens"],role:"manager",venue:{id:"test-venue",timezone:"America/Chicago"}};
  s.calls.length=0;
  s.tables={
    display_devices:{data:{id:"runner",last_seen_at:"2020-01-01T00:00:00Z"},error:null},
    led_wall_agent_status:{data:null,error:null},
    events:{data:[{id:"33333333-3333-4333-8333-333333333333",title:"Fixture show",starts_at:"2099-01-01T01:30:00Z",updated_at:"2098-10-01T02:00:00Z"}],error:null},
  };
});
it("only queries allowed, venue-scoped wall checks and near-term drafts",async()=>{
  const r=await GET();
  expect(r.headers.get("cache-control")).toContain("no-store");
  const b=await r.json();
  expect(b.items.map((x:{kind:string})=>x.kind)).toEqual(["wall","schedule"]);
  expect(s.calls.filter(x=>x[0]==="eq"&&x[1]==="venue_id")).toEqual(Array(3).fill(["eq","venue_id","test-venue"]));
  expect(s.calls).toContainEqual(["eq","status","draft"]);
  expect(s.calls.some(x=>x[0]==="lte"&&x[1]==="starts_at")).toBe(true);
});
it("does not fetch data for unauthenticated, dedicated, or restricted users",async()=>{
  s.staff.status="unauthenticated";
  expect((await GET()).status).toBe(401);
  s.staff.status="ok";s.staff.menus=["screens"];
  expect(await (await GET()).json()).toEqual({items:[],partial:false});
  s.staff.menus=["programming"];s.staff.role="viewer";
  expect(await (await GET()).json()).toEqual({items:[],partial:false});
  expect(s.calls).toEqual([]);
});
it("keeps working if one source fails and reports that failure",async()=>{
  s.tables.display_devices={data:null,error:{message:"internal detail"}};
  const data=await (await GET()).json();
  expect(data.partial).toBe(true);
  expect(data.items.map((x:{kind:string})=>x.kind)).toEqual(["schedule"]);
  expect(JSON.stringify(data)).not.toContain("internal detail");
});
it("saves read keys without changing underlying actions or destinations",()=>{
  const a={key:"wall",kind:"wall" as const,title:"Wall",summary:"",href:notificationHref("wall")};
  expect(unreadStaffNotifications([a],[])).toBe(1);
  expect(unreadStaffNotifications([a],mergeStaffNotificationReadKeys([], [a]))).toBe(0);
  expect(notificationHref("schedule","https://example.invalid")).toBe("/programming");
});
