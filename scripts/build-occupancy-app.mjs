import { cp, mkdir, chmod, rm, readFile, writeFile, mkdtemp, rename } from "node:fs/promises";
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
if(pkg.version!==version)throw Error("Occupancy version mismatch");
const output=path.join(root,"public","downloads","FloBama-Occupancy-Client.zip");
const staging=await mkdtemp(path.join(tmpdir(),"flobama-occupancy-"));
try{
  const contents=path.join(staging,"FloBama Occupancy.app","Contents");
  const resources=path.join(contents,"Resources","client");
  const cli=path.join(staging,"FloBama-Occupancy-Client");
  const runnerBundle=path.join(staging,"runner-bundle");
  await mkdir(runnerBundle,{recursive:true});
  // Build-time install from the existing Runner lockfile; no npm on the venue Mac.
  for(const name of ["index.mjs","package.json","package-lock.json","lib","wall-player"])
    await cp(path.join(runnerSource,name),path.join(runnerBundle,name),{recursive:true});
  const npm=spawnSync("npm",["ci","--omit=dev","--ignore-scripts","--no-bin-links","--no-audit","--no-fund"],{cwd:runnerBundle,stdio:"inherit"});
  if(npm.status!==0)throw Error("Could not package the pinned Local Runner dependencies");
  // Explicit allowlist: no config, secrets, captured images, SDK, caches or build products.
  const files=["VERSION","README.md","package.json","config.example.json","index.mjs","desktop-session.mjs","runner-setup.mjs","managed-runner.mjs","direct-wall.mjs","wall-queue.mjs","venue-desktop.mjs","lib.mjs","live-monitor.mjs","updater.mjs","local-ui.mjs","local-ui.html","venue-ui.js",
    "macos/install.sh","macos/launcher.sh","macos/uninstall.sh","macos/arm.mjs","macos/ui.swift","macos/DirectWallPlayer.swift","macos/build-ui.sh","macos/build-syphon-framework.sh","macos/SyphonPreview.h","macos/SyphonPreview.m","macos/WindowInfo.plist","macos/AppIcon.icns","native/build.sh","native/occupancy.mm"];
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
  const fallback=path.join(staging,"Open FloBama Occupancy.command");
  await writeFile(fallback,'#!/bin/bash\nset -e\ncd "$(dirname "$0")"\nexec "FloBama Occupancy.app/Contents/MacOS/occupancy-launcher"\n');
  await chmod(fallback,0o755);
  await mkdir(path.dirname(output),{recursive:true});
  await rm(output,{force:true});
  const result=spawnSync("zip",["-qr",output,"FloBama Occupancy.app","FloBama-Occupancy-Client","Read Me.md","Open FloBama Occupancy.command"],{cwd:staging,stdio:"inherit"});
  if(result.status!==0)throw Error("zip failed");
  const bytes=await readFile(output);
  const release={version,bytes:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex")};
  await writeFile(path.join(path.dirname(output),"occupancy-release.json"),JSON.stringify(release,null,2)+"\n");
  // Preserve the legacy archive for v0.3.x in-app updates. New downloads have branded filenames.
  const branded=path.join(path.dirname(output),"FloBama-OS-Mac.zip");
  await rename(path.join(staging,"FloBama Occupancy.app"),path.join(staging,"FloBama OS.app"));
  await rename(cli,path.join(staging,"FloBama-OS-Mac"));
  await rm(fallback);
  const brandedFallback=path.join(staging,"Open FloBama OS.command");
  await writeFile(brandedFallback,'#!/bin/bash\nset -e\ncd "$(dirname "$0")"\nexec "FloBama OS.app/Contents/MacOS/occupancy-launcher"\n');
  await chmod(brandedFallback,0o755);
  await rm(branded,{force:true});
  const brandedResult=spawnSync("zip",["-qr",branded,"FloBama OS.app","FloBama-OS-Mac","Read Me.md","Open FloBama OS.command"],{cwd:staging,stdio:"inherit"});
  if(brandedResult.status!==0)throw Error("Branded zip failed");
  console.log(output,branded);
}finally{await rm(staging,{recursive:true,force:true});}
