"use client";

import { useState, useTransition } from "react";
import { analyzeBookingRecordAction } from "@/actions/booking-fit";
import { BandFitAnalysisPanel } from "@/components/booking/band-fit-analysis-panel";
import { Button } from "@/components/ui/button";
import type { BandFitAnalysisResult } from "@/lib/booking/analyze-band";

export function BandFitOnDemand({ recordId }: { recordId: string }) {
  const [result, setResult] = useState<BandFitAnalysisResult | null>(null);
  const [pending, startTransition] = useTransition();
  function run() {
    startTransition(async () => {
      try {
        setResult(await analyzeBookingRecordAction(recordId));
      } catch {
        setResult({ configured: true, analysis: null, error: "Could not generate analysis. Please try again." });
      }
    });
  }

  return (
    <div className="space-y-3" aria-busy={pending}>
      {result ? <BandFitAnalysisPanel result={result} /> : null}
      {!result || (result.configured && !result.analysis) ? (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4">
          <p className="text-sm text-muted-foreground" role="status">
            {pending ? "Analyzing this submission…" : "Get an advisory booking fit summary when you need it."}
          </p>
          <Button type="button" variant="outline" disabled={pending} onClick={run}>
            {pending ? "Analyzing…" : result ? "Try analysis again" : "Analyze booking fit"}
          </Button>
        </section>
      ) : null}
    </div>
  );
}
