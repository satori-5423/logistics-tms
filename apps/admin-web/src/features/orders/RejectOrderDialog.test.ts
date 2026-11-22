import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key}|${JSON.stringify(options)}` : key,
  }),
}));

vi.mock("./ApiErrorAlert.tsx", () => ({
  default: () => createElement("span", null, "api-error"),
}));

vi.mock("@mui/material", async () => {
  const { createElement: h, forwardRef } = await import("react");
  type Props = {
    children?: Parameters<typeof h>[2];
    label?: string;
    helperText?: string;
    onClick?: () => void;
    disabled?: boolean;
    open?: boolean;
  };
  const withTag = (tag: string) => (props: Props) => h(tag, null, props.children);
  const Dialog = (props: Props) => (props.open ? h("div", { role: "dialog" }, props.children) : null);
  const Button = forwardRef((props: Props, _ref) =>
    h("button", { onClick: props.onClick, disabled: props.disabled }, props.children),
  );
  Button.displayName = "Button";
  const TextField = (props: Props) =>
    h(
      "label",
      null,
      props.label as never,
      h("textarea", { readOnly: true }),
      h("span", null, props.helperText as never),
    );
  return {
    Button,
    Dialog,
    DialogActions: withTag("div"),
    DialogContent: withTag("div"),
    DialogTitle: withTag("h2"),
    Stack: withTag("div"),
    TextField,
    Typography: withTag("span"),
  };
});

import RejectOrderDialog from "./RejectOrderDialog.tsx";

describe("RejectOrderDialog", () => {
  it("stays closed without a target", () => {
    const html = renderToStaticMarkup(
      createElement(RejectOrderDialog, {
        target: null,
        pending: false,
        error: null,
        onClose: () => undefined,
        onConfirm: () => undefined,
      }),
    );
    expect(html).toBe("");
  });

  it("names the order and explains the optional reason", () => {
    const html = renderToStaticMarkup(
      createElement(RejectOrderDialog, {
        target: { id: "o1", reference: "SO-2026-000001" },
        pending: false,
        error: null,
        onClose: () => undefined,
        onConfirm: () => undefined,
      }),
    );
    expect(html).toContain("orders.rejectTitle");
    expect(html).toContain("SO-2026-000001");
    expect(html).toContain("orders.rejectReasonHint");
    expect(html).toContain("500");
    expect(html).toContain("orders.rejectSubmit");
  });

  it("blocks the submit button while the request is pending", () => {
    const html = renderToStaticMarkup(
      createElement(RejectOrderDialog, {
        target: { id: "o1", reference: "SO-2026-000001" },
        pending: true,
        error: null,
        onClose: () => undefined,
        onConfirm: () => undefined,
      }),
    );
    expect(html).toMatch(/<button disabled="">orders\.rejectSubmit/);
  });

  it("shows the API error inside the dialog", () => {
    const html = renderToStaticMarkup(
      createElement(RejectOrderDialog, {
        target: { id: "o1", reference: "SO-2026-000001" },
        pending: false,
        error: new Error("conflict"),
        onClose: () => undefined,
        onConfirm: () => undefined,
      }),
    );
    expect(html).toContain("api-error");
  });
});
