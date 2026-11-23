import { ThemeProvider } from "@mui/material";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { theme } from "@logistics/ui-kit";
import type { RateCard } from "@logistics/contracts";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import RateCardsTable from "./RateCardsTable.tsx";

const card = {
  id: "card-1",
  name: "QA Rate",
  customerId: null,
  active: true,
  version: 2,
  status: "ACTIVE",
  effectiveFrom: null,
  effectiveTo: null,
  createdAt: "2026-12-12T00:00:00.000Z",
} as RateCard;

describe("RateCardsTable", () => {
  it("uses table semantics and exposes a keyboard rules entry", () => {
    const html = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { theme },
        createElement(RateCardsTable, {
          cards: [card],
          customerName: () => "All customers",
          canWrite: true,
          busy: false,
          onOpen: () => undefined,
          onAction: () => undefined,
        }),
      ),
    );
    expect(html).toContain("<table");
    expect(html).toContain('aria-label="billing.tabs.rateCards"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain("billing.rateRules");
  });
});
