import { readFileSync, lstatSync } from "node:fs";
import { createConnection } from "node:net";

const PACKET_BYTES = 960; // 10 ms at 48 kHz signed PCM, mono.
export function readRoomAudioEndpoint(path) {
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0 || stat.size > 256) return null;
    const value = JSON.parse(readFileSync(path, "utf8"));
    if (!Number.isInteger(value.port) || value.port <= 1023 || value.port > 65535 ||
        typeof value.token !== "string" || !/^[0-9a-f-]{72}$/i.test(value.token)) return null;
    if (!Number.isInteger(value.pid) || value.pid < 2) return null;
    process.kill(value.pid, 0);
    return { port: value.port, token: value.token };
  } catch { return null; }
}

export function openRoomAudio({ endpoint, signal, onData, onExit = () => {}, connect = createConnection }) {
  if (signal.aborted || !endpoint) return () => {};
  const socket = connect({ host: "127.0.0.1", port: endpoint.port });
  let closed = false, pending = Buffer.alloc(0);
  const close = () => {
    if (closed) return;
    closed = true;
    signal.removeEventListener("abort", close);
    socket.destroy();
    pending = Buffer.alloc(0);
    onExit();
  };
  signal.addEventListener("abort", close, { once: true });
  socket.setTimeout(2_000, close);
  socket.setNoDelay(true);
  socket.on("error", close);
  socket.on("close", close);
  socket.on("end", close);
  socket.on("connect", () => { if (!closed) socket.write(endpoint.token + "\n"); });
  socket.on("data", chunk => {
    if (closed || signal.aborted) return;
    const bytes = Buffer.concat([pending, chunk]);
    const complete = bytes.length - bytes.length % PACKET_BYTES;
    // Discard stale backlog rather than delaying the audio behind the picture.
    for (let i = Math.max(0, complete - 6 * PACKET_BYTES); i < complete; i += PACKET_BYTES) {
      const samples = new Int16Array(480);
      for (let j = 0; j < samples.length; j++) samples[j] = bytes.readInt16LE(i + 2 * j);
      onData({ samples, sampleRate: 48000, bitsPerSample: 16, channelCount: 1, numberOfFrames: 480 });
    }
    pending = Buffer.from(bytes.subarray(complete));
  });
  return close;
}
