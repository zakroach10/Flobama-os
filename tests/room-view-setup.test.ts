import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, existsSync, writeFileSync, symlinkSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";

it("setup never pairs to the production website", () => {
  const home = mkdtempSync(join(tmpdir(), "flobama-room-setup-"));
  try {
    const bin = join(home, "bin");
    const app = join(home,"Library","Application Support","FloBamaOccupancy");
    const sdk = join(home,"sdk"), worker=join(app,"room-worker-bundles","0.6.9");
    mkdirSync(bin);
    mkdirSync(join(worker,"native"),{recursive:true});
    mkdirSync(join(sdk,"include"),{recursive:true});
    writeFileSync(join(bin,"uname"),"#!/bin/sh\nprintf 'Darwin\\n'\n",{mode:0o755});
    writeFileSync(join(bin,"xcode-select"),"#!/bin/sh\nexit 0\n",{mode:0o755});
    writeFileSync(join(bin,"npm"),"#!/bin/sh\nexit 75\n",{mode:0o755}); // must not be reached
    symlinkSync(process.execPath,join(bin,"node"));
    writeFileSync(join(app,"node-path"),join(bin,"node")+"\n");
    writeFileSync(join(app,"VERSION"),"0.6.9\n");
    writeFileSync(join(worker,"package-lock.json"),"{}");
    writeFileSync(join(worker,"index.mjs"),"process.exit(78);"); // must not be executed
    writeFileSync(join(worker,"native","build.sh"),"exit 79");
    writeFileSync(join(sdk,"include","Processing.NDI.Lib.h"),"");
    const env={...process.env,HOME:home,PATH:bin+":"+process.env.PATH,NDI_SDK_DIR:sdk};
    const script=resolve("clients/mac-camera-connector/room-setup/Start-Room-View.command");
    try {
      execFileSync("bash",[script],{input:"TEST ROOM VIEW\nBench Camera\n\nhttps://admin.flobamadowntown.com\n",env,encoding:"utf8",timeout:5000,stdio:"pipe"});
      throw new Error("Expected refusal");
    } catch (error) {
      expect(String((error as {stderr?: string}).stderr)).toContain("Enter a separate test origin");
    }
    const support=join(home,"Library","Application Support","FloBama Mac Camera");
    expect(existsSync(join(support,"room-view-running"))).toBe(false);
    expect(existsSync(join(support,"room-view-test.config.json"))).toBe(false);
    expect(readFileSync(join(support,"external-control-disabled"),"utf8")).toBe("");
  } finally {
    rmSync(home,{recursive:true,force:true});
  }
});
