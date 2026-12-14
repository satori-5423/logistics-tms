import { useCallback, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from "@mui/material";

import { useTranslation } from "react-i18next";
import { Page } from "@logistics/ui-kit";
import { hasPermission, useAuth } from "../auth.tsx";
import ReportDefinitionsPanel from "../features/reporting/ReportDefinitionsPanel.tsx";
import ReportingCarrierScorecardsPanel from "../features/reporting/ReportingCarrierScorecardsPanel.tsx";
import ReportingKpiPanel from "../features/reporting/ReportingKpiPanel.tsx";
import ReportingOperationsPanel from "../features/reporting/ReportingOperationsPanel.tsx";
import ReportingWarehouseFlowPanel from "../features/reporting/ReportingWarehouseFlowPanel.tsx";
import { defaultReportingPeriod } from "../features/reporting/report.ts";
import ReportingPanel from "../features/reporting/ReportingPanel.tsx";
import SavedViewsList from "../features/reporting/SavedViewsList.tsx";
import {
  createSavedView,
  loadSavedViews,
  MAX_SAVED_VIEWS,
  persistSavedViews,
  removeSavedView,
  type ReportViewSelection,
  type SavedView,
  type SavedViewError,
  type SavedViewTab,
} from "../features/reporting/saved-views.ts";

type ReportingTab = SavedViewTab | "warehouseFlow" | "carrierScorecards" | "customReports";

export default function ReportingPage() {
  const { t } = useTranslation();
  const { principal } = useAuth();
  const [view, setView] = useState<ReportingTab>("summary");
  const [savedViews, setSavedViews] = useState<SavedView[]>(() => loadSavedViews(localStorage));
  const [current, setCurrent] = useState<ReportViewSelection & { tab: SavedViewTab }>(() => ({
    tab: "summary",
    ...defaultReportingPeriod(),
    groupBy: "customer",
  }));
  const [applied, setApplied] = useState<SavedView | null>(null);
  const [revision, setRevision] = useState(0);
  const [saveOpen, setSaveOpen] = useState(false);
  const [viewName, setViewName] = useState("");
  const [saveError, setSaveError] = useState<SavedViewError | null>(null);

  const summaryChange = useCallback((selection: ReportViewSelection) => {
    setCurrent({ tab: "summary", ...selection });
  }, []);
  const operationsChange = useCallback((selection: ReportViewSelection) => {
    setCurrent({ tab: "operations", ...selection });
  }, []);
  const kpiChange = useCallback((selection: ReportViewSelection) => {
    setCurrent({ tab: "kpi", ...selection });
  }, []);

  function changeTab(next: ReportingTab): void {
    setView(next);
    setApplied(null);
    setRevision((value) => value + 1);
    if (next === "summary" || next === "operations" || next === "kpi") {
      setCurrent({
        tab: next,
        ...defaultReportingPeriod(),
        groupBy: next === "summary" ? "customer" : "warehouse",
      });
    }
  }

  function applyView(saved: SavedView): void {
    setView(saved.tab);
    setApplied(saved);
    setRevision((value) => value + 1);
    setCurrent({ tab: saved.tab, from: saved.from, to: saved.to, groupBy: saved.groupBy });
  }

  function deleteView(saved: SavedView): void {
    const next = removeSavedView(savedViews, saved.id);
    setSavedViews(next);
    persistSavedViews(localStorage, next);
  }

  function saveView(): void {
    const result = createSavedView(savedViews, {
      name: viewName,
      tab: current.tab,
      from: current.from,
      to: current.to,
      groupBy: current.groupBy,
    });
    if (!result.ok) {
      setSaveError(result.error);
      return;
    }
    setSavedViews(result.views);
    persistSavedViews(localStorage, result.views);
    setSaveOpen(false);
    setViewName("");
    setSaveError(null);
  }

  if (!hasPermission(principal, "reporting:read")) {
    return (
      <Page title={t("reporting.title")}>
        <Alert severity="warning">{t("reporting.noPermission")}</Alert>
      </Page>
    );
  }

  return (
    <Page title={t("reporting.title")} subtitle={t("reporting.subtitle")}>
      {view === "warehouseFlow" || view === "carrierScorecards" || view === "customReports" ? null : (
        <Card sx={{ p: 2, minWidth: 0, maxWidth: "100%" }}>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <Typography variant="subtitle2" sx={{ flexGrow: 1 }}>
            {t("reporting.savedViews")}
          </Typography>
          <Button
            variant="outlined"
            size="small"
            disabled={savedViews.length >= MAX_SAVED_VIEWS}
            onClick={() => {
              setViewName("");
              setSaveError(null);
              setSaveOpen(true);
            }}
          >
            {t("reporting.saveView")}
          </Button>
        </Stack>
          <Box sx={{ mt: 1.5 }}>
            <SavedViewsList views={savedViews} onApply={applyView} onDelete={deleteView} />
          </Box>
        </Card>
      )}
      <Tabs
        value={view}
        onChange={(_event, value: ReportingTab) => changeTab(value)}
        variant="scrollable"
        allowScrollButtonsMobile
      >
        <Tab value="summary" label={t("reporting.tabs.summary")} />
        <Tab value="operations" label={t("reporting.tabs.operations")} />
        <Tab value="kpi" label={t("reporting.tabs.kpi")} />
        <Tab value="customReports" label={t("reporting.tabs.customReports")} />
        {hasPermission(principal, "warehouse:read") ? (
          <Tab value="warehouseFlow" label={t("reporting.tabs.warehouseFlow")} />
        ) : null}
        {hasPermission(principal, "mdm:read") && hasPermission(principal, "transport:read") ? (
          <Tab value="carrierScorecards" label={t("reporting.tabs.carrierScorecards")} />
        ) : null}
      </Tabs>
      {view === "summary" ? (
        <ReportingPanel
          key={`summary-${revision}`}
          initial={applied?.tab === "summary" ? applied : undefined}
          onViewChange={summaryChange}
        />
      ) : view === "operations" ? (
        <ReportingOperationsPanel
          key={`operations-${revision}`}
          initial={applied?.tab === "operations" ? applied : undefined}
          onViewChange={operationsChange}
        />
      ) : view === "kpi" ? (
        <ReportingKpiPanel
          key={`kpi-${revision}`}
          initial={applied?.tab === "kpi" ? applied : undefined}
          onViewChange={kpiChange}
        />
      ) : view === "carrierScorecards" ? (
        <ReportingCarrierScorecardsPanel />
      ) : view === "customReports" ? (
        <ReportDefinitionsPanel />
      ) : (
        <ReportingWarehouseFlowPanel />
      )}

      <Dialog open={saveOpen} onClose={() => setSaveOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>{t("reporting.saveView")}</DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            fullWidth
            label={t("reporting.viewName")}
            value={viewName}
            onChange={(event) => {
              setViewName(event.target.value);
              setSaveError(null);
            }}
            error={saveError === "nameRequired" || saveError === "duplicate"}
            helperText={
              saveError === "nameRequired"
                ? t("reporting.errors.savedViewName")
                : saveError === "duplicate"
                  ? t("reporting.errors.savedViewDuplicate")
                  : undefined
            }
            slotProps={{ htmlInput: { maxLength: 120 } }}
            sx={{ mt: 1 }}
          />
          {saveError === "limit" ? (
            <Typography variant="caption" color="error">
              {t("reporting.errors.savedViewLimit")}
            </Typography>
          ) : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setSaveOpen(false)}>{t("actions.cancel")}</Button>
          <Button variant="contained" onClick={saveView}>
            {t("reporting.saveView")}
          </Button>
        </DialogActions>
      </Dialog>
    </Page>
  );
}
