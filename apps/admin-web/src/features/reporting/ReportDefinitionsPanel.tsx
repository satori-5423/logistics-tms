import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { ReportingDefinition } from "@logistics/contracts";
import { EmptyState } from "@logistics/ui-kit";
import { hasPermission, useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import ReportDefinitionDialog from "./ReportDefinitionDialog.tsx";
import ReportDefinitionsTable from "./ReportDefinitionsTable.tsx";
import ReportResultTable from "./ReportResultTable.tsx";
import {
  defaultReportingPeriod,
  isForbidden,
  validateReportingRange,
  type ReportingRangeError,
} from "./report.ts";

export default function ReportDefinitionsPanel() {
  const { t } = useTranslation();
  const { api, principal } = useAuth();
  const queryClient = useQueryClient();
  const canWrite = hasPermission(principal, "reporting:write");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<ReportingDefinition | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ReportingDefinition | null>(null);
  const [deleted, setDeleted] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const defaults = defaultReportingPeriod();
  const [runDraft, setRunDraft] = useState(defaults);
  const [runError, setRunError] = useState<ReportingRangeError | null>(null);

  const definitions = useQuery({
    queryKey: ["reporting", "definitions"],
    queryFn: () => api.reporting.definitions(),
  });
  const items = definitions.data?.items ?? [];

  useEffect(() => {
    if (items.length === 0) {
      if (selectedId !== "") setSelectedId("");
      return;
    }
    if (!items.some((item) => item.id === selectedId)) {
      setSelectedId(items[0]!.id);
    }
  }, [items, selectedId]);

  const run = useMutation({
    mutationFn: (input: { id: string; from: string; to: string }) =>
      api.reporting.runDefinition(input.id, { from: input.from, to: input.to }),
  });

  const remove = useMutation({
    mutationFn: (definition: ReportingDefinition) =>
      api.reporting.deleteDefinition(definition.id),
    onSuccess: async (_result, definition) => {
      setDeleteTarget(null);
      setDeleted(true);
      if (selectedId === definition.id) {
        setSelectedId("");
        run.reset();
      }
      await queryClient.invalidateQueries({ queryKey: ["reporting", "definitions"] });
    },
  });

  function openCreate(): void {
    setEditing(null);
    setDialogOpen(true);
    setDeleted(false);
  }

  function openEdit(definition: ReportingDefinition): void {
    setEditing(definition);
    setDialogOpen(true);
    setDeleted(false);
  }

  function openDelete(definition: ReportingDefinition): void {
    remove.reset();
    setDeleteTarget(definition);
    setDeleted(false);
  }

  function runSelected(): void {
    if (!selectedId) return;
    const error = validateReportingRange(runDraft.from, runDraft.to);
    setRunError(error);
    if (error) return;
    run.mutate({ id: selectedId, from: runDraft.from, to: runDraft.to });
  }

  return (
    <Stack spacing={2}>
      <Stack direction="row" justifyContent="flex-end">
        {canWrite ? (
          <Button variant="contained" onClick={openCreate}>
            {t("reporting.newDefinition")}
          </Button>
        ) : null}
      </Stack>

      {!canWrite ? <Alert severity="info">{t("reporting.definitionsReadOnly")}</Alert> : null}
      {deleted ? <Alert severity="success">{t("reporting.definitionDeleted")}</Alert> : null}

      <Typography variant="subtitle2">{t("reporting.definitions")}</Typography>
      {definitions.isError ? (
        isForbidden(definitions.error) ? (
          <Alert severity="warning">{t("reporting.noPermission")}</Alert>
        ) : (
          <ErrorBlock error={definitions.error} />
        )
      ) : definitions.isLoading ? (
        <LoadingBlock />
      ) : items.length === 0 ? (
        <EmptyState
          title={t("reporting.definitionsEmpty")}
          description={t("reporting.definitionsEmptyHint")}
        />
      ) : (
        <ReportDefinitionsTable
          rows={items}
          canWrite={canWrite}
          onEdit={openEdit}
          onDelete={openDelete}
        />
      )}

      {items.length > 0 ? (
        <Card sx={{ p: 2, minWidth: 0, maxWidth: "100%" }}>
          <Stack spacing={1.5}>
            <Typography variant="subtitle2">{t("reporting.definitionRun")}</Typography>
            <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
              <TextField
                select
                size="small"
                label={t("reporting.definitionSelect")}
                value={selectedId}
                onChange={(event) => setSelectedId(event.target.value)}
                sx={{ minWidth: 220 }}
              >
                {items.map((definition) => (
                  <MenuItem key={definition.id} value={definition.id}>
                    {definition.name}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                type="date"
                size="small"
                label={t("reporting.from")}
                value={runDraft.from}
                onChange={(event) => {
                  setRunDraft((current) => ({ ...current, from: event.target.value }));
                  setRunError(null);
                }}
                error={runError === "fromInvalid"}
                helperText={
                  runError === "fromInvalid" ? t("reporting.errors.fromInvalid") : undefined
                }
                slotProps={{ inputLabel: { shrink: true } }}
                sx={{ minWidth: 180 }}
              />
              <TextField
                type="date"
                size="small"
                label={t("reporting.to")}
                value={runDraft.to}
                onChange={(event) => {
                  setRunDraft((current) => ({ ...current, to: event.target.value }));
                  setRunError(null);
                }}
                error={runError === "toInvalid" || runError === "rangeInvalid"}
                helperText={
                  runError === "rangeInvalid"
                    ? t("reporting.errors.rangeInvalid")
                    : runError === "toInvalid"
                      ? t("reporting.errors.toInvalid")
                      : undefined
                }
                slotProps={{ inputLabel: { shrink: true } }}
                sx={{ minWidth: 180 }}
              />
              <Button
                variant="contained"
                disabled={!selectedId || run.isPending}
                onClick={runSelected}
              >
                {t("reporting.definitionRun")}
              </Button>
            </Stack>
            {run.isPending ? <LinearProgress /> : null}
            {run.isError ? (
              isForbidden(run.error) ? (
                <Alert severity="warning">{t("reporting.noPermission")}</Alert>
              ) : (
                <ErrorBlock error={run.error} />
              )
            ) : null}
            {run.data ? <ReportResultTable result={run.data} /> : null}
          </Stack>
        </Card>
      ) : null}

      <ReportDefinitionDialog
        open={dialogOpen}
        definition={editing}
        onClose={() => setDialogOpen(false)}
      />

      <Dialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle>{t("reporting.deleteDefinition")}</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            {t("reporting.deleteDefinitionConfirm", {
              name: deleteTarget?.name ?? "",
            })}
          </Typography>
          {remove.isError ? <ErrorBlock error={remove.error} /> : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteTarget(null)} disabled={remove.isPending}>
            {t("actions.cancel")}
          </Button>
          <Button
            color="error"
            variant="contained"
            disabled={remove.isPending}
            onClick={() => deleteTarget && remove.mutate(deleteTarget)}
          >
            {t("reporting.deleteDefinition")}
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
