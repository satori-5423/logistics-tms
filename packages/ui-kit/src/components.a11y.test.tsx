import { Alert, Stack, TextField, ThemeProvider } from "@mui/material";
import { commonResources } from "@logistics/i18n";
import { createInstance } from "i18next";
import type { ReactElement } from "react";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { describe, expect, it } from "vitest";
import { EmptyState } from "./index.ts";
import Page from "./Page.tsx";
import { MetricCard } from "./index.ts";
import { NotFoundView, ServerErrorView } from "./ErrorViews.tsx";
import { ToastPresenter } from "./Toast.tsx";
import TimezoneSelect from "./TimezoneSelect.tsx";
import { uiKitResources } from "./resources.ts";
import { theme } from "./theme.ts";
import { auditElement, type A11yViolation } from "./testing/a11y.ts";

function mergeResources(locale: string) {
  const common = commonResources[locale] ?? {};
  const kit = uiKitResources[locale] ?? {};
  const commonAuth = (common.auth as Record<string, unknown> | undefined) ?? {};
  const kitAuth = (kit.auth as Record<string, unknown> | undefined) ?? {};
  return { ...common, ...kit, auth: { ...commonAuth, ...kitAuth } };
}

const i18n = createInstance();
void i18n.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  resources: {
    en: { translation: mergeResources("en") },
  },
  initAsync: false,
});

function withProviders(node: ReactElement): ReactElement {
  return (
    <I18nextProvider i18n={i18n}>
      <ThemeProvider theme={theme}>{node}</ThemeProvider>
    </I18nextProvider>
  );
}

function summarize(violations: A11yViolation[]) {
  return violations.map((violation) => ({
    id: violation.id,
    help: violation.help,
    nodes: violation.nodes.map((node) => node.html),
  }));
}

async function expectAccessible(node: ReactElement): Promise<void> {
  const violations = await auditElement(withProviders(node));
  expect(summarize(violations)).toEqual([]);
}

describe("component accessibility", () => {
  it("Page has an accessible heading and layout", async () => {
    await expectAccessible(
      <Page title="Orders" subtitle="All orders">
        <div>Orders table</div>
      </Page>,
    );
  });

  it("EmptyState exposes its heading and description", async () => {
    await expectAccessible(
      <EmptyState title="No orders" description="Create an order to get started." />,
    );
  });

  it("MetricCard exposes its label and value", async () => {
    await expectAccessible(<MetricCard label="Active waybills" value="12" hint="Today" />);
  });

  it("ErrorViews are accessible 404 and 500 states", async () => {
    await expectAccessible(<NotFoundView onHome={() => undefined} />);
    await expectAccessible(<ServerErrorView onRetry={() => undefined} />);
  });

  it("ToastPresenter and Alert announce status without violations", async () => {
    await expectAccessible(
      <ToastPresenter
        toast={{ id: 1, message: "Saved", severity: "success" }}
        closeLabel="Dismiss"
        onClose={() => undefined}
      />,
    );
    await expectAccessible(
      <ToastPresenter
        toast={{ id: 2, message: "Failed", severity: "error" }}
        closeLabel="Dismiss"
        onClose={() => undefined}
      />,
    );
    await expectAccessible(
      <Stack spacing={2}>
        <Alert severity="warning">Check the form</Alert>
        <TextField label="Username" required />
        <TimezoneSelect value="Asia/Shanghai" onChange={() => undefined} />
      </Stack>,
    );
  });
});
