import { createInstance } from "i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { describe, expect, it, vi } from "vitest";
import { ApiError, type ApiErrorBody, type CustomerStockItem } from "@logistics/api-client";
import en from "./i18n/en.json";
import ja from "./i18n/ja.json";
import zhCN from "./i18n/zh-CN.json";
import errorsEn from "../errors/i18n/en.json";
import errorsJa from "../errors/i18n/ja.json";
import errorsZhCN from "../errors/i18n/zh-CN.json";
import InventoryList from "./InventoryList.tsx";

vi.mock("@tanstack/react-router", async () => {
  const { createElement } = await import("react");
  return {
    Link: (props: {
      to?: string;
      params?: Record<string, string>;
      title?: string;
      children?: unknown;
    }) => {
      const href = (props.to ?? "").replace(
        "$orderId",
        encodeURIComponent(props.params?.orderId ?? ""),
      );
      return createElement("a", { href, title: props.title }, props.children as never);
    },
  };
});

type Locale = "en" | "zh-CN" | "ja";

const catalogs = {
  en: { ...en, ...errorsEn },
  "zh-CN": { ...zhCN, ...errorsZhCN },
  ja: { ...ja, ...errorsJa },
};

function createTranslator(locale: Locale) {
  const instance = createInstance();
  void instance.use(initReactI18next).init({
    lng: locale,
    fallbackLng: "en",
    resources: {
      [locale]: {
        translation: {
          ...catalogs[locale],
          common: { loading: "Loading...", error: "Error" },
        },
      },
    },
    initAsync: false,
  });
  return instance;
}

const item: CustomerStockItem = {
  orderId: "order-1234567890123",
  itemId: "item-1",
  itemName: "Steel coil",
  warehouseId: "11111111-2222-3333-4444-555555555555",
  batch: "B-2026-01",
  allocatedQuantity: 42,
};

function render(
  locale: Locale,
  state: { items?: CustomerStockItem[]; loading?: boolean; error?: unknown } = {},
): string {
  return renderToStaticMarkup(
    <I18nextProvider i18n={createTranslator(locale)}>
      <InventoryList
        items={state.items ?? []}
        loading={state.loading ?? false}
        error={state.error ?? null}
      />
    </I18nextProvider>,
  );
}

function apiError(status: number, code: string): ApiError {
  const body: ApiErrorBody = { error: { code, message: "server text" } };
  return new ApiError(status, body);
}

describe("InventoryList", () => {
  it("shows a loading state", () => {
    const html = render("en", { loading: true });
    expect(html).toContain("Loading...");
    expect(html).not.toContain(catalogs.en.inventory.empty);
    expect(html).not.toContain("Steel coil");
  });

  it("shows the empty state in all three languages", () => {
    expect(render("en")).toContain(catalogs.en.inventory.empty);
    expect(render("zh-CN")).toContain(catalogs["zh-CN"].inventory.empty);
    expect(render("ja")).toContain(catalogs.ja.inventory.empty);
  });

  it("lists item, warehouse, batch, quantity and order link in all three languages", () => {
    const enHtml = render("en", { items: [item] });
    expect(enHtml).toContain("Steel coil");
    expect(enHtml).toContain(`${catalogs.en.inventory.warehouse}: 11111111-222...`);
    expect(enHtml).toContain(`${catalogs.en.inventory.batch}: B-2026-01`);
    expect(enHtml).toContain(`${catalogs.en.inventory.allocatedQuantity}: 42`);
    expect(enHtml).toContain("Order order-123456...");
    expect(enHtml).toContain('href="/orders/order-1234567890123"');

    const zh = catalogs["zh-CN"].inventory;
    const zhHtml = render("zh-CN", { items: [item] });
    expect(zhHtml).toContain("Steel coil");
    expect(zhHtml).toContain(`${zh.warehouse}: 11111111-222...`);
    expect(zhHtml).toContain(`${zh.batch}: B-2026-01`);
    expect(zhHtml).toContain(`${zh.allocatedQuantity}: 42`);
    expect(zhHtml).toContain("order-123456...");

    const ja = catalogs.ja.inventory;
    const jaHtml = render("ja", { items: [item] });
    expect(jaHtml).toContain("Steel coil");
    expect(jaHtml).toContain(`${ja.warehouse}: 11111111-222...`);
    expect(jaHtml).toContain(`${ja.batch}: B-2026-01`);
    expect(jaHtml).toContain(`${ja.allocatedQuantity}: 42`);
    expect(jaHtml).toContain("order-123456...");
  });

  it("falls back to the item id and dash batch when fields are missing", () => {
    const html = render("en", {
      items: [
        {
          ...item,
          itemId: "ITEM-RAW-1",
          itemName: null,
          warehouseId: "wh-1",
          batch: "",
          allocatedQuantity: 0,
        },
      ],
    });
    expect(html).toContain("ITEM-RAW-1");
    expect(html).toContain(`${catalogs.en.inventory.warehouse}: wh-1`);
    expect(html).toContain(`${catalogs.en.inventory.batch}: -`);
    expect(html).toContain(`${catalogs.en.inventory.allocatedQuantity}: 0`);
  });

  it("renders API errors through ErrorBlock", () => {
    const conflict = render("en", { error: apiError(409, "CONFLICT") });
    expect(conflict).toContain("This value is already in use.");
    expect(conflict).not.toContain("server text");
    const unauthorized = render("en", { error: apiError(401, "UNAUTHORIZED") });
    expect(unauthorized).toContain("Your session has expired. Please sign in again.");
    expect(unauthorized).not.toContain("server text");
  });
});
