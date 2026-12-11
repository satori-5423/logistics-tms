import { ThemeProvider } from "@mui/material";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ToastPresenter, enqueueToast, type ToastItem } from "./Toast.tsx";
import { theme } from "./theme.ts";

function toast(overrides: Partial<ToastItem> = {}): ToastItem {
  return { id: 1, message: "Saved", severity: "success", ...overrides };
}

describe("enqueueToast", () => {
  it("appends a toast", () => {
    expect(enqueueToast([], toast())).toEqual([expect.objectContaining({ message: "Saved" })]);
  });

  it("drops the oldest toast beyond the limit", () => {
    const queue = [toast({ id: 1 }), toast({ id: 2 }), toast({ id: 3 })];
    const result = enqueueToast(queue, toast({ id: 4 }), 3);
    expect(result.map((item) => item.id)).toEqual([2, 3, 4]);
  });

  it("always keeps at least one slot", () => {
    const result = enqueueToast([toast({ id: 1 })], toast({ id: 2 }), 0);
    expect(result.map((item) => item.id)).toEqual([2]);
  });
});

describe("ToastPresenter", () => {
  it("renders a success message as a status with an accessible close label", () => {
    const html = renderToStaticMarkup(
      <ThemeProvider theme={theme}>
        <ToastPresenter toast={toast()} closeLabel="Dismiss" onClose={() => undefined} />
      </ThemeProvider>,
    );
    expect(html).toContain('role="status"');
    expect(html).toContain("Saved");
    expect(html).toContain('aria-label="Dismiss"');
  });

  it("renders error toasts as alerts", () => {
    const html = renderToStaticMarkup(
      <ThemeProvider theme={theme}>
        <ToastPresenter
          toast={toast({ message: "Failed", severity: "error" })}
          closeLabel="Dismiss"
          onClose={() => undefined}
        />
      </ThemeProvider>,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain("Failed");
  });

  it("renders an optional action label", () => {
    const html = renderToStaticMarkup(
      <ThemeProvider theme={theme}>
        <ToastPresenter
          toast={toast({ action: { label: "Undo", onClick: () => undefined } })}
          closeLabel="Dismiss"
          onClose={() => undefined}
        />
      </ThemeProvider>,
    );
    expect(html).toContain("Undo");
  });

  it("renders nothing without a toast", () => {
    const html = renderToStaticMarkup(
      <ThemeProvider theme={theme}>
        <ToastPresenter toast={null} closeLabel="Dismiss" onClose={() => undefined} />
      </ThemeProvider>,
    );
    expect(html).toBe("");
  });
});
