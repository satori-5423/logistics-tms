import { ThemeProvider } from "@mui/material";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { theme } from "@logistics/ui-kit";
import type { Carrier } from "@logistics/contracts";
import type { CarrierScorecard } from "../transport/scorecard.ts";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: { hours?: string; count?: number }) =>
      values?.hours ? `${key}:${values.hours}` : values?.count ? `${key}:${values.count}` : key,
    i18n: { language: "en" },
  }),
}));

import CarrierScorecardsTable from "./CarrierScorecardsTable.tsx";
import type { CarrierScorecardRow } from "./carrier-scorecards.ts";

const carrier = (id: string): Carrier => ({
  id,
  code: `CAR-${id}`,
  name: `Carrier ${id}`,
  serviceLevel: "standard",
  active: true,
});

const scorecard = (overrides: Partial<CarrierScorecard> = {}): CarrierScorecard => ({
  carrierId: "1",
  from: "2026-12-01",
  to: "2026-12-31",
  totalWaybills: 12,
  deliveredWaybills: 10,
  exceptionWaybills: 2,
  measuredDeliveries: 10,
  averageTransitHours: 12.34,
  contractNo: "C-1",
  contractValidTo: "2027-01-31",
  contractActive: true,
  ...overrides,
});

const rows: CarrierScorecardRow[] = [
  { carrier: carrier("1"), scorecard: scorecard(), failed: false },
  {
    carrier: carrier("2"),
    scorecard: scorecard({ contractNo: null, contractActive: false, averageTransitHours: null }),
    failed: false,
  },
  { carrier: carrier("3"), scorecard: null, failed: true },
];

describe("CarrierScorecardsTable", () => {
  it("renders carrier metrics, transit hours and contract state", () => {
    const html = renderToStaticMarkup(
      createElement(ThemeProvider, { theme }, createElement(CarrierScorecardsTable, { rows })),
    );

    expect(html).toContain("Carrier 1");
    expect(html).toContain("CAR-1");
    expect(html).toContain("12");
    expect(html).toContain("C-1");
    expect(html).toContain("reporting.carrierScorecardHours:12.3");
    expect(html).toContain("reporting.contractActive");
    expect(html).toContain("reporting.contractNone");
    expect(html).toContain("reporting.carrierScorecardUnavailable");
  });

  it("keeps a row for a failed scorecard load", () => {
    const html = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { theme },
        createElement(CarrierScorecardsTable, { rows: [rows[2]!] }),
      ),
    );

    expect(html).toContain("Carrier 3");
    expect(html).toContain("reporting.carrierScorecardUnavailable");
    expect(html).not.toContain("reporting.contractActive");
  });
});
