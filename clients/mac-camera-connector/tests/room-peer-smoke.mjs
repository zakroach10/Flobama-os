import assert from "node:assert/strict";
import rtc from "@roamhq/wrtc";
import { DIRECT_PTZ_LABEL, bindDirectRoomPtz } from "../lib/room-direct-ptz.mjs";
import { createRoomVideoPeer } from "../lib/room-video.mjs";

// Optional secondary smoke test: use scoped, short-lived credentials only
// and force the receiver to use relay candidates so direct LAN cannot mask failure.
const relay = Boolean(process.env.ROOM_TEST_VIEWER_ICE || process.env.ROOM_TEST_BOOTH_ICE);
const viewerIce = JSON.parse(process.env.ROOM_TEST_VIEWER_ICE ?? "[]");
const boothIce = JSON.parse(process.env.ROOM_TEST_BOOTH_ICE ?? "[]");
if (relay && (!viewerIce.length || !boothIce.length)) throw Error("Provide both synthetic test peers with temporary ICE credentials.");
const rx = new rtc.RTCPeerConnection({ iceServers: viewerIce, iceTransportPolicy: relay ? "relay" : "all" });
const wantsAudio = process.argv.includes("--audio");
const wantsPtz = process.argv.includes("--ptz");
const commands=[];
let granted=true, requested=false;
let sink, audioSink, tx, goodFrames = 0, goodAudio = 0, testTimer;
const groups = new Map();
function waitIce(peer) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { cleanup(); reject(Error("Receiver ICE gathering timed out")); }, 9000);
    const cleanup = () => { clearTimeout(timeout); peer.removeEventListener("icegatheringstatechange", check); };
    const check = () => { if (peer.iceGatheringState === "complete") { cleanup(); resolve(); } };
    peer.addEventListener("icegatheringstatechange", check); check();
  });
}
try {
  rx.ontrack = ({track,streams}) => {
    groups.set(track.kind, streams[0]?.id);
    if (track.kind === "audio") {
      assert.equal(wantsAudio,true);
      audioSink = new rtc.nonstandard.RTCAudioSink(track);
      audioSink.ondata = data => { if (data.samples.some(s => Math.abs(s) > 500)) goodAudio++; };
      return;
    }
    assert.equal(track.kind, "video");
    sink = new rtc.nonstandard.RTCVideoSink(track);
    sink.onframe = ({frame}) => { if (frame.width === 1280 && frame.height === 720) goodFrames++; };
  };
  rx.addTransceiver("video", { direction:"recvonly" });
  if (wantsAudio) rx.addTransceiver("audio", { direction:"recvonly" });
  if (wantsPtz) {
    const ctrl=rx.createDataChannel(DIRECT_PTZ_LABEL,{ordered:false,maxRetransmits:0});
    ctrl.addEventListener("message",({data})=>{
      if (requested) return;
      requested=true;
      const {challenge}=JSON.parse(data);
      ctrl.send(JSON.stringify({kind:"ptz_zoom",direction:"in",speed:8,sequence:1,challenge}));
    });
  }
  await rx.setLocalDescription(await rx.createOffer());
  await waitIce(rx);
  assert.match(rx.localDescription.sdp, /^a=candidate:/m);
  if (relay) assert.ok(/^a=candidate:[^\r\n]* typ relay(?:\s|$)/m.test(rx.localDescription.sdp), "No viewer relay candidate");
  let nativeFeedStopped = false, audioStopped = false;
  tx = await createRoomVideoPeer({
    rtc, iceServers: boothIce, offerSdp: rx.localDescription.sdp, leaseMs:15000, iceTimeoutMs:9000,
    openPtz: wantsPtz ? channel=>bindDirectRoomPtz(channel,{
      authorized:()=>granted,
      issue(command) { commands.push(command); granted=false; },
    }) : undefined,
    openAudio: wantsAudio ? ({onData}) => {
      let frame=0;
      const ticker=setInterval(()=>{
        const samples=new Int16Array(480);
        for(let n=0;n<480;n++)samples[n]=Math.round(Math.sin(2*Math.PI*440*(frame++)/48000)*4700);
        onData({samples,sampleRate:48000,bitsPerSample:16,channelCount:1,numberOfFrames:480});
      },10);
      return ()=>{clearInterval(ticker);audioStopped=true;};
    } : undefined,
    openFrames({onFrame}) {
      const width=1280, height=720, data=Buffer.alloc(width*height*3/2,128);
      let next=32;
      const ticker=setInterval(() => {
        data.fill(next++,0,width*height);
        onFrame({width,height,data});
      }, 34);
      return () => { clearInterval(ticker); nativeFeedStopped=true; };
    },
  });
  if (relay) assert.ok(/^a=candidate:[^\r\n]* typ relay(?:\s|$)/m.test(tx.answerSdp), "No booth relay candidate");
  await rx.setRemoteDescription({type:"answer",sdp:tx.answerSdp});
  await new Promise((resolve,reject) => {
    const start=Date.now();
    testTimer=setInterval(() => {
      if (goodFrames>=50 && (!wantsAudio || goodAudio>=40)) resolve();
      else if (Date.now()-start>6000) reject(Error("Did not receive the synthetic 720p stream"));
    }, 50);
  });
  if (wantsPtz) assert.deepEqual(commands,[
    {kind:"ptz_zoom",payload:{direction:"in",speed:8}},
    {kind:"ptz_stop"},
  ]);
  tx.close();
  assert.equal(nativeFeedStopped,true);
  if(wantsAudio) {
    assert.ok(groups.get("audio"));
    assert.equal(groups.get("audio"),groups.get("video"));
    assert.equal(audioStopped,true);
  }
  console.log(`PASS: synthetic ${relay ? "relay-only receiver" : "direct"} WebRTC video${wantsAudio?" + audio in one stream":""}${wantsPtz?" + direct PTZ and fail-safe stop":""} and producer cleanup; no camera`);
} finally {
  clearInterval(testTimer);tx?.close();sink?.stop();audioSink?.stop();rx.close();
}
setTimeout(() => process.exit(0), 100);
