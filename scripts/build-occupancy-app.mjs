import { cp, mkdir, chmod, rm, readFile, writeFile, mkdtemp } from "node:fs/promises";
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
const staging=await mkdtemp(path.join(tmpdir(),"flobama-desktop-"));
try{
  const contents=path.join(staging,"FloBama OS.app","Contents");
  const resources=path.join(contents,"Resources","client");
  const cli=path.join(staging,"FloBama-OS-Mac");
  const runnerBundle=path.join(staging,"runner-bundle");
  await mkdir(runnerBundle,{recursive:true});
  // Build-time install from the existing Runner lockfile; no npm on the venue Mac.
  for(const name of ["index.mjs","package.json","package-lock.json","lib","wall-player"])
    await cp(path.join(runnerSource,name),path.join(runnerBundle,name),{recursive:true});
  const npm=spawnSync("npm",["ci","--omit=dev","--ignore-scripts","--no-bin-links","--no-audit","--no-fund"],{cwd:runnerBundle,stdio:"inherit"});
  if(npm.status!==0)throw Error("Could not package the pinned Local Runner dependencies");
  // Explicit allowlist: no config, secrets, captured images, SDK, caches or build products.
  const files=["VERSION","README.md","package.json","config.example.json","index.mjs","desktop-session.mjs","runner-setup.mjs","managed-runner.mjs","direct-wall.mjs","wall-queue.mjs","venue-desktop.mjs","stage-preview.mjs","stage-director.mjs","stage-ecamm.mjs","stage-ui.js","updater.mjs","local-ui.mjs","local-ui.html","venue-ui.js",
    "macos/install.sh","macos/launcher.sh","macos/uninstall.sh","macos/ui.swift","macos/DirectWallPlayer.swift","macos/build-ui.sh","macos/build-syphon-framework.sh","macos/SyphonPreview.h","macos/SyphonPreview.m","macos/WindowInfo.plist","macos/AppIcon.icns","native/build.sh","native/stage.mm"];
  for(const target of [resources,cli]){
    for(const name of files){
      const dest=path.join(target,name);await mkdir(path.dirname(dest),{recursive:true});await cp(path.join(source,name),dest);
      if(name.endsWith(".sh"))await chmod(dest,0o755);
    }
    if(target===resources)await cp(runnerBundle,path.join(target,"runner-bundle"),{recursive:true});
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
  await mkdir(path.dirname(output),{recursive:true});
  await rm(output,{force:true});
  const result=spawnSync("zip",["-qr",output,"FloBama OS.app","FloBama-OS-Mac","Read Me.md","Open FloBama OS.command"],{cwd:staging,stdio:"inherit"});
  if(result.status!==0)throw Error("zip failed");
  console.log(output);
}finally{await rm(staging,{recursive:true,force:true});}
