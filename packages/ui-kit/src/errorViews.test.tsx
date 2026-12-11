import { ThemeProvider } from "@mui/material";
import { createInstance } from "i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { describe, expect, it, vi } from "vitest";
import { NotFoundView, ServerErrorView } from "./ErrorViews.tsx";
import { uiKitResources } from "./resources.ts";
import { theme } from "./theme.ts";

const resources = Object.fromEntries(
  Object.entries(uiKitResources).map(([language, bundle]) => [language, { translation: bundle }]),
);
const i18n = createInstance();
void i18n.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  resources,
  initAsync: false,
});

describe("error views", () => {
  it("renders a localized 404 with a home action", () => {
    const onHome = vi.fn();
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <ThemeProvider theme={theme}>
          <NotFoundView onHome={onHome} />
        </ThemeProvider>
      </I18nextProvider>,
    );
    expect(html).toContain("404");
    expect(html).toContain("Page not found");
    expect(html).toContain("Back to dashboard");
  });

  it("renders a localized 500 with a retry action", () => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <ThemeProvider theme={theme}>
          <ServerErrorView onRetry={() => undefined} />
        </ThemeProvider>
      </I18nextProvider>,
    );
    expect(html).toContain("500");
    expect(html).toContain("Something went wrong");
    expect(html).toContain("Try again");
  });
});
