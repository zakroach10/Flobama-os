import { describe, it, expect } from "vitest";
import { desktopPermissions } from "@/lib/auth/desktop-permissions";
import { issueDesktopGrant, verifyDesktopGrant } from "@/lib/auth/desktop-session";
import { withPersistentAuthCookieOptions } from "@/lib/auth/session-cookies";
import { DEFAULT_SERVER_STATION_MENUS_ENABLED } from "@/lib/server-station/features";
describe("desktop staff session",()=>{
  it("limits sound operators to approved Station tools and excludes disabled station shortcuts",()=>{
    const a=desktopPermissions("server",["server"],{...DEFAULT_SERVER_STATION_MENUS_ENABLED,upload:false});
    expect(a.modules).toContain("server");expect(a.modules).not.toContain("upload");
    expect(a.modules).not.toContain("cameras");expect(a.occupancy).toBe(false);expect(a.configureRunner).toBe(false);
  });
  it("retires occupancy without removing camera or runner access",()=>{
    expect(desktopPermissions("viewer",["cameras"]).occupancy).toBe(false);
    expect(desktopPermissions("manager",["cameras"])).toMatchObject({modules:["cameras"],occupancy:false,configureOccupancy:false});
    expect(desktopPermissions("admin",["cameras"]).configureOccupancy).toBe(false);
    expect(desktopPermissions("admin",["settings"]).occupancy).toBe(false);
    expect(desktopPermissions("admin",["screens"]).configureRunner).toBe(true);
  });
  it("binds short-lived session grants to the current desktop challenge",()=>{
    const actor={userId:"1",name:"Zak",role:"admin" as const,...desktopPermissions("admin",["screens","server","cameras"])};
    const challenge="a".repeat(64), key="test-secret";
    const proof=issueDesktopGrant(actor,challenge,key,1000)!;
    expect(verifyDesktopGrant(proof,challenge,key,2000)?.actor.userId).toBe("1");
    expect(verifyDesktopGrant(proof,"b".repeat(64),key,2000)).toBeNull();
    expect(verifyDesktopGrant(proof+"x",challenge,key,2000)).toBeNull();
    expect(verifyDesktopGrant(proof,challenge,key,121000)).toBeNull();
  });
  it("keeps ordinary auth cookies persistent without undoing cookie deletion",()=>{
    expect(withPersistentAuthCookieOptions({}).maxAge).toBe(400*86400);
    expect(withPersistentAuthCookieOptions({maxAge:0}).maxAge).toBe(0);
  });
});
