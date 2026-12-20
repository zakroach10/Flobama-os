import { expect, it, vi } from "vitest";
import { createManagedMediaPurgeStorage } from "@/lib/screens/media-purge-storage";

const bucket="managed-wall-media";
const key="media-library/11111111-1111-4111-8111-111111111111/21111111-1111-4111-8111-111111111111/original.png";
function fixture(){
  const remove=vi.fn().mockResolvedValue({error:null});
  const info=vi.fn().mockResolvedValue({data:null,error:{status:404,code:"NoSuchKey"}});
  const getBucket=vi.fn().mockResolvedValue({data:{id:bucket,public:false,versioning_status:"DISABLED"},error:null});
  const api={getBucket,from:vi.fn(()=>({remove,info}))};
  return {...api,remove,info,adapter:createManagedMediaPurgeStorage(api as unknown as Parameters<typeof createManagedMediaPurgeStorage>[0])};
}

it("checks bucket safety both before removal and before declaring absence",async()=>{
  const f=fixture();
  await f.adapter.remove(bucket,key);
  expect(await f.adapter.exists(bucket,key)).toBe(false);
  expect(f.getBucket).toHaveBeenCalledTimes(2);
  expect(f.remove).toHaveBeenCalledExactlyOnceWith([key]);
  expect(f.info).toHaveBeenCalledExactlyOnceWith(key);
});
it("refuses legacy keys or any bucket that isn't demonstrably private and unversioned",async()=>{
  const f=fixture();
  await expect(f.adapter.remove("screen-ads",key)).rejects.toThrow("Unsupported");
  await expect(f.adapter.remove(bucket,key+"\n")).rejects.toThrow("Unsupported");
  f.getBucket.mockResolvedValue({data:{id:bucket,public:false},error:null});
  await expect(f.adapter.remove(bucket,key)).rejects.toThrow("unversioned");
  expect(f.remove).not.toHaveBeenCalled();
});
it("does not treat missing bucket, authorization, or ambiguous error as absent object",async()=>{
  const f=fixture();
  for(const error of [{status:404,code:"NoSuchBucket"},{status:403,code:"NoSuchKey"},{status:404},null]){
    f.info.mockResolvedValueOnce({data:null,error});
    await expect(f.adapter.exists(bucket,key)).rejects.toThrow("exact object");
  }
});
