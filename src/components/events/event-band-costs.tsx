"use client";

import { useState, useTransition } from "react";
import { saveBandCostAction } from "@/actions/band-costs";
import { editableUsdCents, parseUsdCents, type BandCost } from "@/lib/events/band-costs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const display = (cents: number | null | undefined) => cents == null ? "Not entered" : usd.format(cents / 100);

export function EventBandCosts({ eventId, initial }: { eventId: string; initial: BandCost | null }) {
  const [cost, setCost] = useState(initial);
  const [booked, setBooked] = useState(editableUsdCents(initial?.booked_cents));
  const [paid, setPaid] = useState(editableUsdCents(initial?.paid_cents));
  const [confirmed, setConfirmed] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const paidChanged = parseUsdCents(paid) !== (cost?.paid_cents ?? null);
  const dirty = parseUsdCents(booked) !== (cost?.booked_cents ?? null) || paidChanged;

  function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    start(async () => {
      try {
        const result = await saveBandCostAction({ eventId, expectedUpdatedAt: cost?.updated_at ?? null, booked, paid, confirmPaidChange: confirmed });
        if (!result.ok) { setMessage({ ok: false, text: result.message }); return; }
        setCost(result.value);
        setBooked(editableUsdCents(result.value.booked_cents));
        setPaid(editableUsdCents(result.value.paid_cents));
        setConfirmed(false);
        setMessage({ ok: true, text: "Band costs saved." });
      } catch { setMessage({ ok: false, text: "Could not save the band costs." }); }
    });
  }

  return (
    <section className="space-y-3 rounded-xl border bg-card p-4" aria-labelledby="band-costs-heading">
      <h2 id="band-costs-heading" className="text-lg font-semibold">Band costs <span className="ml-1 text-xs text-muted-foreground">Admin only</span></h2>
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <div><dt className="text-muted-foreground">Booked / estimated</dt><dd>{display(cost?.booked_cents)}</dd></div>
        <div><dt className="text-muted-foreground">Verified paid</dt><dd>{cost?.paid_cents == null ? "Not verified" : display(cost.paid_cents)}</dd></div>
      </dl>
      <details>
        <summary className="cursor-pointer text-sm font-semibold">Edit band costs</summary>
        <form onSubmit={save} className="mt-3 space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-sm"><span>Booked / estimated (USD)</span>
              <Input value={booked} inputMode="decimal" maxLength={16} disabled={pending}
                onChange={e=>setBooked(e.target.value)} placeholder="e.g. 350.00" />
            </label>
            <label className="space-y-1 text-sm"><span>Verified paid (USD)</span>
              <Input value={paid} inputMode="decimal" maxLength={16} disabled={pending}
                onChange={e=>{setPaid(e.target.value);setConfirmed(false);}} placeholder="Leave blank if unverified" />
            </label>
          </div>
          <p className="text-xs text-muted-foreground">A calendar amount is an estimate, not proof of payment.</p>
          {paidChanged && <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={confirmed} disabled={pending} onChange={e=>setConfirmed(e.target.checked)} />
            I verified this change to the payment record.
          </label>}
          <Button type="submit" disabled={pending || !dirty || (paidChanged && !confirmed)}>{pending ? "Saving…" : "Save band costs"}</Button>
          {message && <p role={message.ok ? "status" : "alert"} className={message.ok ? "text-sm text-muted-foreground" : "text-sm text-destructive"}>{message.text}</p>}
        </form>
      </details>
    </section>
  );
}
