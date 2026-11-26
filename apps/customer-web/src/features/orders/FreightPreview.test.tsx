import { createInstance } from "i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { describe, expect, it } from "vitest";
import type { FreightQuote } from "@logistics/contracts";
import FreightPreview from "./FreightPreview.tsx";

const i18n = createInstance();
void i18n.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  resources: {
    en: {
      translation: {
        orders: {
          form: {
            estimatedFreight: "Estimated freight",
            previewLoading: "Calculating estimate...",
            previewUnavailable: "Price preview unavailable",
            previewMinimumApplied: "Minimum charge applied",
            downloadQuote: "Download quote",
            downloadQuoteLoading: "Preparing...",
            downloadQuoteFailed: "Could not download the quote.",
            previewBasis: { FLAT: "flat rate" },
          },
        },
      },
    },
  },
  initAsync: false,
});

const quote: FreightQuote = {
  rateCardId: null,
  rateRuleId: null,
  basis: "FLAT",
  billableQuantity: 1,
  unitPrice: null,
  computedAmount: { amount: 12345, currency: "CNY" },
  minimumApplied: true,
  amount: { amount: 12345, currency: "CNY" },
};

function render(
  status: "idle" | "loading" | "ready" | "error",
  value: FreightQuote | null,
  overrides: {
    canDownloadQuote?: boolean;
    downloadQuotePending?: boolean;
    downloadQuoteError?: boolean;
  } = {},
): string {
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <FreightPreview
        status={status}
        quote={value}
        canDownloadQuote={overrides.canDownloadQuote ?? true}
        downloadQuotePending={overrides.downloadQuotePending ?? false}
        downloadQuoteError={overrides.downloadQuoteError ?? false}
        onDownloadQuote={() => undefined}
      />
    </I18nextProvider>,
  );
}

describe("FreightPreview", () => {
  it("announces a settled amount through the labelled live region", () => {
    const html = render("ready", quote);
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('aria-labelledby="order-freight-preview-label"');
    expect(html).toContain('id="order-freight-preview-label"');
    expect(html).toContain("CN\u00a5123.45");
    expect(html).toContain("Minimum charge applied");
  });

  it("keeps the debounce loading text out of the live region", () => {
    const html = render("loading", null);
    expect(html).toContain("Calculating estimate...");
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toContain("CN\u00a5123.45");
  });

  it("offers the quote download and reflects its state", () => {
    const ready = render("ready", quote);
    expect(ready).toContain("Download quote");
    expect(render("ready", quote, { canDownloadQuote: false })).toContain('disabled=""');
    expect(render("ready", quote, { downloadQuotePending: true })).toContain("Preparing...");
    expect(render("ready", quote, { downloadQuoteError: true })).toContain(
      "Could not download the quote.",
    );
  });

  it("keeps the failure message readable inside the live region", () => {
    const html = render("error", null);
    expect(html).toContain("Price preview unavailable");
    expect(html).toContain('role="status"');
  });
});
