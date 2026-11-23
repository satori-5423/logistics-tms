import { useEffect, useState } from "react";
import { Button, Snackbar, Stack, TextField, Typography } from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { Order } from "@logistics/contracts";
import { hasPermission, useAuth } from "../../auth.tsx";
import ApiErrorAlert from "./ApiErrorAlert.tsx";
import {
  canEditPriority,
  isPriorityChange,
  MAX_ORDER_PRIORITY,
  MIN_ORDER_PRIORITY,
  parsePriorityInput,
} from "./lib.ts";

/**
 * Priority decides which CREATED orders the allocator serves first. The backend
 * only accepts edits while the order is CREATED, so other statuses stay read-only
 * even for operators with orders:write.
 */
export default function OrderPriorityEditor({ order }: { order: Order }) {
  const { t } = useTranslation();
  const { api, principal } = useAuth();
  const queryClient = useQueryClient();
  const [input, setInput] = useState(() => String(order.priority ?? 0));
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setInput(String(order.priority ?? 0));
  }, [order.id, order.priority]);

  const editable = hasPermission(principal, "orders:write") && canEditPriority(order);
  const parsed = parsePriorityInput(input);

  const save = useMutation({
    mutationFn: (priority: number) => api.orders.updatePriority(order.id, priority),
    onSuccess: async () => {
      setSaved(true);
      await queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
  });

  if (!editable) {
    return (
      <Stack>
        <Typography variant="caption" color="text.secondary">
          {t("orders.priority")}
        </Typography>
        <Typography>{order.priority ?? 0}</Typography>
      </Stack>
    );
  }

  return (
    <Stack spacing={0.5}>
      <Typography variant="caption" color="text.secondary">
        {t("orders.priority")}
      </Typography>
      <Stack direction="row" spacing={1} alignItems="flex-start">
        <TextField
          size="small"
          type="number"
          label={t("orders.priority")}
          value={input}
          onChange={(event) => {
            setInput(event.target.value);
            save.reset();
          }}
          error={parsed === null}
          helperText={parsed === null ? t("orders.priorityInvalid") : t("orders.priorityHint")}
          slotProps={{
            htmlInput: { min: MIN_ORDER_PRIORITY, max: MAX_ORDER_PRIORITY, step: 1 },
          }}
          sx={{ width: 170 }}
        />
        <Button
          variant="contained"
          disabled={!isPriorityChange(order, parsed) || save.isPending}
          onClick={() => {
            if (parsed !== null) save.mutate(parsed);
          }}
        >
          {t("orders.prioritySave")}
        </Button>
      </Stack>
      {save.isError ? <ApiErrorAlert error={save.error} /> : null}
      <Snackbar
        open={saved}
        autoHideDuration={4000}
        onClose={() => setSaved(false)}
        message={t("orders.prioritySaved")}
      />
    </Stack>
  );
}
