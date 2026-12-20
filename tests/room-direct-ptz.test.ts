import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindDirectRoomPtz } from "../clients/mac-camera-connector/lib/room-direct-ptz.mjs";

class Channel extends EventTarget {
  bufferedAmount = 0;
  readyState = "open";
  output: {challenge: number}[] = [];
  send(value: string) { this.output.push(JSON.parse(value)); }
  close() { this.readyState = "closed"; this.dispatchEvent(new Event("close")); }
  deliver(sample: unknown) {
    this.dispatchEvent(new MessageEvent("message",{data:JSON.stringify(sample)}));
  }
}

describe("direct booth PTZ",()=>{
  beforeEach(()=>vi.useFakeTimers());
  afterEach(()=>vi.useRealTimers());
  const setup = () => {
    const c=new Channel(), issue=vi.fn();
    const state={approved:true};
    const close=bindDirectRoomPtz(c,{issue,authorized:()=>state.approved,now:()=>Date.now()});
    const move=(sequence:number, challenge=c.output.at(-1)?.challenge, kind="ptz_move", direction="right") =>
      c.deliver({kind,direction,speed:8,sequence,challenge});
    return {c,issue,state,close,move};
  };
  it("handles a fresh movement immediately and rejects reordered movement after stop",()=>{
    const {c,issue,move,close}=setup();
    move(1);
    c.deliver({kind:"ptz_stop",sequence:3});
    move(2);
    expect(issue.mock.calls).toEqual([[{kind:"ptz_move",payload:{direction:"right",speed:8}}],[{kind:"ptz_stop"}]]);
    close();
  });
  it("drops expired, invalid and held samples after local switch or lease is lost",()=>{
    const {c,issue,move,state,close}=setup();
    const earliest=c.output[0].challenge;
    vi.advanceTimersByTime(360);
    move(1,earliest);
    move(2,undefined,"ptz_zoom","bad");
    move(3,undefined,"ptz_preset_recall","right");
    expect(issue).not.toHaveBeenCalled();
    move(4,undefined,"ptz_zoom","out");
    expect(issue).toHaveBeenCalledWith({kind:"ptz_zoom",payload:{direction:"out",speed:8}});
    state.approved=false;
    move(5);
    expect(issue).toHaveBeenLastCalledWith({kind:"ptz_stop"});
    expect(issue).toHaveBeenCalledTimes(2);
    close();
  });
  it("stops when a release message is dropped or the channel closes",()=>{
    const {c,issue,move,close}=setup();
    move(1);
    vi.advanceTimersByTime(300);
    expect(issue).toHaveBeenLastCalledWith({kind:"ptz_stop"});
    move(2);
    c.close();
    expect(issue.mock.calls.map(([cmd])=>cmd.kind)).toEqual(["ptz_move","ptz_stop","ptz_move","ptz_stop"]);
    move(3);
    expect(issue).toHaveBeenCalledTimes(4);
    close();
  });
});
