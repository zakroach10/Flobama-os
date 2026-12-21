import { DateTime } from "luxon";

export function artistCostKey(name: string) {
  return name.normalize("NFKD").replace(/\p{M}+/gu,"").toLowerCase().replace(/['’]/g,"")
    .replace(/&/g," and ").replace(/[^\p{L}\p{N}]+/gu," ").trim();
}

export function calendarMoney(value: string) {
  const clean=value.trim().replace(/^\$/, "").replace(/,/g,"");
  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(clean)) return null;
  const [whole,decimal=""]=clean.split(".");
  const cents=Number(whole)*100+Number(decimal.padEnd(2,"0"));
  return cents <= 100_000_000 ? cents : null;
}

export type ArtistCostFact = { artist: string; calendarFeeCents: number | null; paidCents: number | null };
export type PaidShow = {
  event_id: string; paid_cents: number | null; events: { title: string; starts_at: string } | null;
};
export const ARTIST_COST_ZONE = "America/Chicago";

export function unlinkedPaidShowFact(row: PaidShow, linkedIds: ReadonlySet<string>, range: { from: string | null; to: string | null }) {
  if (linkedIds.has(row.event_id) || row.paid_cents === null || !row.events) return null;
  const day = DateTime.fromISO(row.events.starts_at, { zone: ARTIST_COST_ZONE }).toISODate();
  if (!day || (range.from && day < range.from) || (range.to && day > range.to)) return null;
  return { day, artist: row.events.title, calendarFeeCents: null, paidCents: row.paid_cents };
}

export function artistCostTotals(rows: ArtistCostFact[]) {
  const totals=new Map<string,{artist:string; shows:number; calendarFees:number; confirmedPaid:number; confirmedCount:number; feeCount:number}>();
  for (const row of rows) {
    const key=artistCostKey(row.artist);
    if (!key) continue;
    const current=totals.get(key)??{artist:row.artist,shows:0,calendarFees:0,confirmedPaid:0,confirmedCount:0,feeCount:0};
    current.shows++;
    if(row.calendarFeeCents!==null){ current.calendarFees+=row.calendarFeeCents;current.feeCount++; }
    if(row.paidCents!==null){ current.confirmedPaid+=row.paidCents;current.confirmedCount++; }
    totals.set(key,current);
  }
  return [...totals.values()].sort((a,b)=>b.confirmedPaid-a.confirmedPaid||b.calendarFees-a.calendarFees||a.artist.localeCompare(b.artist));
}
