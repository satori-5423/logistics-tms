import { describe, expect, it } from "vitest";
import { uiKitText } from "./resources.ts";

describe("uiKitText", () => {
  it("reads dotted keys from the active locale", () => {
    expect(uiKitText("en", "dataGrid.rowsPerPage")).toBe("Rows per page");
    expect(uiKitText("zh-CN", "dataGrid.pagination.next")).toBe("下一页");
    expect(uiKitText("ja", "dataGrid.pagination.next")).toBe("次のページ");
  });

  it("falls back to English for unknown locales", () => {
    expect(uiKitText("fr", "dataGrid.rowsPerPage")).toBe("Rows per page");
  });

  it("returns undefined for missing or non-string keys", () => {
    expect(uiKitText("en", "dataGrid.missing")).toBeUndefined();
    expect(uiKitText("en", "dataGrid.pagination")).toBeUndefined();
  });

  it("localizes the pagination summary in every supported language", () => {
    expect(uiKitText("en", "dataGrid.displayedRows")).toContain("{{from}}");
    expect(uiKitText("zh-CN", "dataGrid.displayedRows")).toContain("共");
    expect(uiKitText("ja", "dataGrid.displayedRows")).toContain("件");
  });
});
