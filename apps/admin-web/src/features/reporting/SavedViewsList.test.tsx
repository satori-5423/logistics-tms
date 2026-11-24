import { ThemeProvider } from "@mui/material";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { theme } from "@logistics/ui-kit";
import type { SavedView } from "./saved-views.ts";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import SavedViewsList from "./SavedViewsList.tsx";

const views: SavedView[] = [
  { id: "v1", name: "Monthly", tab: "summary", from: "2026-12-01", to: "2026-12-11", groupBy: "customer" },
];

describe("SavedViewsList", () => {
  it("renders saved views with apply and delete actions", () => {
    const html = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { theme },
        createElement(SavedViewsList, {
          views,
          onApply: () => undefined,
          onDelete: () => undefined,
        }),
      ),
    );
    expect(html).toContain("Monthly");
    expect(html).toContain("reporting.applyView");
    expect(html).toContain("reporting.deleteView");
  });

  it("renders the empty state", () => {
    const html = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { theme },
        createElement(SavedViewsList, {
          views: [],
          onApply: () => undefined,
          onDelete: () => undefined,
        }),
      ),
    );
    expect(html).toContain("reporting.savedViewsEmpty");
  });
});
