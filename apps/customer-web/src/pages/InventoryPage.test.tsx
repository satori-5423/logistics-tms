import { createInstance } from "i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { describe, expect, it, vi } from "vitest";
import inventoryEn from "../features/inventory/i18n/en.json";
import InventoryPage from "./InventoryPage.tsx";

const mocks = vi.hoisted(() => ({
  stock: vi.fn(),
  queryOptions: null as
    | { queryKey?: readonly unknown[]; queryFn?: () => Promise<unknown>; retry?: boolean }
    | null,
  result: { isLoading: false, isError: false, data: { items: [] }, error: null } as {
    isLoading: boolean;
    isError: boolean;
    data?: { items: Array<Record<string, unknown>> };
    error?: unknown;
  },
}));

vi.mock("../auth.tsx", () => ({
  useAuth: () => ({ api: { customer: { stock: mocks.stock } } }),
}));

vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: unknown) => {
    mocks.queryOptions = options as typeof mocks.queryOptions;
    return mocks.result;
  },
}));

vi.mock("@tanstack/react-router", async () => {
  const { createElement } = await import("react");
  return {
    Link: (props: { to?: string; children?: unknown }) =>
      createElement("a", { href: props.to }, props.children as never),
  };
});

const i18n = createInstance();
void i18n.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  resources: {
    en: {
      translation: {
        ...inventoryEn,
        common: { loading: "Loading...", error: "Error" },
        errors: { conflict: "This value is already in use." },
      },
    },
  },
  initAsync: false,
});

function render() {
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <InventoryPage />
    </I18nextProvider>,
  );
}

describe("InventoryPage", () => {
  it("loads customer stock and renders the list", () => {
    mocks.result = {
      isLoading: false,
      isError: false,
      data: {
        items: [
          {
            orderId: "order-1",
            itemId: "item-1",
            itemName: "Steel coil",
            warehouseId: "wh-1",
            batch: "B-1",
            allocatedQuantity: 5,
          },
        ],
      },
      error: null,
    };
    const html = render();
    expect(html).toContain("Inventory");
    expect(html).toContain("Stock allocated to your orders");
    expect(html).toContain("Steel coil");
    expect(html).toContain("Allocated quantity: 5");
    expect(mocks.queryOptions?.queryKey).toEqual(["customer", "stock"]);
    expect(mocks.queryOptions?.retry).toBe(false);
    void mocks.queryOptions?.queryFn?.();
    expect(mocks.stock).toHaveBeenCalledTimes(1);
  });

  it("passes loading and error states to the list", () => {
    mocks.result = { isLoading: true, isError: false, data: undefined, error: null };
    expect(render()).toContain("Loading...");
    mocks.result = {
      isLoading: false,
      isError: true,
      data: undefined,
      error: new Error("boom"),
    };
    expect(render()).toContain("Error:");
  });
});
