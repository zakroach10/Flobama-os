import assert from "node:assert/strict";
import rtc from "@roamhq/wrtc";
import { createRoomVideoPeer } from "../lib/room-video.mjs";

const rx = new rtc.RTCPeerConnection({ iceServers: [] });
let sink, tx, goodFrames = 0, testTimer;
function waitIce(peer) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { cleanup(); reject(Error("Receiver ICE gathering timed out")); }, 9000);
    const cleanup = () => { clearTimeout(timeout); peer.removeEventListener("icegatheringstatechange", check); };
    const check = () => { if (peer.iceGatheringState === "complete") { cleanup(); resolve(); } };
    peer.addEventListener("icegatheringstatechange", check); check();
  });
}
try {
  rx.ontrack = ({track}) => {
    assert.equal(track.kind, "video");
    sink = new rtc.nonstandard.RTCVideoSink(track);
    sink.onframe = ({frame}) => { if (frame.width === 1280 && frame.height === 720) goodFrames++; };
  };
  rx.addTransceiver("video", { direction:"recvonly" });
  await rx.setLocalDescription(await rx.createOffer());
  await waitIce(rx);
  assert.match(rx.localDescription.sdp, /^a=candidate:/m);
  let nativeFeedStopped = false;
  tx = await createRoomVideoPeer({
    rtc, offerSdp: rx.localDescription.sdp, leaseMs:15000, iceTimeoutMs:9000,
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
  await rx.setRemoteDescription({type:"answer",sdp:tx.answerSdp});
  await new Promise((resolve,reject) => {
    const start=Date.now();
    testTimer=setInterval(() => {
      if (goodFrames>=50) resolve();
      else if (Date.now()-start>6000) reject(Error("Did not receive the synthetic 720p stream"));
    }, 50);
  });
  tx.close();
  assert.equal(nativeFeedStopped,true);
  console.log("PASS: synthetic direct WebRTC video and producer cleanup; no camera or relay");
} finally {
  clearInterval(testTimer);tx?.close();sink?.stop();rx.close();
}
setTimeout(() => process.exit(0), 100);
