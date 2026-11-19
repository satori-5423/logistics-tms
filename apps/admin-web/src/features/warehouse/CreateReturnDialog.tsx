import { useEffect, useState } from "react";
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Snackbar,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { Order } from "@logistics/contracts";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock } from "../../components.tsx";
import {
  buildReturnDraft,
  buildReturnInput,
  defaultReturnNo,
  parseReturnQuantity,
  type ReturnDraftLine,
} from "./returns.ts";

export interface CreateReturnDialogProps {
  order: Order | null;
  onClose: () => void;
}

/** Creates a return receipt from the selected order's lines. */
export default function CreateReturnDialog({ order, onClose }: CreateReturnDialogProps) {
  const { t } = useTranslation();
  const { api } = useAuth();
  const [returnNo, setReturnNo] = useState(() => (order ? defaultReturnNo(order.reference) : ""));
  const [draft, setDraft] = useState<ReturnDraftLine[]>(() => (order ? buildReturnDraft(order) : []));
  const [createdReturnNo, setCreatedReturnNo] = useState<string | null>(null);

  useEffect(() => {
    if (!order) return;
    setReturnNo(defaultReturnNo(order.reference));
    setDraft(buildReturnDraft(order));
    setCreatedReturnNo(null);
  }, [order?.id]);

  const create = useMutation({
    mutationFn: () => {
      const input = buildReturnInput({ order: order!, returnNo, draft });
      if (!input) throw new Error("return input is incomplete");
      return api.inbound.returns.create(input);
    },
    onSuccess: (receipt) => {
      setCreatedReturnNo(receipt.returnNo);
      onClose();
    },
  });

  const input = order ? buildReturnInput({ order, returnNo, draft }) : null;

  return (
    <>
      <Dialog open={order !== null} onClose={onClose} fullWidth maxWidth="md">
        <DialogTitle>{t("orders.returns.title")}</DialogTitle>
        <DialogContent>
          {order ? (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
                <Typography variant="body2" color="text.secondary">
                  {t("orders.returns.order")}: {order.reference}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {t("orders.returns.customer")}: {order.customerName}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {t("orders.returns.warehouse")}: {order.warehouseName}
                </Typography>
              </Stack>
              <TextField
                label={t("orders.returns.returnNo")}
                value={returnNo}
                onChange={(event) => setReturnNo(event.target.value)}
                error={returnNo.trim() === ""}
                required
                fullWidth
              />
              <Stack divider={<Divider />} spacing={1}>
                {draft.map((line, index) => {
                  const parsed = parseReturnQuantity(line.quantity, line.maxQuantity);
                  const invalid = parsed === null;
                  return (
                    <Stack
                      key={`${line.itemId}-${index}`}
                      direction={{ xs: "column", sm: "row" }}
                      spacing={1}
                      alignItems={{ xs: "stretch", sm: "center" }}
                      justifyContent="space-between"
                    >
                      <Stack sx={{ minWidth: 0 }}>
                        <Typography variant="body2">
                          {line.itemName}
                          {line.batch ? ` / ${line.batch}` : ""}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {t("orders.returns.ordered", { count: line.maxQuantity })}
                        </Typography>
                      </Stack>
                      <TextField
                        size="small"
                        type="number"
                        label={t("orders.returns.quantity")}
                        value={line.quantity}
                        onChange={(event) =>
                          setDraft((current) =>
                            current.map((entry, i) =>
                              i === index ? { ...entry, quantity: event.target.value } : entry,
                            ),
                          )
                        }
                        error={invalid}
                        helperText={invalid ? t("orders.returns.invalidQuantity") : undefined}
                        sx={{ width: 170 }}
                      />
                    </Stack>
                  );
                })}
              </Stack>
              {create.isError ? <ErrorBlock error={create.error} /> : null}
            </Stack>
          ) : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>{t("actions.cancel")}</Button>
          <Button
            variant="contained"
            disabled={!input || create.isPending}
            onClick={() => create.mutate()}
          >
            {t("orders.returns.submit")}
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={createdReturnNo !== null}
        autoHideDuration={5000}
        onClose={() => setCreatedReturnNo(null)}
        message={
          createdReturnNo ? t("orders.returns.created", { returnNo: createdReturnNo }) : ""
        }
      />
    </>
  );
}
