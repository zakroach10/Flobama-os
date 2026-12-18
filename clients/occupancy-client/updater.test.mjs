import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtemp,mkdir,writeFile,readFile,rm} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {execFileSync} from "node:child_process";
import {createUpdater,newerVersion,validateManifest} from "./updater.mjs";
test("release updates reject downgrade and invalid manifests",()=>{
 assert.equal(newerVersion("0.3.10","0.3.2"),true);
 assert.equal(newerVersion("0.3.1","0.3.2"),false);
 assert.equal(newerVersion("0.3.2","0.3.2"),false);
 assert.throws(()=>validateManifest({version:"../x",sha256:"a".repeat(64),bytes:12}));
});
test("updater stages verified newer app and never downloads from a caller URL",async()=>{
 const dir=await mkdtemp(join(tmpdir(),"occupancy-update-"));
 try{
  const source=join(dir,"source"),app=join(source,"FloBama Occupancy.app","Contents");
  await mkdir(join(app,"Resources/client"),{recursive:true});await mkdir(join(app,"MacOS"),{recursive:true});
  await writeFile(join(app,"Resources/client/VERSION"),"0.3.3\n");await writeFile(join(app,"MacOS/occupancy-launcher"),"#!/bin/bash\nexit 0\n");
  const zip=join(dir,"release.zip");execFileSync("zip",["-qr",zip,"FloBama Occupancy.app"],{cwd:source});
  const data=await readFile(zip),m={version:"0.3.3",sha256:createHash("sha256").update(data).digest("hex"),bytes:data.length},urls=[];
  const configDir=join(dir,"config");await mkdir(configDir);
  const u=createUpdater({configDir,current:"0.3.2",fetcher:async url=>{urls.push(url);return url.endsWith(".json")?Response.json(m):new Response(data)}});
  await u.check();assert.equal(u.state().available,"0.3.3");await u.stage("0.3.3");assert.equal(await readFile(join(configDir,"pending-update"),"utf8"),"0.3.3\n");assert.ok(u.state().staged);
  assert.ok(urls.every(s=>s.startsWith("https://flobama-os.vercel.app/downloads/")));
  const failDir=join(dir,"fail");await mkdir(failDir);const bad=createUpdater({configDir:failDir,current:"0.3.2",fetcher:async url=>url.endsWith(".json")?Response.json({...m,sha256:"0".repeat(64)}):new Response(data)});
  await bad.check();await assert.rejects(bad.stage("0.3.3"),/checksum/);await assert.rejects(readFile(join(failDir,"pending-update")));
 }finally{await rm(dir,{recursive:true,force:true});}
});
