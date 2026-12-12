import { createInstance } from "i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { describe, expect, it, vi } from "vitest";
import { BrandingContext } from "../features/branding/BrandingProvider.tsx";
import type { Branding } from "../features/branding/branding.ts";
import PublicTrackPage from "./PublicTrackPage.tsx";

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({}),
}));

vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ isLoading: false, isError: false, data: undefined, error: null }),
}));

vi.mock("../auth.tsx", () => ({
  useAuth: () => ({
    api: {
      tracking: {
        publicGet: vi.fn(),
      },
    },
  }),
}));

const i18n = createInstance();
void i18n.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  resources: {
    en: {
      translation: {
        tracking: {
          title: "Track a shipment",
          subtitle: "Enter a waybill number",
          waybillNo: "Waybill number",
          search: "Track",
        },
      },
    },
  },
  initAsync: false,
});

const branding: Branding = {
  tenantSlug: "acme",
  brandName: "Acme Freight",
  logoUrl: "https://cdn.example.com/logo.svg",
  primaryColor: "#ff6600",
  supportNote: "Support hotline 400-000",
};

function render(value: Branding) {
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <BrandingContext.Provider value={{ branding: value }}>
        <PublicTrackPage />
      </BrandingContext.Provider>
    </I18nextProvider>,
  );
}

describe("PublicTrackPage branding", () => {
  it("shows the tenant brand, logo and support note", () => {
    const html = render(branding);
    expect(html).toContain("Acme Freight");
    expect(html).toContain('src="https://cdn.example.com/logo.svg"');
    expect(html).toContain('alt="Acme Freight"');
    expect(html).toContain("Support hotline 400-000");
    expect(html).toContain("Track a shipment");
  });

  it("hides the support note and unsafe logo", () => {
    const html = render({
      ...branding,
      logoUrl: "//evil.example/logo.svg",
      supportNote: null,
    });
    expect(html).not.toContain("<img");
    expect(html).not.toContain("evil.example");
    expect(html).not.toContain("Support hotline 400-000");
    expect(html).toContain("Acme Freight");
  });
});
