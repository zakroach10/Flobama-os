export default function StaffScreenLoading() {
  return <section role="status" aria-label="Loading workspace" className="mx-auto w-full max-w-6xl space-y-3 py-2">
    <span className="sr-only">Loading this screen…</span>
    <div aria-hidden="true" className="flo-staff-load-rule h-0.5 rounded-full bg-primary/25" />
    <div aria-hidden="true" className="h-7 w-32 rounded-md bg-muted" />
    <div aria-hidden="true" className="grid gap-2 sm:grid-cols-2">
      <div className="h-24 rounded-xl border bg-card/60" />
      <div className="h-24 rounded-xl border bg-card/60" />
    </div>
  </section>;
}
