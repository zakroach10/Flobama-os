import { cp, mkdir, chmod, rm, readFile, writeFile, mkdtemp, rename, readdir, utimes } from "node:fs/promises";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const source=path.join(root,"clients","occupancy-client");
const runnerSource=path.join(root,"clients","local-runner");
const version=(await readFile(path.join(source,"VERSION"),"utf8")).trim();
const pkg=JSON.parse(await readFile(path.join(source,"package.json"),"utf8"));
if(pkg.version!==version)throw Error("FloBama OS version mismatch");
const output=path.join(root,"public","downloads","FloBama-OS-Mac.zip");
const update=path.join(path.dirname(output),"FloBama-Occupancy-Client.zip");
const fixedTime = new Date("2000-01-01T00:00:00Z");
async function normalizeTimes(p) {
  for (const entry of await readdir(p,{withFileTypes:true})) {
    if(entry.isSymbolicLink())throw Error("Unexpected symlink in desktop package");
    const file=path.join(p,entry.name);
    if(entry.isDirectory())await normalizeTimes(file);
    else await utimes(file,fixedTime,fixedTime);
  }
  await utimes(p,fixedTime,fixedTime);
}
async function archive(dest,names) {
  await rm(dest,{force:true});
  if(spawnSync("zip",["-Xqr",dest,...names],{cwd:staging,stdio:"inherit",env:{...process.env,TZ:"UTC"}}).status!==0)
    throw Error("FloBama desktop archive failed");
}
const staging=await mkdtemp(path.join(tmpdir(),"flobama-desktop-"));
try{
  const contents=path.join(staging,"FloBama OS.app","Contents");
  const resources=path.join(contents,"Resources","client");
  const runnerBundle=path.join(staging,"runner-bundle");
  await mkdir(runnerBundle,{recursive:true});
  // Build-time install from the existing Runner lockfile; no npm on the venue Mac.
  for(const name of ["index.mjs","package.json","package-lock.json","lib","wall-player"])
    await cp(path.join(runnerSource,name),path.join(runnerBundle,name),{recursive:true});
  const npm=spawnSync("npm",["ci","--omit=dev","--ignore-scripts","--no-bin-links","--no-audit","--no-fund"],{cwd:runnerBundle,stdio:"inherit"});
  if(npm.status!==0)throw Error("Could not package the pinned Local Runner dependencies");
  // Explicit allowlist: no config, secrets, captured images, SDK, caches or build products.
  const files=["VERSION","README.md","package.json","config.example.json","index.mjs","desktop-session.mjs","runner-setup.mjs","managed-runner.mjs","room-worker-settings.mjs","direct-wall.mjs","wall-queue.mjs","venue-desktop.mjs","stage-preview.mjs","stage-director.mjs","stage-ecamm.mjs","stage-ui.js","updater.mjs","local-ui.mjs","local-ui.html","venue-ui.js",
    "macos/install.sh","macos/launcher.sh","macos/uninstall.sh","macos/ui.swift","macos/RoomAudio.swift","macos/DirectWallPlayer.swift","macos/build-ui.sh","macos/build-syphon-framework.sh","macos/SyphonPreview.h","macos/SyphonPreview.m","macos/WindowInfo.plist","macos/AppIcon.icns","native/build.sh","native/stage.mm"];
  for(const target of [resources]){
    for(const name of files){
      const dest=path.join(target,name);await mkdir(path.dirname(dest),{recursive:true});await cp(path.join(source,name),dest);
      if(name.endsWith(".sh"))await chmod(dest,0o755);
    }
    if(target===resources) {
      await cp(runnerBundle,path.join(target,"runner-bundle"),{recursive:true});
      const room = path.join(target,"room-worker-bundle");
      const connector = path.join(root,"clients","mac-camera-connector");
      await mkdir(room,{recursive:true});
      for(const name of ["index.mjs","package.json","package-lock.json","lib","native","room-setup","config.example.json"])
        await cp(path.join(connector,name),path.join(room,name),{recursive:true});
      // Source and lockfile only. No install/start during the wall upgrade.
    }
  }
  await rm(runnerBundle,{recursive:true,force:true});
  await mkdir(path.join(contents,"MacOS"),{recursive:true});
  await cp(path.join(source,"macos","Info.plist"),path.join(contents,"Info.plist"));
  await cp(path.join(source,"macos","AppIcon.icns"),path.join(contents,"Resources","AppIcon.icns"));
  await cp(path.join(source,"macos","launcher.sh"),path.join(contents,"MacOS","occupancy-launcher"));
  await chmod(path.join(contents,"MacOS","occupancy-launcher"),0o755);
  await cp(path.join(source,"README.md"),path.join(staging,"Read Me.md"));
  const fallback=path.join(staging,"Open FloBama OS.command");
  await writeFile(fallback,'#!/bin/bash\nset -e\ncd "$(dirname "$0")"\nexec "FloBama OS.app/Contents/MacOS/occupancy-launcher"\n');
  await chmod(fallback,0o755);
  const roomSetup=path.join(staging,"Start Room View.command");
  await cp(path.join(root,"clients","mac-camera-connector","room-setup","Start-Room-View.command"),roomSetup);
  await chmod(roomSetup,0o755);
  // The root setup shortcut is only in the manual archive; in-app updates
  // retain the same archive allowlist and carry it inside Resources.
  await mkdir(path.dirname(output),{recursive:true});
  await normalizeTimes(staging);
  await archive(output,["FloBama OS.app","Read Me.md","Open FloBama OS.command","Start Room View.command"]);
  // Existing Mac installs expect this bundle name and endpoint. It contains
  // the identical new app, not the retired scan engine or standalone CLI.
  await rename(path.join(staging,"FloBama OS.app"),path.join(staging,"FloBama Occupancy.app"));
  await archive(update,["FloBama Occupancy.app","Read Me.md"]);
  const bytes=await readFile(update);
  await writeFile(path.join(path.dirname(output),"occupancy-release.json"),
    JSON.stringify({version,bytes:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex")},null,2)+"\n");
  console.log(output,update);
}finally{await rm(staging,{recursive:true,force:true});}
