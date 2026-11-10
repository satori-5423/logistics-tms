import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import type { Invoice } from "@logistics/contracts";
import InvoiceRowActions from "./InvoiceRowActions.tsx";

const invoice = {
  id: "invoice-1",
  invoiceNo: "INV-2026-000001",
} as Invoice;

describe("InvoiceRowActions", () => {
  it("renders compact view and export controls for narrow tables", () => {
    const html = renderToStaticMarkup(
      createElement(InvoiceRowActions, {
        invoice,
        onView: () => undefined,
        onExport: () => undefined,
      }),
    );
    expect(html).toContain('aria-label="billing.view"');
    expect(html).toContain('aria-label="billing.exportCsv"');
  });
});
