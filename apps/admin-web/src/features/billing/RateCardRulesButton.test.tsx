import { ThemeProvider } from "@mui/material";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { theme } from "@logistics/ui-kit";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import RateCardRulesButton from "./RateCardRulesButton.tsx";

describe("RateCardRulesButton", () => {
  it("renders an explicit rules entry", () => {
    const html = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { theme },
        createElement(RateCardRulesButton, { onOpen: () => undefined }),
      ),
    );
    expect(html).toContain("billing.openRules");
  });
});
