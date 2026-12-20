import {expect,it} from "vitest";
import {isIosHomeScreen,iosHomeScreenIsPreInset} from "@/lib/navigation/ios-standalone";

it("recognizes iOS Home Screen launches even when WebKit only reports the legacy flag",()=>{
  expect(isIosHomeScreen({standalone:true,userAgent:"",maxTouchPoints:1,appDisplay:false})).toBe(true);
  expect(isIosHomeScreen({userAgent:"Mozilla/5.0 (iPhone)",maxTouchPoints:5,appDisplay:true})).toBe(true);
  expect(isIosHomeScreen({userAgent:"Mozilla/5.0 (Macintosh)",maxTouchPoints:5,appDisplay:true})).toBe(true);
});

it("preserves ordinary Safari, desktop installations and Android PWAs",()=>{
  expect(isIosHomeScreen({userAgent:"iPhone",maxTouchPoints:5,appDisplay:false})).toBe(false);
  expect(isIosHomeScreen({userAgent:"Macintosh",maxTouchPoints:0,appDisplay:true})).toBe(false);
  expect(isIosHomeScreen({userAgent:"Android",maxTouchPoints:5,appDisplay:true})).toBe(false);
});

it("uses a small gutter only when iOS has already reserved a status-bar-sized strip",()=>{
  const phone={screenWidth:430,screenHeight:932,landscape:false};
  expect(iosHomeScreenIsPreInset({...phone,viewportHeight:864})).toBe(true);
  expect(iosHomeScreenIsPreInset({...phone,viewportHeight:932})).toBe(false);
  expect(iosHomeScreenIsPreInset({...phone,viewportHeight:899})).toBe(false);
  expect(iosHomeScreenIsPreInset({...phone,viewportHeight:546})).toBe(false);
  expect(iosHomeScreenIsPreInset({...phone,viewportHeight:375,landscape:true})).toBe(true);
});
