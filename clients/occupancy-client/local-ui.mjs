import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { readFile, writeFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const venueScript = await readFile(fileURLToPath(new URL("./venue-ui.js",import.meta.url)),"utf8");
const stageScript = await readFile(fileURLToPath(new URL("./stage-ui.js",import.meta.url)),"utf8");
const page = await readFile(fileURLToPath(new URL("./local-ui.html",import.meta.url)),"utf8");

export async function startLocalUi({state,onControl,configDir,desktopChallenge,wallImage=async()=>null,wallVideo=async()=>null,canViewWall=()=>false,stageState=()=>null,stageFrame=()=>null}) {
  const secret=randomBytes(32).toString("hex");
  const root="/"+secret+"/";
  const server=createServer(async (req,res)=>{
    const finish=(code,body,type="application/json")=>{
      res.writeHead(code,{"Content-Type":type,"Cache-Control":"no-store","X-Content-Type-Options":"nosniff",
        "Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data: https:; media-src 'self' blob: https:; connect-src 'self' https:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"});
      res.end(body);
    };
    try{
      const address=server.address();
      const host="127.0.0.1:"+address.port;
      if(req.headers.host!==host||!req.url?.startsWith(root))return finish(404,"Not found","text/plain");
      const path=req.url.slice(root.length);
      if(req.method==="GET"&&path==="")return finish(200,page,"text/html; charset=utf-8");
      if(req.method==="GET"&&path==="venue-ui.js")return finish(200,venueScript,"text/javascript; charset=utf-8");
      if(req.method==="GET"&&path==="stage-ui.js")return finish(200,stageScript,"text/javascript; charset=utf-8");
      if(req.method==="GET"&&path==="stage-state"){
        const feeds=stageState();
        return feeds===null?finish(403,"{}"):finish(200,JSON.stringify({feeds}));
      }
      if(req.method==="GET"&&/^stage-frame\/[1-9][0-9]{0,12}$/.test(path)){
        const preview=stageFrame(Number(path.slice(12)));
        return preview?finish(200,Buffer.from(preview.jpeg,"base64"),"image/jpeg"):finish(404,"Unavailable","text/plain");
      }
      if(req.method==="GET"&&path==="desktop-challenge"&&desktopChallenge)return finish(200,JSON.stringify({challenge:desktopChallenge()}));
      if(req.method==="GET"&&path==="state")return finish(200,JSON.stringify(state()));
      if(req.method==="GET"&&/^wall-monitor\/[a-f0-9]{24}$/.test(path)){
        if(!canViewWall())return finish(403,"Screens access required","text/plain");
        const controller=new AbortController();
        res.once("close",()=>controller.abort());
        const authCheck=setInterval(()=>{if(!canViewWall())controller.abort()},750);
        try{
          const result=await wallVideo(path.slice(13),req.headers.range,controller.signal);
          if(!result||controller.signal.aborted){await result?.body.cancel().catch(()=>{});return finish(404,"Preview unavailable","text/plain")}
          res.writeHead(result.status,{...result.headers,"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"});
          await pipeline(Readable.fromWeb(result.body),res,{signal:controller.signal}).catch(()=>res.destroy());
        }finally{clearInterval(authCheck)}
        return;
      }
      if(req.method==="GET"&&/^wall-preview\/[0-9]{1,3}\/[a-f0-9]{16}$/.test(path)){
        const [,index,key]=path.split("/");const result=await wallImage(Number(index),key);if(!result)return finish(404,"Unavailable","text/plain");
        return finish(200,result.bytes,result.type);
      }
      if(req.method==="POST"&&path==="control"){
        if(req.headers.origin!=="http://"+host||req.headers["content-type"]!=="application/json")return finish(403,JSON.stringify({error:"Local control requires the app window."}));
        let body="";
        for await (const chunk of req){
          body+=chunk.toString();
          if(body.length>8192)return finish(413,JSON.stringify({error:"Request too large."}));
        }
        let payload;
        try{payload=JSON.parse(body)}catch{return finish(400,JSON.stringify({error:"Invalid request."}));}
        const result=await onControl(payload);
        return finish(result.ok?200:409,JSON.stringify(result));
      }
      return finish(404,"Not found","text/plain");
    }catch{
      return finish(500,JSON.stringify({error:"Local client operation failed."}));
    }
  });
  await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
  const port=server.address().port;
  const url="http://127.0.0.1:"+port+root;
  const file=join(configDir,"ui.json");
  const temp=file+"."+process.pid+".tmp";
  try{
    await writeFile(temp,JSON.stringify({url,pid:process.pid}),{mode:0o600});
    await rename(temp,file);
  }catch(error){server.close();throw error}
  return {url,async close(){
    server.close();
    try{const current=JSON.parse(await readFile(file,"utf8"));if(current.pid===process.pid)await rm(file,{force:true});}catch{}
  }};
}
