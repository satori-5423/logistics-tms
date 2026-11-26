import type { Carrier } from "@logistics/contracts";
import type { CarrierScorecard } from "../transport/scorecard.ts";

export interface CarrierScorecardResult {
  data?: CarrierScorecard | undefined;
  isError: boolean;
}

export interface CarrierScorecardRow {
  carrier: Carrier;
  scorecard: CarrierScorecard | null;
  failed: boolean;
}

/**
 * Aligns the per-carrier scorecard query results with the carrier list so the
 * table keeps a stable row for every active carrier, including failed loads.
 */
export function buildCarrierScorecardRows(
  carriers: readonly Carrier[],
  results: readonly CarrierScorecardResult[],
): CarrierScorecardRow[] {
  return carriers.map((carrier, index) => {
    const result = results[index];
    return {
      carrier,
      scorecard: result?.data ?? null,
      failed: result?.isError ?? false,
    };
  });
}

/** Active carriers are the only rows shown in the report. */
export function activeCarriers(carriers: readonly Carrier[]): Carrier[] {
  return carriers.filter((carrier) => carrier.active);
}

export function countFailedScorecards(results: readonly CarrierScorecardResult[]): number {
  return results.filter((result) => result.isError).length;
}
