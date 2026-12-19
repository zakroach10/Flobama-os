import { describe, expect, it, vi } from "vitest";
import { issueRoomViewIce, roomViewRelayBudget, roomViewRelayConfig } from "../src/lib/cameras/room-view-relay";

const key = "a".repeat(32);
const cfg = { key, secret: "provider-only" };
const relay = { urls: ["turn:turn.cloudflare.com:3478?transport=udp", "turns:turn.cloudflare.com:443?transport=tcp"], username: "ephemeral-viewer", credential: "ephemeral-secret" };

describe("private Room View relay", () => {
  it("enables only with a valid paired server-side configuration", () => {
    expect(roomViewRelayConfig({})).toBeNull();
    expect(roomViewRelayConfig({ROOM_VIEW_TURN_KEY_ID:key})).toBeNull();
    expect(roomViewRelayConfig({ROOM_VIEW_TURN_KEY_ID:"../../invalid",ROOM_VIEW_TURN_SECRET:"x"})).toBeNull();
    expect(roomViewRelayConfig({ROOM_VIEW_TURN_KEY_ID:key,ROOM_VIEW_TURN_SECRET:cfg.secret})).toEqual(cfg);
  });

  it("passes only filtered short-lived ICE credentials to the peer", async () => {
    const request = vi.fn(async (..._args: Parameters<typeof fetch>) => Response.json({
      iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }, { ...relay, urls: [...relay.urls, "turn:10.0.1.3:3478?transport=udp"], apiToken: cfg.secret }],
      apiToken: cfg.secret,
    }, {status:201}));
    expect(await issueRoomViewIce(cfg, request)).toEqual([relay]);
    const [url, options] = request.mock.calls[0];
    expect(url).toBe(`https://rtc.live.cloudflare.com/v1/turn/keys/${key}/credentials/generate-ice-servers`);
    expect(options).toMatchObject({method:"POST",redirect:"error",cache:"no-store",headers:{authorization:`Bearer ${cfg.secret}`},body:'{"ttl":7200}'});
  });

  it("fails closed on invalid relay replies without surfacing a provider secret", async () => {
    await expect(issueRoomViewIce(cfg, async () => Response.json({error:cfg.secret},{status:401}))).rejects.toThrow(/^Room View relay is unavailable\.$/);
    await expect(issueRoomViewIce(cfg, async () => Response.json({iceServers:[{...relay,urls:["turn:localhost:3478?transport=udp"]}]}))).rejects.toThrow(/no usable servers/);
  });

  it("enforces a distinct persistent quota for the paired booth and viewers", async () => {
    const rpc = vi.fn().mockResolvedValueOnce({data:{allowed:true},error:null}).mockResolvedValue({data:{allowed:false},error:null});
    type DB = Parameters<typeof roomViewRelayBudget>[0];
    const db = {rpc} as unknown as DB;
    expect(await roomViewRelayBudget(db,"venue","viewer")).toBe(true);
    expect(await roomViewRelayBudget(db,"venue","booth")).toBe(false);
    expect(rpc).toHaveBeenNthCalledWith(1,"integration_consume_rate_limit",{p_bucket_key:"room-view-relay:venue:viewer",p_limit:24,p_window_seconds:300});
    expect(rpc).toHaveBeenNthCalledWith(2,"integration_consume_rate_limit",{p_bucket_key:"room-view-relay:venue:booth",p_limit:24,p_window_seconds:300});
  });
});
