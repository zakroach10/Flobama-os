import { spawn } from "node:child_process";

export const ROOM_FRAME_WIDTH = 1280;
export const ROOM_FRAME_HEIGHT = 720;
export const ROOM_FRAME_BYTES = ROOM_FRAME_WIDTH * ROOM_FRAME_HEIGHT * 3 / 2;

export function createRoomFrameReader(onFrame) {
  let frame = Buffer.allocUnsafe(ROOM_FRAME_BYTES), used = 0;
  return (chunk) => {
    let offset = 0;
    while (offset < chunk.length) {
      const n = Math.min(ROOM_FRAME_BYTES - used, chunk.length - offset);
      chunk.copy(frame, used, offset, offset + n);
      used += n;
      offset += n;
      if (used === ROOM_FRAME_BYTES) {
        // onFrame consumes the current buffer synchronously via RTCVideoSource.
        onFrame({ width: ROOM_FRAME_WIDTH, height: ROOM_FRAME_HEIGHT, data: frame });
        frame = Buffer.allocUnsafe(ROOM_FRAME_BYTES);
        used = 0;
      }
    }
  };
}

// nativePath and exactSource are from trusted local setup, not browser input.
export function roomNdiVideoArgs(exactSource, cachedAddress) {
  // Only the booth's own NDI finder can supply this hint; no browser/session URL
  // is accepted by the caller. Native falls back to exact-name discovery.
  const trustedHint = typeof cachedAddress === "string" && cachedAddress.length <= 256 &&
    /^[!-~]+$/.test(cachedAddress) ? cachedAddress : null;
  return ["room-video", exactSource, ...(trustedHint ? [trustedHint] : [])];
}

export function openRoomNdiFrames({ nativePath, exactSource, cachedAddress, signal, onFrame, onExit, spawnChild = spawn }) {
  if (!nativePath || typeof exactSource !== "string" || !exactSource.trim() ||
      exactSource.length > 200 || /[\x00-\x1f]/.test(exactSource) || signal.aborted) {
    throw new Error("No eligible Room View NDI source.");
  }
  const args = roomNdiVideoArgs(exactSource, cachedAddress);
  const child = spawnChild(nativePath, args, { stdio: ["ignore", "pipe", "ignore"] });
  let closed = false;
  let timer;
  const close = (notice = null) => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    signal.removeEventListener("abort", closeOnAbort);
    child.stdout.destroy();
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    if (notice) onExit(notice);
  };
  const closeOnAbort = () => close();
  const arm = (ms) => {
    clearTimeout(timer);
    timer = setTimeout(() => close("No fresh NDI video frames."), ms);
  };
  const consume = createRoomFrameReader((frame) => {
    if (closed) return;
    arm(4500);
    onFrame(frame);
  });
  child.once("error", () => close("The NDI video helper could not start."));
  child.once("exit", () => close("The NDI video helper exited."));
  child.stdout.on("data", consume);
  signal.addEventListener("abort", closeOnAbort, { once: true });
  arm(args.length === 3 ? 14000 : 12000);
  if (signal.aborted) closeOnAbort();
  return closeOnAbort;
}
