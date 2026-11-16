import { ThemeProvider } from "@mui/material";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PrintInvoiceLayout, PrintLabelLayout } from "./PrintLayouts.tsx";
import { theme } from "./theme.ts";

describe("PrintInvoiceLayout", () => {
  it("renders the A4 invoice structure", () => {
    const html = renderToStaticMarkup(
      <ThemeProvider theme={theme}>
        <PrintInvoiceLayout
          id="invoice-test"
          title="Invoice"
          subtitle="INV-2026-000001"
          meta={[
            { label: "Customer", value: "Acme" },
            { label: "Period", value: "Dec 2026" },
            { label: "Status", value: "Issued" },
          ]}
          columns={{ waybill: "Waybill", description: "Description", amount: "Amount" }}
          lines={[
            { id: 1, waybillNo: "WB-1", description: "Freight", amount: "100.00 CNY" },
            { id: 2, description: "Handling", amount: "20.00 CNY" },
          ]}
          totalLabel="Total"
          total="120.00 CNY"
          footer={<span>Payment terms</span>}
        />
      </ThemeProvider>,
    );
    expect(html).toContain("Invoice");
    expect(html).toContain("INV-2026-000001");
    expect(html).toContain("Acme");
    expect(html).toContain("WB-1");
    expect(html).toContain("Freight");
    expect(html).toContain("120.00 CNY");
    expect(html).toContain("Payment terms");
  });

  it("keeps an empty invoice table readable", () => {
    const html = renderToStaticMarkup(
      <ThemeProvider theme={theme}>
        <PrintInvoiceLayout
          id="invoice-empty"
          title="Invoice"
          meta={[]}
          columns={{ waybill: "Waybill", description: "Description", amount: "Amount" }}
          lines={[]}
          totalLabel="Total"
          total="0.00 CNY"
          printStyles={false}
        />
      </ThemeProvider>,
    );
    expect(html).toContain("Description");
    expect(html).toContain("0.00 CNY");
  });
});

describe("PrintLabelLayout", () => {
  it("renders the 100x150 label with parties and barcode slot", () => {
    const html = renderToStaticMarkup(
      <ThemeProvider theme={theme}>
        <PrintLabelLayout
          id="label-test"
          title="Waybill"
          waybillLabel="Waybill no."
          waybillNo="WB-2026-000001"
          barcode={<span>BARCODE</span>}
          sender={{ label: "Sender", name: "Origin Co", address: "Shanghai", contact: "021-1234" }}
          receiver={{ label: "Receiver", name: "Destination Co", address: "Tokyo", contact: "03-1234" }}
          meta={[{ label: "Route", value: "SHA-TYO" }]}
          footer={<span>Handle with care</span>}
        />
      </ThemeProvider>,
    );
    expect(html).toContain("WB-2026-000001");
    expect(html).toContain("BARCODE");
    expect(html).toContain("Origin Co");
    expect(html).toContain("Destination Co");
    expect(html).toContain("SHA-TYO");
    expect(html).toContain("Handle with care");
  });
});
