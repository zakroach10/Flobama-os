import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync,writeFileSync,chmodSync,rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openRoomAudio, readRoomAudioEndpoint } from "../lib/room-audio.mjs";
import { isRoomVideoOffer, roomOfferIncludesAudio } from "../lib/room-video.mjs";

const video="v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=recvonly\r\n";
const audio="m=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=recvonly\r\n";
test("Room View only negotiates receive-only video and optional receive-only audio",()=>{
  assert.equal(isRoomVideoOffer(video),true);
  assert.equal(roomOfferIncludesAudio(video),false);
  assert.equal(isRoomVideoOffer(video+audio),true);
  assert.equal(roomOfferIncludesAudio(video+audio),true);
  assert.equal(isRoomVideoOffer(video+audio.replace("recvonly","sendrecv")),false);
  assert.equal(isRoomVideoOffer(video+audio+audio),false);
  assert.equal(isRoomVideoOffer(video+audio.replace("audio","application")),false);
});
test("Off, missing, unsafe mode, or invalid endpoint is silent",()=>{
  const folder=mkdtempSync(join(tmpdir(),"flo-room-audio-test-"));
  const path=join(folder,"endpoint.json");
  try {
    assert.equal(readRoomAudioEndpoint(path),null);
    const token="a".repeat(72);
    writeFileSync(path,JSON.stringify({port:34567,token,pid:process.pid}),{mode:0o600});
    assert.deepEqual(readRoomAudioEndpoint(path),{port:34567,token});
    chmodSync(path,0o644);
    assert.equal(readRoomAudioEndpoint(path),null);
  } finally {rmSync(folder,{recursive:true,force:true});}
});
test("Booth audio PCM stays on loopback, reassembles split chunks and stops at lease close",async()=>{
  const token="b".repeat(72), abort=new AbortController();
  const sample=Buffer.alloc(960);sample.writeInt16LE(-1234);
  const server=createServer(socket=>{
    socket.once("data", auth=>{
      assert.equal(auth.toString(),token+"\n");
      socket.write(sample.subarray(0, 181));socket.write(sample.subarray(181));
    });
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  try {
    const frame=await new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>{abort.abort();reject(Error("no samples"));},1000);
      openRoomAudio({endpoint:{port:server.address().port,token},signal:abort.signal,onData(data){clearTimeout(timeout);resolve(data);}});
    });
    assert.equal(frame.samples.length,480);
    assert.equal(frame.samples[0],-1234);
    assert.equal(frame.sampleRate,48000);
  } finally {
    abort.abort();
    await new Promise(resolve=>server.close(resolve));
  }
});
