// Run on the venue Mac, only after isolating physical/third-party PTZ controllers.
import { OPERATOR_SCAN_MODE } from "../lib.mjs";
import { mkdir,writeFile,rm,chmod } from "node:fs/promises";
import { homedir } from "node:os";
import { join,dirname } from "node:path";
import { createInterface } from "node:readline/promises";
const file=join(homedir(),"Library/Application Support/FloBamaOccupancy/armed.json");
if(process.argv.includes("--disarm")) {
  await rm(file,{force:true});
  console.log("Disarmed. Wait for the client status to confirm scanning is paused before using external PTZ control.");
} else {
  if(process.platform!=="darwin"||!process.stdin.isTTY) throw new Error("Arm interactively on the venue Mac.");
  const rl=createInterface({input:process.stdin,output:process.stdout});
  try {
    console.log("Confirm all external PTZ controllers are disconnected/isolated. Disarm BEFORE recording, going live, or restoring those controls. Ecamm will not pause scans. FloBama OS camera conflict checks remain in place.");
    if(await rl.question('Type OPERATOR_PAUSE to confirm: ')!==OPERATOR_SCAN_MODE.toUpperCase().replace("-","_")) throw new Error("Not armed");
    const hours=Number(await rl.question("Arm for how many hours (1–8)? "));
    if(!Number.isInteger(hours)||hours<1||hours>8) throw new Error("Invalid duration");
    await mkdir(dirname(file),{recursive:true,mode:0o700});
    await writeFile(file,JSON.stringify({scanMode:OPERATOR_SCAN_MODE,externalControllersIsolated:true,armedUntil:new Date(Date.now()+hours*3600000).toISOString()}),{mode:0o600});
    await chmod(file,0o600);
    console.log("Armed locally. Disable Scans before recording or streaming.");
  } finally {rl.close();}
}
