import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { DriverExpense } from "@logistics/api-client";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock } from "../../components.tsx";
import { isForbidden } from "./aging.ts";
import { reviewNotePayload } from "./driver-expenses.ts";

export type DriverExpenseDecision = "APPROVED" | "REJECTED";

export interface DriverExpenseReviewDialogProps {
  expense: DriverExpense | null;
  decision: DriverExpenseDecision | null;
  onClose: () => void;
  onReviewed: () => void;
}

export default function DriverExpenseReviewDialog({
  expense,
  decision,
  onClose,
  onReviewed,
}: DriverExpenseReviewDialogProps) {
  const { t } = useTranslation();
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [note, setNote] = useState("");

  const review = useMutation({
    mutationFn: (value: string | null) => {
      if (!expense || !decision) throw new Error("driver expense review target missing");
      return decision === "APPROVED"
        ? api.billing.driverExpenses.approve(expense.id, { note: value })
        : api.billing.driverExpenses.reject(expense.id, { note: value });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["billing", "driverExpenses"] });
      onReviewed();
      onClose();
    },
  });

  useEffect(() => {
    if (!expense || !decision) return;
    setNote("");
    review.reset();
  }, [expense, decision]);

  function submit(): void {
    review.mutate(reviewNotePayload(note));
  }

  const open = expense !== null && decision !== null;

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!review.isPending) onClose();
      }}
      fullWidth
      maxWidth="xs"
    >
      <DialogTitle>
        {t(
          decision === "APPROVED"
            ? "billing.approveDriverExpense"
            : "billing.rejectDriverExpense",
        )}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2" color="text.secondary">
            {t("billing.driverExpenseReviewHint")}
          </Typography>
          {expense ? (
            <Typography variant="body2">
              {expense.waybillNo} - {expense.incurredOn}
            </Typography>
          ) : null}
          <TextField
            multiline
            minRows={2}
            label={t("billing.reviewNote")}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            slotProps={{ htmlInput: { maxLength: 500 } }}
          />
          {review.isError ? (
            isForbidden(review.error) ? (
              <Alert severity="warning">{t("common.noPermission")}</Alert>
            ) : (
              <ErrorBlock error={review.error} />
            )
          ) : null}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={review.isPending}>
          {t("actions.cancel")}
        </Button>
        <Button
          variant="contained"
          color={decision === "REJECTED" ? "error" : "primary"}
          onClick={submit}
          disabled={review.isPending}
        >
          {t(decision === "REJECTED" ? "billing.reject" : "billing.approve")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
