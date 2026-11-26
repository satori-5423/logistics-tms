import { describe, expect, it } from "vitest";
import type { Carrier } from "@logistics/contracts";
import {
  activeCarriers,
  buildCarrierScorecardRows,
  countFailedScorecards,
} from "./carrier-scorecards.ts";

const carrier = (id: string, active: boolean): Carrier => ({
  id,
  code: `CAR-${id}`,
  name: `Carrier ${id}`,
  serviceLevel: "standard",
  active,
});

const scorecard = {
  carrierId: "1",
  from: "2026-12-01",
  to: "2026-12-31",
  totalWaybills: 4,
  deliveredWaybills: 3,
  exceptionWaybills: 1,
  measuredDeliveries: 3,
  averageTransitHours: 12.5,
  contractNo: "C-1",
  contractValidTo: "2027-01-31",
  contractActive: true,
};

describe("activeCarriers", () => {
  it("keeps only active carriers", () => {
    expect(activeCarriers([carrier("1", true), carrier("2", false)])).toHaveLength(1);
  });
});

describe("buildCarrierScorecardRows", () => {
  it("aligns results with carriers and marks failed loads", () => {
    const rows = buildCarrierScorecardRows(
      [carrier("1", true), carrier("2", true)],
      [{ data: scorecard, isError: false }, { data: undefined, isError: true }],
    );

    expect(rows[0]?.scorecard).toEqual(scorecard);
    expect(rows[0]?.failed).toBe(false);
    expect(rows[1]?.scorecard).toBeNull();
    expect(rows[1]?.failed).toBe(true);
  });

  it("tolerates a pending result without data", () => {
    const rows = buildCarrierScorecardRows([carrier("1", true)], [{ isError: false }]);
    expect(rows[0]?.scorecard).toBeNull();
    expect(rows[0]?.failed).toBe(false);
  });
});

describe("countFailedScorecards", () => {
  it("counts only errored scorecards", () => {
    expect(
      countFailedScorecards([
        { data: undefined, isError: true },
        { isError: false },
        { data: undefined, isError: true },
      ]),
    ).toBe(2);
  });
});
