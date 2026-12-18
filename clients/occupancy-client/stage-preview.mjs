import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
const run=promisify(execFile);
export async function discoverStageSources(path,signal){
  const {stdout}=await run(path,["stage-sources"],{signal,timeout:6000,maxBuffer:65536});
  return JSON.parse(stdout);
}
export function startStagePreview({nativePath,source,onFrame,onExit}) {
  const child=spawn(nativePath,["stage-preview",source],{stdio:["ignore","pipe","ignore"]});
  let buffer="",closed=false;
  const end=()=>{if(!closed){closed=true;onExit();}};
  child.stdout.setEncoding("utf8");
  child.stdout.on("data",chunk=>{
    buffer+=chunk;
    if(buffer.length>2400000){child.kill("SIGKILL");return;}
    let newline;
    while((newline=buffer.indexOf("\n"))!==-1){
      const raw=buffer.slice(0,newline);buffer=buffer.slice(newline+1);
      try{
        const {capturedAtMs,preview}=JSON.parse(raw);
        if(!preview||!Number.isSafeInteger(capturedAtMs)||!Number.isInteger(preview.width)||!Number.isInteger(preview.height)
          ||preview.width<1||preview.width>1000||preview.height<1||preview.height>1000||typeof preview.jpeg!=="string"
          ||preview.jpeg.length>1100000||!/^\/9j\/[A-Za-z0-9+/=]+$/.test(preview.jpeg)||!Array.isArray(preview.detections)||preview.detections.length>500)continue;
        onFrame({capturedAtMs,preview});
      }catch{/* Invalid or incomplete helper frame. */}
    }
  });
  child.on("error",end);child.on("close",end);
  return {stop(){child.kill("SIGKILL")}};
}
