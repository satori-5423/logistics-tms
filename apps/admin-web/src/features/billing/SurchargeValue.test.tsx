import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { SurchargeRule } from "@logistics/api-client";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: { name?: string }) => (values?.name ? `${key}:${values.name}` : key),
    i18n: { language: "en" },
  }),
}));

import SurchargeValue from "./SurchargeValue.tsx";

function rule(overrides: Partial<SurchargeRule>): SurchargeRule {
  return {
    id: "rule-1",
    customerId: null,
    originCity: null,
    destinationCity: null,
    kind: "FIXED",
    amount: null,
    percentBp: null,
    indexName: null,
    validFrom: null,
    validTo: null,
    note: "",
    active: true,
    createdAt: "2026-12-12T00:00:00.000Z",
    ...overrides,
  };
}

describe("SurchargeValue", () => {
  it("renders fixed amounts", () => {
    const html = renderToStaticMarkup(
      createElement(SurchargeValue, {
        rule: rule({ amount: { amount: 1234, currency: "CNY" } }),
      }),
    );
    expect(html).toContain("12.34");
  });

  it("renders percent and index values", () => {
    expect(
      renderToStaticMarkup(createElement(SurchargeValue, { rule: rule({ kind: "PERCENT", percentBp: 550 }) })),
    ).toContain("5.5%");
    expect(
      renderToStaticMarkup(
        createElement(SurchargeValue, {
          rule: rule({ kind: "PERCENT", indexName: "Fuel" }),
        }),
      ),
    ).toContain("billing.indexValue:Fuel");
  });
});
