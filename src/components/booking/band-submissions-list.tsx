"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { BandPacketExportBar, BandPacketRowCheckbox } from "@/components/booking/band-packet-export";
import type { BookingRecord } from "@/lib/ghl/objects";
import { BOOKING_KIND_META } from "@/lib/ghl/objects";

function formatWhen(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function BandSubmissionsList({
  records,
}: {
  records: BookingRecord[];
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [exportOpen, setExportOpen] = useState(false);
  const exportId = useId();
  const href = BOOKING_KIND_META.band_submission.href;

  function toggle(id: string, checked: boolean) {
    setSelectedIds((current) => {
      if (checked) return current.includes(id) ? current : [...current, id];
      return current.filter((value) => value !== id);
    });
  }

  return (
    <div className="space-y-4">
      <Button type="button" variant="outline" className="min-h-11 w-full sm:w-auto"
        aria-expanded={exportOpen} aria-controls={exportId} onClick={() => setExportOpen((open) => !open)}>
        {exportOpen ? "Hide packet options" : "Export PDF packet"}
      </Button>
      <div id={exportId} hidden={!exportOpen}>
        <BandPacketExportBar
          items={records.map((record) => ({
            id: record.id,
            displayName: record.displayName,
            createdAt: record.createdAt,
            updatedAt: record.updatedAt,
          }))}
          selectedIds={selectedIds}
          onSelectedIdsChange={setSelectedIds}
        />
      </div>
      <ul className="divide-y rounded-xl border bg-card">
        {records.map((record) => (
          <li key={record.id} className="flex min-w-0 items-start">
            {exportOpen ? (
              <div className="flex min-h-11 shrink-0 items-center pl-4 pr-2 pt-1">
                <BandPacketRowCheckbox
                  label={record.displayName}
                  checked={selectedIds.includes(record.id)}
                  onCheckedChange={(checked) => toggle(record.id, checked)}
                />
              </div>
            ) : null}
            <Link href={`${href}/${record.id}`} className="flex min-h-11 min-w-0 flex-1 flex-col gap-2 px-3 py-3 [overflow-wrap:anywhere] hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-offset-[-2px] sm:flex-row sm:items-start sm:justify-between sm:px-4">
              <div className="min-w-0 space-y-1">
                <p className="font-medium">{record.displayName}</p>
                <p className="text-sm text-muted-foreground">
                  {[record.inquiry?.genre, record.inquiry?.homeCity].filter(Boolean).join(" · ") ||
                    "Genre and home city not listed"}
                </p>
                {record.requestedDates ? <p className="text-sm text-muted-foreground">Available: {record.requestedDates}</p> : null}
                {record.compensation ? <p className="text-sm text-muted-foreground">Expected compensation: <span className="font-medium text-foreground">{record.compensation}</span></p> : null}
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 sm:justify-end">
                {record.status ? <Badge variant="secondary" className="h-auto max-w-full whitespace-normal">{record.status}</Badge> : null}
                <span className="text-xs text-muted-foreground">{formatWhen(record.updatedAt)}</span>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
