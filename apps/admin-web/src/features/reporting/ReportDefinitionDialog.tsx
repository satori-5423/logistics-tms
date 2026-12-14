import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
} from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type {
  CreateReportingDefinitionInput,
  ReportingDefinition,
  ReportingDefinitionGroupBy,
  ReportingDefinitionSource,
} from "@logistics/contracts";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock } from "../../components.tsx";
import {
  applyDefinitionSource,
  DEFINITION_SOURCES,
  definitionDraftFrom,
  emptyDefinitionDraft,
  GROUP_BY_LABEL_KEYS,
  groupByOptionsFor,
  isDefinitionConflict,
  SOURCE_LABEL_KEYS,
  toCreateDefinitionInput,
  validateDefinitionDraft,
  type DefinitionDraft,
  type DefinitionDraftError,
} from "./report-definitions.ts";

export interface ReportDefinitionDialogProps {
  open: boolean;
  definition: ReportingDefinition | null;
  onClose: () => void;
}

export default function ReportDefinitionDialog({
  open,
  definition,
  onClose,
}: ReportDefinitionDialogProps) {
  const { t } = useTranslation();
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<DefinitionDraft>(emptyDefinitionDraft);
  const [draftError, setDraftError] = useState<DefinitionDraftError | null>(null);

  const save = useMutation({
    mutationFn: (input: CreateReportingDefinitionInput) =>
      definition
        ? api.reporting.updateDefinition(definition.id, input)
        : api.reporting.createDefinition(input),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["reporting", "definitions"] });
      onClose();
    },
  });

  useEffect(() => {
    if (!open) return;
    setDraft(definition ? definitionDraftFrom(definition) : emptyDefinitionDraft());
    setDraftError(null);
    save.reset();
  }, [open, definition]);

  function update(patch: Partial<DefinitionDraft>): void {
    setDraft((current) => ({ ...current, ...patch }));
    setDraftError(null);
  }

  function submit(): void {
    const error = validateDefinitionDraft(draft);
    setDraftError(error);
    if (error !== null) return;
    save.mutate(toCreateDefinitionInput(draft));
  }

  const nameError = draftError === "nameRequired" || draftError === "nameTooLong";

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!save.isPending) onClose();
      }}
      fullWidth
      maxWidth="sm"
    >
      <DialogTitle>
        {t(definition ? "reporting.editDefinition" : "reporting.newDefinition")}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField
            required
            label={t("reporting.definitionName")}
            value={draft.name}
            onChange={(event) => update({ name: event.target.value })}
            error={nameError}
            helperText={
              draftError === "nameRequired"
                ? t("reporting.errors.definitionName")
                : draftError === "nameTooLong"
                  ? t("reporting.errors.definitionNameTooLong")
                  : undefined
            }
            slotProps={{ htmlInput: { maxLength: 100 } }}
          />
          <TextField
            multiline
            minRows={2}
            label={t("reporting.definitionDescription")}
            value={draft.description}
            onChange={(event) => update({ description: event.target.value })}
            error={draftError === "descriptionTooLong"}
            helperText={
              draftError === "descriptionTooLong"
                ? t("reporting.errors.definitionDescription")
                : undefined
            }
            slotProps={{ htmlInput: { maxLength: 500 } }}
          />
          <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
            <TextField
              select
              required
              fullWidth
              label={t("reporting.definitionSourceLabel")}
              value={draft.source}
              onChange={(event) =>
                setDraft((current) =>
                  applyDefinitionSource(
                    current,
                    event.target.value as ReportingDefinitionSource,
                  ),
                )
              }
            >
              {DEFINITION_SOURCES.map((source) => (
                <MenuItem key={source} value={source}>
                  {t(SOURCE_LABEL_KEYS[source])}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              required
              fullWidth
              label={t("reporting.groupBy")}
              value={draft.groupBy}
              onChange={(event) =>
                update({ groupBy: event.target.value as ReportingDefinitionGroupBy })
              }
            >
              {groupByOptionsFor(draft.source).map((groupBy) => (
                <MenuItem key={groupBy} value={groupBy}>
                  {t(GROUP_BY_LABEL_KEYS[groupBy])}
                </MenuItem>
              ))}
            </TextField>
          </Stack>
          {save.isError ? (
            isDefinitionConflict(save.error) ? (
              <Alert severity="error">{t("reporting.errors.definitionNameDuplicate")}</Alert>
            ) : (
              <ErrorBlock error={save.error} />
            )
          ) : null}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>
          {t("actions.cancel")}
        </Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {t(definition ? "actions.save" : "actions.create")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
