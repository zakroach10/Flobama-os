import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const axes = new Map([
  ["left",[-1,0]],["right",[1,0]],["up",[0,1]],["down",[0,-1]],
  ["up_left",[-1,1]],["up_right",[1,1]],["down_left",[-1,-1]],["down_right",[1,-1]],
]);

export function nativeVelocity(command) {
  if (command.kind === "ptz_stop") return "stop";
  const speed = command.payload?.speed;
  if (!Number.isInteger(speed) || speed < 1 || speed > 24) return null;
  const v = Number((speed / 24).toFixed(4));
  const d = command.payload?.direction;
  if (command.kind === "ptz_move" && axes.has(d)) {
    const [pan,tilt]=axes.get(d);
    return `move ${pan*v} ${tilt*v} 0`;
  }
  if (command.kind === "ptz_zoom" && ["in","out"].includes(d)) return `move 0 0 ${d==="in"?v:-v}`;
  return null;
}

// One exact physical source per short-lived viewer. The native helper has its
// own 450ms watchdog and zeroes motion when its stdin closes.
export function createRoomPtzWorker({ nativePath, exactSource, canMove, spawnChild = spawn }) {
  const child = spawnChild(nativePath, ["room-ptz", exactSource], { stdio: ["pipe", "pipe", "ignore"] });
  let ready = false, closed = false, request = null;
  const lines = createInterface({input:child.stdout, crlfDelay:Infinity});
  const setupTimer = setTimeout(() => close(), 11000);
  function finish(ok, reason) {
    const item = request;
    request = null;
    if (item) {
      clearTimeout(item.timer);
      item.resolve(ok ? {ok:true} : {ok:false,reason});
    }
  }
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(setupTimer);
    finish(false,"Room View PTZ worker closed.");
    child.stdin.end();
    // Signal is handled by the native worker, which always attempts zero velocity.
    const grace = setTimeout(() => { if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM"); },600);
    grace.unref();
    lines.close();
    child.stdout.destroy();
  }
  lines.on("line",(line) => {
    if (line === "ready" && !ready) { ready = true; clearTimeout(setupTimer); return; }
    if (request) finish(line===request.ack,"The camera rejected the PTZ command.");
  });
  child.stdin.on("error",close);
  child.on("error",close);
  child.on("exit",close);

  async function issue(command) {
    const sample = nativeVelocity(command);
    if (!sample || closed || !ready) return {ok:false,reason:"Room View PTZ isn’t ready or does not support that command."};
    if (sample === "stop") {
      // Send stop even while waiting for a movement acknowledgement. Do not
      // queue or mistake its acknowledgement for a new movement request.
      finish(false,"Movement canceled.");
      child.stdin.write("stop\n");
      return {ok:true};
    }
    if (!canMove()) return {ok:false,reason:"External control is disabled on the Mac."};
    if (request) return {ok:false,reason:"Waiting for the camera’s last sample."};
    return new Promise((resolve) => {
      request = {resolve,ack:"moving",timer:setTimeout(close,650)};
      child.stdin.write(sample+"\n");
    });
  }
  return { issue, close };
}
