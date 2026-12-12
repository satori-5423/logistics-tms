import { ThemeProvider } from "@mui/material";
import { createI18n, mergeLocaleBundles } from "@logistics/i18n";
import { theme, uiKitResources } from "@logistics/ui-kit";
import { auditElement, mountForA11y, type A11yViolation } from "@logistics/ui-kit/testing";
import type { ReactNode } from "react";
import { act } from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../auth.tsx";
import LoginPage, {
  AcceptInvitePage,
  ForgotPasswordPage,
  ResetPasswordPage,
} from "./LoginPage.tsx";

vi.mock("@tanstack/react-router", async () => {
  const React = await import("react");
  type LinkProps = {
    to?: string;
    href?: string;
    className?: string;
    children?: ReactNode;
  };
  const Link = ({ to, href, className, children }: LinkProps) =>
    React.createElement("a", { className, href: to ?? href ?? "#" }, children);
  return {
    Link,
    useNavigate: () => () => undefined,
  };
});

const i18n = createI18n(
  mergeLocaleBundles({
    "./ui-kit/i18n/en.json": uiKitResources.en,
    "./ui-kit/i18n/zh-CN.json": uiKitResources["zh-CN"],
    "./ui-kit/i18n/ja.json": uiKitResources.ja,
  }),
);

function withProviders(node: ReactNode): ReactNode {
  return (
    <ThemeProvider theme={theme}>
      <I18nextProvider i18n={i18n}>
        <AuthProvider>{node}</AuthProvider>
      </I18nextProvider>
    </ThemeProvider>
  );
}

function summarize(violations: A11yViolation[]) {
  return violations.map((violation) => ({
    id: violation.id,
    help: violation.help,
    nodes: violation.nodes.map((node) => node.html),
  }));
}

async function expectPageAccessible(node: ReactNode): Promise<void> {
  const violations = await auditElement(withProviders(node));
  expect(summarize(violations)).toEqual([]);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("public auth page accessibility", () => {
  it("Login page has no axe violations", async () => {
    await expectPageAccessible(<LoginPage />);
  });

  it("Forgot password page has no axe violations", async () => {
    await expectPageAccessible(<ForgotPasswordPage />);
  });

  it("Reset password page has no axe violations", async () => {
    await expectPageAccessible(<ResetPasswordPage />);
  });

  it("Accept invite page without a token has no axe violations", async () => {
    await expectPageAccessible(<AcceptInvitePage />);
  });

  it("Accept invite valid-token form has no axe violations", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        status: 200,
        ok: true,
        text: async () => JSON.stringify({ valid: true }),
      })),
    );
    const mounted = await mountForA11y(withProviders(<AcceptInvitePage />), {
      url: "http://localhost/accept-invite?token=valid-token",
    });
    try {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(mounted.container.querySelector('input[autocomplete="username"]')).not.toBeNull();
      expect(mounted.container.querySelectorAll('input[type="password"]')).toHaveLength(2);
      const violations = await mounted.audit();
      expect(summarize(violations)).toEqual([]);
    } finally {
      await mounted.cleanup();
    }
  });
});
