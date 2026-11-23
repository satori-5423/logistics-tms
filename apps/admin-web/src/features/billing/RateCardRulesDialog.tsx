import {
  Box,
  Button,
  Card,
  Chip,
  Dialog,
  DialogTitle,
  Divider,
  IconButton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { RateCard, RateRule } from "@logistics/contracts";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import CreateRateRuleDialog from "./CreateRateRuleDialog.tsx";
import { formatMoney } from "./format.ts";
import RateCardStatusChip from "./RateCardStatusChip.tsx";
import { rateCardPeriod } from "./rate-cards.ts";
import { useState } from "react";

export interface RateCardRulesDialogProps {
  card: RateCard | null;
  customerName: string;
  canWrite: boolean;
  onClose: () => void;
}

export default function RateCardRulesDialog({
  card,
  customerName,
  canWrite,
  onClose,
}: RateCardRulesDialogProps) {
  const { t } = useTranslation();
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);

  const rules = useQuery({
    queryKey: ["rateCards", card?.id, "rules"],
    queryFn: () => api.rateCards.rules(card!.id),
    enabled: card !== null,
  });

  const toggle = useMutation({
    mutationFn: (rule: RateRule) => api.rateCards.updateRule(rule.id, { active: !rule.active }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["rateCards", card?.id, "rules"] });
    },
  });

  if (!card) return null;

  return (
    <>
      <Dialog open={card !== null} onClose={onClose} fullWidth maxWidth="md">
        <DialogTitle>
          <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
            <Box sx={{ flexGrow: 1 }}>
              <Typography variant="h6">{card.name}</Typography>
              <Typography variant="body2" color="text.secondary">
                v{card.version} - {customerName} - {rateCardPeriod(card)}
              </Typography>
            </Box>
            <RateCardStatusChip status={card.status} />
            <IconButton aria-label={t("billing.close")} onClick={onClose} size="small">
              <CloseIcon fontSize="small" />
            </IconButton>
          </Stack>
        </DialogTitle>
        <Stack spacing={2} sx={{ px: 3, pb: 3 }}>
          <Stack direction="row" alignItems="center" spacing={1}>
            <Typography variant="subtitle2" sx={{ flexGrow: 1 }}>
              {t("billing.rateRules")}
            </Typography>
            {canWrite ? (
              <Button variant="contained" size="small" onClick={() => setCreateOpen(true)}>
                {t("billing.createRateRule")}
              </Button>
            ) : null}
          </Stack>
          {rules.isError ? (
            <ErrorBlock error={rules.error} />
          ) : rules.isLoading ? (
            <LoadingBlock height={140} />
          ) : (rules.data?.items.length ?? 0) === 0 ? (
            <Typography variant="body2" color="text.secondary">
              {t("billing.rateRulesEmpty")}
            </Typography>
          ) : (
            <Card sx={{ minWidth: 0, maxWidth: "100%", overflow: "hidden" }}>
              <TableContainer
                sx={{ width: "100%", maxWidth: "100%", overflowX: "auto", overflowY: "auto" }}
              >
                <Table size="small" sx={{ minWidth: 820 }}>
                  <TableHead>
                    <TableRow>
                      <TableCell>{t("billing.ruleName")}</TableCell>
                      <TableCell>{t("billing.route")}</TableCell>
                      <TableCell>{t("billing.rateBasisLabel")}</TableCell>
                      <TableCell align="right">{t("billing.unitPrice")}</TableCell>
                      <TableCell align="right">{t("billing.minimumCharge")}</TableCell>
                      <TableCell align="right">{t("billing.priority")}</TableCell>
                      <TableCell>{t("billing.status")}</TableCell>
                      {canWrite ? <TableCell /> : null}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {rules.data?.items.map((rule) => (
                      <TableRow key={rule.id}>
                        <TableCell>{rule.name}</TableCell>
                        <TableCell>
                          {rule.originCity ?? "*"} -&gt; {rule.destinationCity ?? "*"}
                        </TableCell>
                        <TableCell>{t(`billing.rateBasis.${rule.basis}`)}</TableCell>
                        <TableCell align="right">{formatMoney(rule.unitPrice)}</TableCell>
                        <TableCell align="right">{formatMoney(rule.minimumCharge)}</TableCell>
                        <TableCell align="right">{rule.priority}</TableCell>
                        <TableCell>
                          <Chip
                            size="small"
                            variant="outlined"
                            color={rule.active ? "success" : "default"}
                            label={t(rule.active ? "billing.active" : "billing.inactive")}
                          />
                        </TableCell>
                        {canWrite ? (
                          <TableCell align="right">
                            <Button
                              size="small"
                              onClick={() => toggle.mutate(rule)}
                              disabled={toggle.isPending}
                            >
                              {t(rule.active ? "billing.deactivate" : "billing.activate")}
                            </Button>
                          </TableCell>
                        ) : null}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </Card>
          )}
          {toggle.isError ? <ErrorBlock error={toggle.error} /> : null}
          <Divider />
          <Typography variant="caption" color="text.secondary">
            {t("billing.rateRulesHint")}
          </Typography>
        </Stack>
      </Dialog>
      <CreateRateRuleDialog
        open={createOpen}
        rateCardId={card.id}
        onClose={() => setCreateOpen(false)}
      />
    </>
  );
}
