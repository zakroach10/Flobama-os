export const DIRECT_PTZ_LABEL = "flobama-room-ptz-v1";
const MAX_CHALLENGE_AGE = 250;
const CHALLENGE_INTERVAL = 100;
const MIN_MOVE_INTERVAL = 25;
const moveDirections = new Set(["left","right","up","down","up_left","up_right","down_left","down_right"]);

export function bindDirectRoomPtz(channel, { authorized, issue, now = () => performance.now() }) {
  let expiry;
  let closed = false, serial = 0, lastSequence = 0, lastMove = -Infinity, moving = false;
  const challenges = new Map();
  const stop = () => {
    clearTimeout(expiry);
    if (moving) {
      moving = false;
      issue({kind:"ptz_stop"});
    }
  };
  const pulse = () => {
    if (closed || channel.readyState !== "open") return;
    const current = now();
    for (const [id, at] of challenges) if (current-at >= MAX_CHALLENGE_AGE) challenges.delete(id);
    if (!authorized()) {
      challenges.clear();
      stop();
      return;
    }
    if (channel.bufferedAmount > 256) return;
    const id = ++serial;
    try {
      channel.send(JSON.stringify({challenge:id}));
      challenges.set(id,current);
    } catch { close(); }
  };
  const message = ({data}) => {
    if (closed || typeof data !== "string" || data.length > 256) return;
    let sample;
    try { sample = JSON.parse(data); } catch { return; }
    if (!sample || !Number.isSafeInteger(sample.sequence) || sample.sequence <= lastSequence) return;
    if (sample.kind === "ptz_stop") {
      lastSequence = sample.sequence;
      stop();
      return;
    }
    if (!authorized()) { challenges.clear(); stop(); return; }
    const at = now(), challengeAt = challenges.get(sample.challenge);
    if (challengeAt === undefined || at-challengeAt >= MAX_CHALLENGE_AGE) return;
    const kind = sample.kind, direction = sample.direction, speed = sample.speed;
    if (!Number.isInteger(speed) || speed < 1 || speed > 24 ||
        !(kind === "ptz_move" && moveDirections.has(direction) || kind === "ptz_zoom" && (direction === "in" || direction === "out"))) return;
    lastSequence = sample.sequence;
    if (at-lastMove < MIN_MOVE_INTERVAL) return;
    lastMove = at;
    moving = true;
    clearTimeout(expiry);
    expiry = setTimeout(stop,300);
    expiry.unref?.();
    issue({kind,payload:{direction,speed}});
  };
  function close() {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    challenges.clear();
    stop();
    for (const [type,handler] of [["open",pulse],["message",message],["close",close],["error",close]])
      channel.removeEventListener(type,handler);
    if (channel.readyState === "open" || channel.readyState === "connecting") channel.close();
  }
  const timer = setInterval(pulse,CHALLENGE_INTERVAL);
  timer.unref?.();
  for (const [type,handler] of [["open",pulse],["message",message],["close",close],["error",close]])
    channel.addEventListener(type,handler);
  pulse();
  return close;
}
