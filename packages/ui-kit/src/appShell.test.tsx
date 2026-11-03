import { ThemeProvider } from "@mui/material";
import { createInstance } from "i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { describe, expect, it } from "vitest";
import AppShell from "./AppShell.tsx";
import { theme } from "./theme.ts";

const i18n = createInstance();
void i18n.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  resources: { en: { translation: {} } },
  initAsync: false,
});

describe("AppShell keyboard affordances", () => {
  it("renders a skip link and a focusable main target when a label is provided", () => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <ThemeProvider theme={theme}>
          <AppShell
            brand="TMS"
            navItems={[]}
            activePath="/"
            onNavigate={() => undefined}
            userName="operator"
            logoutLabel="Sign out"
            menuLabel="Open navigation"
            skipToContentLabel="Skip to main content"
            onLogout={() => undefined}
          >
            <div>content</div>
          </AppShell>
        </ThemeProvider>
      </I18nextProvider>,
    );
    expect(html).toContain('href="#main-content"');
    expect(html).toContain('id="main-content"');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain("Skip to main content");
  });
});
