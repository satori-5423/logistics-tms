import { createInstance } from "i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { describe, expect, it } from "vitest";
import { BrandingContext } from "../features/branding/BrandingProvider.tsx";
import type { Branding } from "../features/branding/branding.ts";
import AuthFrame from "./AuthFrame.tsx";

const i18n = createInstance();
void i18n.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  resources: { en: { translation: { common: { language: "Language" } } } },
  initAsync: false,
});

const base: Branding = {
  tenantSlug: "acme",
  brandName: "Acme Freight",
  logoUrl: "https://cdn.example.com/logo.svg",
  primaryColor: "#ff6600",
  supportNote: "Call 400-000 for help",
};

function render(branding: Branding) {
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <BrandingContext.Provider value={{ branding }}>
        <AuthFrame title="Sign in" subtitle="Welcome back">
          <form />
        </AuthFrame>
      </BrandingContext.Provider>
    </I18nextProvider>,
  );
}

describe("AuthFrame branding", () => {
  it("shows logo, brand name, page copy and support note", () => {
    const html = render(base);
    expect(html).toContain('alt="Acme Freight"');
    expect(html).toContain('src="https://cdn.example.com/logo.svg"');
    expect(html).toContain("Acme Freight");
    expect(html).toContain("Sign in");
    expect(html).toContain("Welcome back");
    expect(html).toContain("Call 400-000 for help");
  });

  it("hides the support note and logo when absent or unsafe", () => {
    const html = render({
      ...base,
      logoUrl: "javascript:alert(1)",
      supportNote: null,
    });
    expect(html).not.toContain("<img");
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("Call 400-000 for help");
    expect(html).toContain("Acme Freight");
  });
});
