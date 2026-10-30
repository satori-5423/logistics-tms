import { createInstance } from "i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { describe, expect, it } from "vitest";
import DataTable from "./DataTable.tsx";
import MetricCard from "./MetricCard.tsx";
import Page from "./Page.tsx";

const i18n = createInstance();
void i18n.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  resources: { en: { translation: {} } },
  initAsync: false,
});

describe("loading placeholders", () => {
  it("Page replaces children with a skeleton and marks the region busy", () => {
    const html = renderToStaticMarkup(
      <Page title="Orders" subtitle="All orders" loading>
        <div>table content</div>
      </Page>,
    );
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("MuiSkeleton");
    expect(html).not.toContain("table content");
  });

  it("MetricCard keeps its label but hides the value and hint while loading", () => {
    const html = renderToStaticMarkup(<MetricCard label="Orders" value="42" hint="today" loading />);
    expect(html).toContain("Orders");
    expect(html).toContain("MuiSkeleton");
    expect(html).not.toContain("42");
    expect(html).not.toContain("today");
  });

  it("DataTable shows skeleton rows instead of an empty grid on first load", () => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <DataTable rows={[]} columns={[]} loading />
      </I18nextProvider>,
    );
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("MuiSkeleton");
  });
});
