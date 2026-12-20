export default function BookingLoading() {
  return (
    <section aria-busy="true" aria-live="polite" className="space-y-4 rounded-xl border bg-card p-5">
      <p role="status" className="text-sm font-medium">Loading booking records from GoHighLevel…</p>
      <div aria-hidden="true" className="space-y-3 motion-safe:animate-pulse">
        <div className="h-4 w-2/3 rounded bg-muted" />
        <div className="h-4 w-1/2 rounded bg-muted" />
        <div className="h-4 w-3/5 rounded bg-muted" />
      </div>
    </section>
  );
}
