import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { PutawaySuggestion } from "@logistics/api-client";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));

vi.mock("@mui/material", async () => {
  const { createElement: h } = await import("react");
  type Props = { children?: Parameters<typeof h>[2]; label?: string };
  const withTag = (tag: string) => (props: Props) => h(tag, null, props.children);
  return {
    Chip: (props: Props) => h("span", null, props.label as never),
    Stack: withTag("div"),
    Table: withTag("table"),
    TableBody: withTag("tbody"),
    TableCell: withTag("td"),
    TableHead: withTag("thead"),
    TableRow: withTag("tr"),
    Typography: withTag("span"),
  };
});

import { SuggestionsTable } from "./FindLocationDialog.tsx";

const suggestion = (overrides: Partial<PutawaySuggestion>): PutawaySuggestion => ({
  locationId: "l1",
  code: "A-01",
  name: "Aisle A",
  zone: "COLD",
  capacity: 100,
  currentUnits: 20,
  remainingCapacity: 80,
  zoneMatch: true,
  score: 1_000_080,
  ...overrides,
});

describe("SuggestionsTable", () => {
  it("lists ranked suggestions with zone match, capacity and score", () => {
    const html = renderToStaticMarkup(
      createElement(SuggestionsTable, {
        items: [
          suggestion({}),
          suggestion({
            locationId: "l2",
            code: "B-02",
            name: "Aisle B",
            zone: "DRY",
            capacity: null,
            remainingCapacity: null,
            zoneMatch: false,
            score: 0,
          }),
        ],
      }),
    );
    expect(html).toContain(">1<");
    expect(html).toContain(">2<");
    expect(html).toContain("A-01");
    expect(html).toContain("Aisle B");
    expect(html).toContain("warehouse.putaway.match");
    expect(html).toContain("warehouse.putaway.noMatch");
    expect(html).toContain("100");
    expect(html).toContain("80");
    expect(html).toContain("warehouse.locations.unlimited");
    expect(html).toContain("1000080");
  });
});
