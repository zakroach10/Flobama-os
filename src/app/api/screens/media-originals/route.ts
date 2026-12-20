import { NextRequest, NextResponse } from "next/server";
import { getStaffContext } from "@/lib/auth/staff";
import { isWallOpsAccount } from "@/lib/auth/wall-ops";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { purgeManagedMedia, type MediaPurgeRepository } from "@/lib/screens/media-purge";
import { createManagedMediaPurgeStorage } from "@/lib/screens/media-purge-storage";
import { MANAGED_MEDIA_LIMIT, originalFileKind } from "@/lib/screens/media-original-file";
import { revalidatePath } from "next/cache";

export const dynamic = "force-dynamic";
const BUCKET = "managed-wall-media";
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const reply = (body: object, status = 200) => NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
type RpcResult = {status:string;key?:string;claimId?:string;bucket?:string;rows?:unknown[]};

async function gate() {
  const context = await getStaffContext();
  if (context.status !== "ok" || context.role !== "admin" || !context.menus.includes("screens") ||
      isWallOpsAccount({userId:context.userId,email:context.email,wallOpsUserId:context.venue.wall_ops_user_id}))
    return {error:reply({status:"denied"},403)} as const;
  const admin = createServiceRoleClient();
  if (!admin) return {error:reply({status:"unavailable"},503)} as const;
  const base = {p_venue:context.venue.id,p_actor:context.userId};
  async function rpc(operation:string,args:Record<string,string> = {}): Promise<RpcResult> {
    const {data,error} = await admin!.rpc("manage_wall_media_original" as never,{...base,p_operation:operation,...args} as never);
    if(error || !data || typeof (data as RpcResult).status !== "string") throw new Error("Media registry unavailable");
    return data as RpcResult;
  }
  async function verifyBucket() {
    const {data,error}=await admin!.storage.getBucket(BUCKET);
    if(error || data.id!==BUCKET || data.public!==false || data.versioning_status!=="DISABLED")
      throw new Error("Managed Storage not ready");
  }
  return {context,admin,rpc,verifyBucket} as const;
}

export async function GET(req:NextRequest) {
  try {
    const g=await gate(); if(g.error)return g.error;
    const id=req.nextUrl.searchParams.get("preview");
    if(id===null) {
      await g.verifyBucket();
      const r=await g.rpc("list");
      return reply(r,r.status==="ok"?200:403);
    }
    if(!ID.test(id))return reply({status:"invalid"},400);
    const r=await g.rpc("preview",{p_asset:id});
    if(r.status!=="ok" || !r.key)return reply({status:"unavailable"},404);
    const {data,error}=await g.admin.storage.from(BUCKET).createSignedUrl(r.key,60);
    if(error || !data?.signedUrl)return reply({status:"unavailable"},503);
    return NextResponse.redirect(data.signedUrl,{status:307,headers:{"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer"}});
  } catch { return reply({status:"unavailable"},503); }
}

export async function POST(req:NextRequest) {
  if(req.headers.get("origin")!==req.nextUrl.origin || req.headers.get("sec-fetch-site")==="cross-site")
    return reply({status:"denied"},403);
  try {
    const g=await gate(); if(g.error)return g.error;
    const length=Number(req.headers.get("content-length"));
    if(!Number.isSafeInteger(length) || length < 1 || length>MANAGED_MEDIA_LIMIT+16384)
      return reply({status:"file_too_large"},413);
    await g.verifyBucket();
    if(req.headers.get("content-type")?.startsWith("application/json")) {
      if(length>1024)return reply({status:"invalid"},400);
      const body=await req.json();
      if(typeof body?.id!=="string" || !ID.test(body.id))return reply({status:"invalid"},400);
      const repository:MediaPurgeRepository={
        async claim() {
          const c=await g.rpc("claim",{p_asset:body.id});
          if(c.status==="claimed" && c.claimId && c.key && c.bucket)
            return {status:"claimed",claimId:c.claimId,key:c.key,bucket:c.bucket,versioning:"disabled"};
          switch(c.status) {
            case "denied": case "unsupported": case "busy": case "already_deleted": case "in_use":
              return {status:c.status};
            default: throw new Error("Invalid claim");
          }
        },
        async settle(claimId,outcome) {
          const result=await g.rpc("settle",{p_claim:claimId,p_outcome:outcome});
          if(result.status!=="ok")throw new Error("Could not settle deletion");
        },
      };
      const r=await purgeManagedMedia({venueId:g.context.venue.id,actorId:g.context.userId,assetId:body.id,
        confirmation:typeof body.confirmation==="string"?body.confirmation:""},repository,
        createManagedMediaPurgeStorage(g.admin.storage));
      if(r.status==="deleted")revalidatePath("/screens/media/originals");
      return reply(r,r.status==="deleted" || r.status==="already_deleted"?200:r.status==="denied"?403:409);
    }
    if(!req.headers.get("content-type")?.startsWith("multipart/form-data"))return reply({status:"invalid"},400);
    const form=await req.formData();
    const file=form.get("file"), title=form.get("title");
    if(!(file instanceof File) || typeof title!=="string" || title.trim().length===0 || title.trim().length>120)
      return reply({status:"invalid"},400);
    if(file.size===0 || file.size>MANAGED_MEDIA_LIMIT)return reply({status:"file_too_large"},413);
    const bytes=new Uint8Array(await file.arrayBuffer());
    const kind=originalFileKind(bytes);
    if(!kind)return reply({status:"unsupported_type"},415);
    const id=crypto.randomUUID();
    const reserved=await g.rpc("reserve",{p_asset:id,p_title:title.trim(),p_ext:kind.ext});
    if(reserved.status!=="ok" || reserved.key!==`media-library/${g.context.venue.id}/${id}/original.${kind.ext}`)
      return reply({status:"unavailable"},503);
    const {error}=await g.admin.storage.from(BUCKET).upload(reserved.key,bytes,{contentType:kind.mime,upsert:false,cacheControl:"0"});
    if(error)return reply({status:"upload_unverified"},503);
    const done=await g.rpc("finish",{p_asset:id});
    if(done.status!=="ok")return reply({status:"upload_unverified"},503);
    return reply({status:"uploaded"},201);
  } catch { return reply({status:"unavailable"},503); }
}
