"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EventForm, type ArtistOption } from "@/components/events/event-form";
import type { EventFormInput } from "@/lib/validation/schemas";

export function CreateEventDialog({ defaults, artists, closeHref }: {
  defaults: EventFormInput;
  artists: ArtistOption[];
  closeHref: string;
}) {
  const router = useRouter();
  const [saving,setSaving] = useState(false);
  return (
    <Dialog open disablePointerDismissal onOpenChange={(open) => {
      if (!open && !saving) router.replace(closeHref,{scroll:false});
    }}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain sm:max-w-3xl sm:p-6">
        <DialogHeader className="pr-8">
          <DialogTitle className="text-xl">Add event</DialogTitle>
          <DialogDescription>Save a draft or publish it when you’re ready.</DialogDescription>
        </DialogHeader>
        <EventForm defaultValues={defaults} artists={artists} timeZone={defaults.timeZone}
          dialogCloseHref={closeHref} onSavingChange={setSaving} />
      </DialogContent>
    </Dialog>
  );
}
