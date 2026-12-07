import { useState } from "react";
import { Alert, Tab, Tabs } from "@mui/material";
import { useTranslation } from "react-i18next";
import { Page } from "@logistics/ui-kit";
import { hasPermission, useAuth } from "../auth.tsx";
import AgingPanel from "../features/billing/AgingPanel.tsx";
import BudgetsPanel from "../features/billing/BudgetsPanel.tsx";
import CarrierSettlementsPanel from "../features/billing/CarrierSettlementsPanel.tsx";
import DriverExpensesPanel from "../features/billing/DriverExpensesPanel.tsx";
import RateCardsPanel from "../features/billing/RateCardsPanel.tsx";
import SurchargesPanel from "../features/billing/SurchargesPanel.tsx";
import ChargesPanel from "../features/billing/ChargesPanel.tsx";
import InvoicesPanel from "../features/billing/InvoicesPanel.tsx";
import StatementsPanel from "../features/billing/StatementsPanel.tsx";

type BillingTab = "charges" | "statements" | "invoices" | "aging" | "rateCards" | "surcharges" | "carrierCosts" | "budgets" | "driverExpenses";

export default function ChargesPage() {
  const { t } = useTranslation();
  const { principal } = useAuth();
  const [tab, setTab] = useState<BillingTab>("charges");

  if (!hasPermission(principal, "billing:read")) {
    return (
      <Page title={t("billing.title")}>
        <Alert severity="warning">{t("billing.noPermission")}</Alert>
      </Page>
    );
  }

  return (
    <Page title={t("billing.title")} subtitle={t("billing.subtitle")}>
      <Tabs
        value={tab}
        onChange={(_event, value: BillingTab) => setTab(value)}
        variant="scrollable"
        allowScrollButtonsMobile
      >
        <Tab value="charges" label={t("billing.tabs.charges")} />
        <Tab value="statements" label={t("billing.tabs.statements")} />
        <Tab value="invoices" label={t("billing.tabs.invoices")} />
        <Tab value="aging" label={t("billing.tabs.aging")} />
        <Tab value="rateCards" label={t("billing.tabs.rateCards")} />
        <Tab value="surcharges" label={t("billing.tabs.surcharges")} />
        <Tab value="carrierCosts" label={t("billing.tabs.carrierCosts")} />
        <Tab value="budgets" label={t("billing.tabs.budgets")} />
        <Tab value="driverExpenses" label={t("billing.tabs.driverExpenses")} />
      </Tabs>
      {tab === "charges" ? <ChargesPanel /> : null}
      {tab === "statements" ? <StatementsPanel /> : null}
      {tab === "invoices" ? <InvoicesPanel /> : null}
      {tab === "aging" ? <AgingPanel /> : null}
      {tab === "rateCards" ? <RateCardsPanel /> : null}
      {tab === "surcharges" ? <SurchargesPanel /> : null}
      {tab === "carrierCosts" ? <CarrierSettlementsPanel /> : null}
      {tab === "budgets" ? <BudgetsPanel /> : null}
      {tab === "driverExpenses" ? <DriverExpensesPanel /> : null}
    </Page>
  );
}
