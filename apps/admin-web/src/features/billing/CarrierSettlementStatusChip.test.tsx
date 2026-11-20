import { ThemeProvider } from "@mui/material";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { theme } from "@logistics/ui-kit";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import CarrierSettlementStatusChip from "./CarrierSettlementStatusChip.tsx";

describe("CarrierSettlementStatusChip", () => {
  it("renders the localized settlement status", () => {
    const html = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { theme },
        createElement(CarrierSettlementStatusChip, { status: "DISPUTED" }),
      ),
    );
    expect(html).toContain("billing.settlementStatus.DISPUTED");
  });
});
