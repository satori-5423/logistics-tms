import { createInstance } from "i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { describe, expect, it } from "vitest";
import type { WarehouseSourcingItem } from "@logistics/api-client";
import type { Warehouse } from "@logistics/contracts";
import SourcingSuggestions from "./SourcingSuggestions.tsx";

const i18n = createInstance();
void i18n.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  resources: {
    en: {
      translation: {
        orders: {
          form: {
            suggestedWarehouses: "Suggested warehouses",
            sourcingLoading: "Checking availability...",
            sourcingUnavailable: "Availability check unavailable",
            noSuggestions: "No warehouse suggestions yet",
            noAvailableWarehouse:
              "Insufficient stock: no warehouse can fully cover this order. Closest options are shown.",
            warehouseAvailable: "Available",
            warehouseShortage: "Insufficient stock",
            useWarehouse: "Use",
            selected: "Selected",
          },
        },
      },
    },
  },
  initAsync: false,
});

function warehouse(id: string, name: string): Warehouse {
  return {
    id,
    code: id.toUpperCase(),
    name,
    city: "Shanghai",
    address: null,
    active: true,
    createdAt: "2026-12-12T00:00:00.000Z",
  };
}

const available = {
  warehouse: warehouse("alpha", "Alpha DC"),
  available: true,
  shortages: [],
} as WarehouseSourcingItem;

// Even if a stale payload still carried shortage details, the UI must not show them.
const short = {
  warehouse: warehouse("beta", "Beta DC"),
  available: false,
  shortages: [
    { itemId: "item-1", requested: 5, available: 2 },
    { itemId: "item-2", requested: 3, available: 0 },
  ],
} as WarehouseSourcingItem;

function render(
  status: "idle" | "loading" | "ready" | "error",
  items: WarehouseSourcingItem[],
  selectedWarehouseId = "",
): string {
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <SourcingSuggestions
        status={status}
        items={items}
        selectedWarehouseId={selectedWarehouseId}
        onUse={() => undefined}
      />
    </I18nextProvider>,
  );
}

describe("SourcingSuggestions", () => {
  it("lists warehouse availability without leaking shortage quantities", () => {
    const html = render("ready", [available, short]);
    expect(html).toContain("Alpha DC");
    expect(html).toContain("Available");
    expect(html).toContain("Beta DC");
    expect(html).toContain("Insufficient stock");
    expect(html).toContain("Use");
    expect(html).not.toContain("units short");
    expect(html).not.toContain("shortageSummary");
  });

  it("shows the generic insufficient stock hint when no warehouse can fully cover the order", () => {
    const html = render("ready", [short]);
    expect(html).toContain("Insufficient stock: no warehouse can fully cover this order");
  });

  it("marks the selected warehouse and limits suggestions to three", () => {
    const selected = render("ready", [available], "alpha");
    expect(selected).toContain("Selected");
    const many = render(
      "ready",
      [
        available,
        short,
        { ...available, warehouse: warehouse("gamma", "Gamma DC") },
        { ...available, warehouse: warehouse("delta", "Delta DC") },
      ],
    );
    expect(many).toContain("Alpha DC");
    expect(many).toContain("Beta DC");
    expect(many).toContain("Gamma DC");
    expect(many).not.toContain("Delta DC");
  });

  it("shows loading, error and empty states", () => {
    expect(render("loading", [])).toContain("Checking availability...");
    expect(render("error", [])).toContain("Availability check unavailable");
    expect(render("ready", [])).toContain("No warehouse suggestions yet");
  });
});
