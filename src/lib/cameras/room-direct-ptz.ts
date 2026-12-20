export type DirectPtzSend = (kind: "ptz_move" | "ptz_zoom" | "ptz_stop", payload?: unknown) => boolean;

export function openDirectPtz(channel: RTCDataChannel, onReady: (ready: boolean) => void) {
  let challenge = 0, sequence = 0, lastAt = -Infinity;
  let closed = false, ready = false, timer: ReturnType<typeof setTimeout> | undefined;
  const setReady = (next: boolean) => {
    if (ready !== next) { ready = next; onReady(next); }
  };
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    setReady(false);
  };
  channel.addEventListener("message", ({data}) => {
    if (closed || typeof data !== "string" || data.length > 80) return;
    let sample;
    try { sample = JSON.parse(data); } catch { return; }
    if (!sample || !Number.isSafeInteger(sample.challenge) || sample.challenge <= challenge) return;
    challenge = sample.challenge;
    lastAt = performance.now();
    clearTimeout(timer);
    timer = setTimeout(() => setReady(false), 300);
    setReady(true);
  });
  channel.addEventListener("close",close);
  channel.addEventListener("error",close);
  const send: DirectPtzSend = (kind,payload) => {
    if (closed || channel.readyState !== "open" || channel.bufferedAmount > 512) return false;
    if (kind !== "ptz_stop" && (!ready || performance.now()-lastAt >= 300 || document.hidden)) return false;
    const {direction,speed} = (payload ?? {}) as {direction?: unknown;speed?:unknown};
    try {
      channel.send(JSON.stringify({kind,direction,speed,challenge,sequence:++sequence}));
      return true;
    } catch { return false; }
  };
  return {send,close};
}
