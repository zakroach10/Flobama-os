import { FloBamaOpenStat } from "@/components/dashboard/flobama-open-stat";

export function TodayHeading({ dateLabel, openingClockMs, action }: { dateLabel: string; openingClockMs?: number; action?: React.ReactNode }) {
  return (
    <header className="flo-today-heading grid grid-cols-[minmax(0,1fr)_minmax(0,auto)] items-center gap-3 sm:gap-5 lg:sticky lg:top-0 lg:z-20">
      <div className="min-w-0">
        <p className="flo-today-kicker hidden sm:block">Venue overview</p>
        <h1 className="mt-0.5 text-2xl font-semibold tracking-tight sm:text-4xl">Today</h1>
        <p className="text-sm text-muted-foreground">{dateLabel}</p>
        {action && <div className="mt-2">{action}</div>}
      </div>
      {openingClockMs !== undefined && (
        <div className="min-w-0 max-w-[10rem] justify-self-end sm:max-w-none">
          <FloBamaOpenStat initialNowMs={openingClockMs} />
        </div>
      )}
    </header>
  );
}
