"use server";

import { canReadBookingAction } from "@/lib/auth/booking-access";
import { analyzeBandFit, type BandFitAnalysisResult } from "@/lib/booking/analyze-band";
import { getOpenAiConfig } from "@/lib/env";
import { loadBookingDetail } from "@/lib/ghl/booking";

export async function analyzeBookingRecordAction(recordId: unknown): Promise<BandFitAnalysisResult> {
  if (!(await canReadBookingAction())) {
    return { configured: true, analysis: null, error: "Booking access is required." };
  }
  if (typeof recordId !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(recordId)) {
    return { configured: true, analysis: null, error: "Invalid band submission." };
  }
  const config = getOpenAiConfig();
  if (!config) return { configured: false };
  // Analysis does not use names/emails from linked contacts, so do not fetch them again.
  const result = await loadBookingDetail("band_submission", recordId, undefined, { resolveContact: false });
  if (!result.configured || !result.record) {
    return { configured: true, analysis: null, error: result.configured ? result.error : "GoHighLevel is not connected." };
  }
  if (result.record.id !== recordId) {
    return { configured: true, analysis: null, error: "GoHighLevel did not return the requested submission." };
  }
  return analyzeBandFit(result.record, { config });
}
