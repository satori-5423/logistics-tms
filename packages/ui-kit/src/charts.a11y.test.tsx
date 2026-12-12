import { ThemeProvider } from "@mui/material";
import { commonResources } from "@logistics/i18n";
import { createInstance } from "i18next";
import type { ReactElement } from "react";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { describe, expect, it } from "vitest";
import { BarChart, LineChart, PieChart } from "./Charts.tsx";
import { uiKitResources } from "./resources.ts";
import { theme } from "./theme.ts";
import { auditElement, type A11yViolation } from "./testing/a11y.ts";

const i18n = createInstance();
void i18n.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  resources: {
    en: {
      translation: {
        ...(commonResources.en ?? {}),
        ...(uiKitResources.en ?? {}),
      },
    },
  },
  initAsync: false,
});

function withProviders(node: ReactElement): ReactElement {
  return (
    <I18nextProvider i18n={i18n}>
      <ThemeProvider theme={theme}>{node}</ThemeProvider>
    </I18nextProvider>
  );
}

function summarize(violations: A11yViolation[]) {
  return violations.map((violation) => ({
    id: violation.id,
    help: violation.help,
    nodes: violation.nodes.map((node) => node.html),
  }));
}

async function expectAccessible(node: ReactElement): Promise<void> {
  const violations = await auditElement(withProviders(node));
  expect(summarize(violations)).toEqual([]);
}

describe("chart accessibility", () => {
  it("LineChart is accessible with multiple series", async () => {
    await expectAccessible(
      <LineChart
        ariaLabel="Orders and cost trend"
        categories={["Jan", "Feb", "Mar"]}
        series={[
          { label: "Orders", values: [10, 20, 30] },
          { label: "Cost", values: [5, 15, 25] },
        ]}
      />,
    );
  });

  it("BarChart is accessible with positive and negative values", async () => {
    await expectAccessible(
      <BarChart
        ariaLabel="Profit and loss"
        items={[
          { label: "A", value: 10 },
          { label: "B", value: -5 },
          { label: "C", value: 0 },
        ]}
      />,
    );
  });

  it("PieChart is accessible with slices and legend", async () => {
    await expectAccessible(
      <PieChart
        ariaLabel="Revenue share"
        slices={[
          { label: "North", value: 60 },
          { label: "South", value: 40 },
        ]}
      />,
    );
  });

  it("PieChart empty state remains accessible", async () => {
    await expectAccessible(
      <PieChart ariaLabel="Empty revenue share" slices={[{ label: "Zero", value: 0 }]} />,
    );
  });
});
