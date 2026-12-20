import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { createUpdater } from "../clients/occupancy-client/updater.mjs";

const dir = await mkdtemp(join(tmpdir(), "flobama-release-check-"));
try {
  const releases = "public/downloads";
  const manifest = JSON.parse(await readFile(join(releases, "occupancy-release.json"),"utf8"));
  const update = join(releases,"FloBama-Occupancy-Client.zip");
  const branded = join(releases,"FloBama-OS-Mac.zip");
  const bytes = await readFile(update);
  assert.equal(manifest.version, (await readFile("clients/occupancy-client/VERSION","utf8")).trim());
  assert.equal(manifest.bytes, bytes.length);
  assert.equal(manifest.sha256, createHash("sha256").update(bytes).digest("hex"));
  const list = file=>execFileSync("unzip",["-Z1",file],{encoding:"utf8"}).split("\n");
  for(const [file,bundle] of [[update,"FloBama Occupancy.app"],[branded,"FloBama OS.app"]]){
    const names = list(file), client = bundle + "/Contents/Resources/client/";
    assert.ok(!names.some(name=>/\/(?:live-monitor\.mjs|occupancy\.mm|arm\.mjs)$/.test(name)));
    assert.ok(!names.some(name=>name.startsWith("FloBama-Occupancy-Client/")));
    for(const path of ["stage-director.mjs","stage-preview.mjs","stage-ecamm.mjs","stage-ui.js","native/stage.mm","runner-bundle/index.mjs","room-worker-bundle/index.mjs","room-worker-bundle/package-lock.json","room-worker-bundle/lib/room-media-worker.mjs","room-worker-bundle/lib/room-direct-ptz.mjs","room-worker-bundle/native/room.cc","room-worker-bundle/room-setup/Start-Room-View.command"]){
      assert.ok(names.includes(client+path),path);
      const bundled=execFileSync("unzip",["-p",file,client+path]);
      const twin = file===branded?execFileSync("unzip",["-p",update,"FloBama Occupancy.app/Contents/Resources/client/"+path]):bundled;
      assert.deepEqual(bundled,twin);
    }
  }
  const bundledWorker = name => execFileSync("unzip",["-p",branded,
    "FloBama OS.app/Contents/Resources/client/room-worker-bundle/" + name], {encoding:"utf8"});
  assert.equal(JSON.parse(bundledWorker("package.json")).version,
    JSON.parse(await readFile("clients/mac-camera-connector/package.json","utf8")).version);
  assert.equal(bundledWorker("native/room.cc"), await readFile("clients/mac-camera-connector/native/room.cc","utf8"));
  const updater = createUpdater({
    configDir: dir,current:"0.6.4",
    fetcher: async url=>url.endsWith(".json")?Response.json(manifest):new Response(bytes),
  });
  assert.equal((await updater.check()).available,manifest.version);
  assert.equal((await updater.stage(manifest.version)).staged,true);
  assert.equal((await readFile(join(dir,"pending-update"),"utf8")).trim(),manifest.version);
  console.log("Verified both downloads, no retired scan code, and staged the 0.6.4 in-app upgrade.");
} finally {
  await rm(dir,{recursive:true,force:true});
}
