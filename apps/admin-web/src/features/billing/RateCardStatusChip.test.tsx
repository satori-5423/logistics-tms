import { ThemeProvider } from "@mui/material";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { theme } from "@logistics/ui-kit";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import RateCardStatusChip from "./RateCardStatusChip.tsx";

describe("RateCardStatusChip", () => {
  it("renders the localized rate card status", () => {
    const html = renderToStaticMarkup(
      createElement(ThemeProvider, { theme }, createElement(RateCardStatusChip, { status: "ACTIVE" })),
    );
    expect(html).toContain("billing.rateCardStatus.ACTIVE");
  });
});
