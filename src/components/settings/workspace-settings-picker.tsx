"use client";

import { useRouter } from "next/navigation";

export function WorkspaceSettingsPicker({value, sections}: {
  value:string;
  sections:readonly {id:string;label:string}[];
}) {
  const router=useRouter();
  return <label className="block text-sm font-medium text-foreground md:hidden">
    Settings section
    <select value={value} onChange={event=>{
      const next=sections.find(section=>section.id===event.target.value);
      if(next) router.push(next.id==="account"?"/settings":`/settings?section=${next.id}`,{scroll:false});
    }} className="mt-1.5 block min-h-12 w-full max-w-full rounded-lg border bg-card px-3 text-base text-foreground">
      {sections.map(section=><option key={section.id} value={section.id}>{section.label}</option>)}
    </select>
  </label>;
}
