import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "../src/app/api/agent/v1/cameras/room-ice/route";
import { FLOBAMA_ROOM_VIEW_PILOT_VENUE as venue } from "../src/lib/cameras/room-view-session";

const id = "2812e059-cd75-41ea-aaaa-9be997a59fcc";
const m = vi.hoisted(() => ({ authenticate: vi.fn(), budget: vi.fn(), issue: vi.fn() }));
vi.mock("@/lib/cameras/agent-auth", () => ({
  readBearerToken: (request: Request) => request.headers.get("authorization")?.slice(7),
  authenticateCameraDevice: m.authenticate,
}));
vi.mock("@/lib/cameras/room-view-relay", () => ({
  roomViewRelayConfig: () => ({ key:"stub",secret:"server-only" }),
  roomViewRelayBudget: m.budget,
  issueRoomViewIce: m.issue,
}));

const send = (bearer = "paired-test", idOverride = id) =>
  POST(new Request("http://localhost", {method:"POST",headers:bearer ? {authorization:`Bearer ${bearer}`} : {},
    body:JSON.stringify({sessionId:idOverride})}));
const scope = () => {
  const eq = vi.fn().mockReturnThis();
  const row = vi.fn().mockResolvedValue({data:{id,offer_sdp:"v=0\r\na=candidate:1 1 udp 42 192.0.2.1 50000 typ relay\r\n"},error:null});
  const query = { select:vi.fn().mockReturnThis(), eq, gt:vi.fn().mockReturnThis(), maybeSingle:row };
  m.authenticate.mockResolvedValue({ok:true,device:{id:"exact-mac",venue_id:venue},admin:{from:()=>query}});
  return {eq,row};
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("VERCEL_ENV","production");
  m.budget.mockResolvedValue(true);
  m.issue.mockResolvedValue([{ urls:"turns:turn.cloudflare.com:443?transport=tcp", username:"temp",credential:"temp" }]);
});
afterEach(() => vi.unstubAllEnvs());

it("never issues relay credentials to unauthorized or differently scoped devices", async () => {
  expect((await send("")).status).toBe(401);
  m.authenticate.mockResolvedValueOnce({ok:false,status:401,error:"Revoked"});
  expect((await send()).status).toBe(401);
  m.authenticate.mockResolvedValueOnce({ok:true,device:{venue_id:"another-venue"}});
  expect((await send()).status).toBe(403);
  const {row} = scope();
  row.mockResolvedValueOnce({data:null,error:null});
  expect((await send()).status).toBe(404);
  expect(m.issue).not.toHaveBeenCalled();
});

it("gives the paired booth short-lived credentials only for a current requested relay session", async () => {
  const {eq,row} = scope();
  const response = await send();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect((await response.json()).iceServers[0].credential).toBe("temp");
  expect(eq.mock.calls).toEqual([["id",id],["device_id","exact-mac"],["venue_id",venue],["mode","webrtc"],["status","requested"]]);
  expect(m.issue).toHaveBeenCalledOnce();
  row.mockResolvedValueOnce({data:{id,offer_sdp:"v=0"},error:null});
  expect(await (await send()).json()).toEqual({iceServers:[]});
  expect(m.issue).toHaveBeenCalledOnce();
  m.budget.mockResolvedValueOnce(false);
  expect((await send()).status).toBe(429);
  expect(m.issue).toHaveBeenCalledOnce();
});
