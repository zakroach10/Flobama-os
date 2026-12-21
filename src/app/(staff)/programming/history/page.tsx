import Link from "next/link";
import { redirect } from "next/navigation";
import { getStaffContext } from "@/lib/auth/staff";
import { canViewBandCosts } from "@/lib/auth/band-costs";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { ARTIST_COST_ZONE,artistCostKey,artistCostTotals,unlinkedPaidShowFact } from "@/lib/events/calendar-history";
import { artistCostsByMonth, artistCostRanking, type DatedArtistCost } from "@/lib/events/artist-cost-charts";
import { ArtistCostCharts } from "@/components/events/artist-cost-charts";
import { confirmHistoryPayment } from "@/actions/calendar-history";
import type { Database } from "@/lib/database.types";

export const dynamic="force-dynamic";
const money=new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"});
const dollars=(cents:number)=>money.format(cents/100);
const dateOnly=/^\d{4}-\d{2}-\d{2}$/;

export default async function CalendarHistory({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  const context=await getStaffContext();
  if(!canViewBandCosts(context))redirect("/programming");
  const db=createServiceRoleClient();
  if(!db)return <p>Calendar history is unavailable.</p>;
  const p=await searchParams;
  type History=Database["public"]["Tables"]["calendar_show_history"]["Row"];
  const today=new Intl.DateTimeFormat("en-CA",{timeZone:ARTIST_COST_ZONE,year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  const range=p.range==="all"||p.range==="custom"?p.range:"ytd";
  const from=range==="ytd"?today.slice(0,4)+"-01-01":range==="custom"&&typeof p.from==="string"&&dateOnly.test(p.from)?p.from:null;
  const to=range==="ytd"?today:range==="custom"&&typeof p.to==="string"&&dateOnly.test(p.to)?p.to:null;
  const q=typeof p.q==="string"?p.q.slice(0,100):"";
  const filter=artistCostKey(q);
  // Read a bounded page at a time; calendar growth must not silently truncate totals.
  const data: History[]=[];
  for(let offset=0;;offset+=500){
    let query=db.from("calendar_show_history").select("*").eq("venue_id",context.venue.id);
    if(from)query=query.gte("local_day",from);
    if(to)query=query.lte("local_day",to);
    const page=await query.order("local_day",{ascending:false}).order("id").range(offset,offset+499);
    if(page.error)return <p>Calendar history could not be loaded.</p>;
    data.push(...page.data);
    if(page.data.length<500)break;
  }
  const visible=filter?data.filter(row=>artistCostKey(row.artist_name??row.title).includes(filter)):data;
  // Linked shows use their private Overview payment field. One archive row per
  // linked show is enforced in the database, so the same payment counts once.
  const paidByEvent=new Map<string,number>();
  const archivedIds=new Set(data.flatMap(row=>row.linked_event_id?[row.linked_event_id]:[]));
  // Links are venue-wide, not limited to the report dates. Otherwise a payment
  // linked to a December archive show can also appear on its January event day.
  if(from||to) {
    for(let offset=0;;offset+=500) {
      const links=await db.from("calendar_show_history").select("linked_event_id")
        .eq("venue_id",context.venue.id).not("linked_event_id","is",null)
        .order("linked_event_id").range(offset,offset+499);
      if(links.error)return <p>Couldn’t load linked show history. Try again.</p>;
      for(const row of links.data) if(row.linked_event_id)archivedIds.add(row.linked_event_id);
      if(links.data.length<500)break;
    }
  }
  const manualCosts:DatedArtistCost[]=[];
  for(let offset=0;;offset+=500){
    const response=await db.from("event_band_costs").select("event_id,paid_cents,events!inner(title,starts_at)")
      .eq("venue_id",context.venue.id).eq("events.venue_id",context.venue.id).not("paid_cents","is",null).order("event_id").range(offset,offset+499);
    if(response.error)return <p>Couldn’t load verified payments. Try again.</p>;
    for(const row of response.data) {
      if(row.paid_cents===null)continue;
      paidByEvent.set(row.event_id,row.paid_cents);
      const fact=unlinkedPaidShowFact(row,archivedIds,{from,to});
      if(fact&&(!filter||artistCostKey(fact.artist).includes(filter)))manualCosts.push(fact);
    }
    if(response.data.length<500)break;
  }
  const paid=(row:History)=>row.linked_event_id?paidByEvent.get(row.linked_event_id)??null:row.paid_cents;
  const archivedFacts=visible.map(row=>({
    artist:row.artist_name??row.title,hasArtist:Boolean(row.artist_name),day:row.local_day,
    calendarFeeCents:row.calendar_fee_cents,paidCents:paid(row),
  }));
  const facts=[...manualCosts,...archivedFacts];
  const totals=artistCostTotals([...manualCosts,...archivedFacts.filter(row=>row.hasArtist||row.paidCents!==null)]);
  const months=artistCostsByMonth(facts);
  const paymentTotal=facts.reduce((sum,row)=>sum+(row.paidCents??0),0);
  const feeTotal=facts.reduce((sum,row)=>sum+(row.calendarFeeCents??0),0);
  const paidCount=facts.filter(row=>row.paidCents!==null).length;
  const pageNumber=typeof p.page==="string"&&/^\d{1,4}$/.test(p.page)?Math.max(1,Math.min(Number(p.page),Math.ceil(visible.length/50))):1;
  const pageUrl=(page:number)=>"/programming/history?"+new URLSearchParams({range,...(from&&range==="custom"?{from}:{}),...(to?{to}:{}),...(q?{q}:{}),page:String(page)});
  return <main className="mx-auto w-full max-w-6xl space-y-4 pb-6">
    <header><Link href="/programming" className="text-sm text-primary">Show Schedule</Link>
      <h1 className="mt-2 text-2xl font-semibold">Artist Costs</h1>
      <p className="text-sm text-muted-foreground">Private calendar history. Calendar fees are not verified payments. Date ranges use the show date in Central time.</p>
    </header>
    <form method="get" className="flex flex-wrap items-end gap-2 rounded-xl border bg-card p-3">
      <label className="grid gap-1 text-sm">Range<select name="range" defaultValue={range} className="min-h-10 rounded-md border bg-background px-2"><option value="ytd">Year to date</option><option value="all">All time in calendar</option><option value="custom">Custom dates</option></select></label>
      <label className="grid gap-1 text-sm">Custom from<input type="date" name="from" defaultValue={range==="custom"?from??"":""} className="min-h-10 rounded-md border bg-background px-2"/></label>
      <label className="grid gap-1 text-sm">Custom to<input type="date" name="to" defaultValue={range==="custom"?to??"":""} className="min-h-10 rounded-md border bg-background px-2"/></label>
      <label className="grid gap-1 text-sm">Artist<input name="q" defaultValue={q} placeholder="Search artist" className="min-h-10 rounded-md border bg-background px-2"/></label>
      <button className="min-h-10 rounded-md border px-3 text-sm font-medium hover:bg-muted">Apply</button>
    </form>
    <section className="grid gap-2 sm:grid-cols-3" aria-label="Cost summary">
      <div className="rounded-xl border bg-card p-3"><p className="text-sm text-muted-foreground">Imported events</p><p className="text-2xl font-semibold">{visible.length}</p></div>
      <div className="rounded-xl border bg-card p-3"><p className="text-sm text-muted-foreground">Calendar-listed fees</p><p className="text-2xl font-semibold">{dollars(feeTotal)}</p></div>
      <div className="rounded-xl border bg-card p-3"><p className="text-sm text-muted-foreground">Confirmed paid</p><p className="text-2xl font-semibold">{paidCount?dollars(paymentTotal):"Not verified"}</p></div>
    </section>
    {p.payment==="saved"&&<p role="status">Payment confirmed.</p>}
    {p.payment==="invalid"&&<p role="alert">Could not confirm that payment. Verify the amount and try again.</p>}
    <ArtistCostCharts months={months} ranking={artistCostRanking(totals)} />
    <section aria-label="Artist totals" className="space-y-2">
      <h2 className="text-lg font-semibold">By artist</h2>
      <ul className="divide-y rounded-xl border bg-card px-3">
        {totals.map((row,i)=><li key={i} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
          <div><p className="font-medium">{row.artist}</p><p className="text-xs text-muted-foreground">{row.shows} {row.shows===1?"show":"shows"}</p></div>
          <div className="text-right text-sm"><p>{row.feeCount?dollars(row.calendarFees)+" listed":"No fee in calendar"}</p><p className="text-xs text-muted-foreground">{row.confirmedCount?dollars(row.confirmedPaid)+" confirmed paid":"No verified payments"}</p></div>
        </li>)}
        {!totals.length&&<li className="py-3 text-sm text-muted-foreground">No artist costs in this range.</li>}
      </ul>
    </section>
    <section aria-label="Calendar history" className="space-y-2">
      <h2 className="text-lg font-semibold">Show history</h2>
      <ul className="divide-y rounded-xl border bg-card px-3">
        {visible.slice((pageNumber-1)*50,pageNumber*50).map(row=><li key={row.id} className="py-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div><p className="font-medium">{row.artist_name??row.title}</p><p className="text-sm text-muted-foreground">{row.local_day}{row.linked_event_id?" · Linked to Show Schedule":" · Calendar history only"}</p></div>
            <div className="text-right text-sm"><p>{row.calendar_fee_cents===null?"No calendar fee":dollars(row.calendar_fee_cents)+" listed"}</p><p className="text-xs text-muted-foreground">{paid(row)===null?"Payment unverified":dollars(paid(row)!)+" confirmed paid"}</p></div>
          </div>
          {row.linked_event_id?<Link className="text-sm text-primary" href={`/programming/${row.linked_event_id}`}>Open linked show</Link>:row.paid_cents===null&&<details className="mt-1 text-sm">
            <summary className="cursor-pointer text-primary">Confirm payment</summary>
            <form action={confirmHistoryPayment} className="mt-2 flex flex-wrap items-end gap-2">
              <input type="hidden" name="id" value={row.id}/>
              <label className="grid gap-1">Actual amount paid<input name="amount" inputMode="decimal" required className="min-h-10 w-36 rounded-md border bg-background px-2" /></label>
              <label className="flex min-h-10 items-center gap-2"><input type="checkbox" name="verified" value="yes" required/> I verified payment</label>
              <button className="min-h-10 rounded-md border px-3 font-medium hover:bg-muted">Save payment</button>
            </form>
          </details>}
        </li>)}
        {!visible.length&&<li className="py-3 text-sm text-muted-foreground">No calendar events in this range.</li>}
      </ul>
      <div className="flex justify-between gap-3 text-sm">
        {pageNumber>1?<Link href={pageUrl(pageNumber-1)} className="text-primary">Previous</Link>:<span/>}
        {pageNumber*50<visible.length?<Link href={pageUrl(pageNumber+1)} className="text-primary">Next</Link>:<span/>}
      </div>
    </section>
  </main>;
}
