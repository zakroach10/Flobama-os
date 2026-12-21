"use client";

import { useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { staffBetaFeature } from "@/lib/navigation/staff-beta";

function BetaWarning({ label }: { label: string }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <p className="mb-3 shrink-0 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
        <strong>{label} · Beta.</strong> Still in development. Don’t rely on it for live operations.
      </p>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{label} is in Beta</DialogTitle>
            <DialogDescription>
              This feature isn’t fully built or ready for dependable use. You can explore it, but don’t rely on it for a live show, ticket sales, or customer service.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button type="button" />}>Continue to {label}</DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function StaffBetaNotice({ menus, allowVertical }: { menus: readonly string[]; allowVertical: boolean }) {
  const pathname = usePathname();
  const search = useSearchParams();
  const feature = staffBetaFeature(pathname, search?.get("tab") ?? null, menus, allowVertical);
  return feature ? <BetaWarning key={feature.id} label={feature.label} /> : null;
}
