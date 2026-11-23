import { useState } from "react";
import {
  Alert,
  Button,
  Card,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
} from "@mui/material";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { RateCard } from "@logistics/contracts";
import { EmptyState } from "@logistics/ui-kit";
import { hasPermission, useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { fetchAllCustomers } from "./aging.ts";
import CreateRateCardDialog from "./CreateRateCardDialog.tsx";
import { customerLabel } from "./lookup.ts";
import { rateCardActions, rateCardPeriod, type RateCardAction } from "./rate-cards.ts";
import RateCardRulesDialog from "./RateCardRulesDialog.tsx";
import RateCardRulesButton from "./RateCardRulesButton.tsx";
import RateCardStatusChip from "./RateCardStatusChip.tsx";

const ACTION_LABELS: Record<RateCardAction, string> = {
  submit: "billing.rateCardAction.submit",
  approve: "billing.rateCardAction.approve",
  activate: "billing.rateCardAction.activate",
  newVersion: "billing.rateCardAction.newVersion",
};

export default function RateCardsPanel() {
  const { t } = useTranslation();
  const { api, principal } = useAuth();
  const queryClient = useQueryClient();
  const canWrite = hasPermission(principal, "billing:write");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const cards = useQuery({ queryKey: ["rateCards"], queryFn: () => api.rateCards.list() });
  const customers = useQuery({
    queryKey: ["customers", "all"],
    queryFn: () => fetchAllCustomers((query) => api.mdm.listCustomers(query)),
  });
  const selected = cards.data?.items.find((card) => card.id === selectedId) ?? null;

  const action = useMutation({
    mutationFn: async ({ card, kind }: { card: RateCard; kind: RateCardAction }) => {
      if (kind === "submit") return api.rateCards.submit(card.id);
      if (kind === "approve") return api.rateCards.approve(card.id);
      if (kind === "activate") return api.rateCards.activate(card.id);
      return api.rateCards.createVersion(card.id);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["rateCards"] });
    },
  });

  const customerName = (customerId: string | null) =>
    customerLabel(customers.data ?? [], customerId);

  return (
    <Stack spacing={2}>
      <Stack direction="row" justifyContent="flex-end">
        {canWrite ? (
          <Button variant="contained" onClick={() => setCreateOpen(true)}>
            {t("billing.createRateCard")}
          </Button>
        ) : null}
      </Stack>

      {cards.isError ? (
        <ErrorBlock error={cards.error} />
      ) : cards.isLoading ? (
        <LoadingBlock />
      ) : (cards.data?.items.length ?? 0) === 0 ? (
        <EmptyState title={t("billing.rateCardsEmpty")} description={t("billing.rateCardsEmptyHint")} />
      ) : (
        <Card sx={{ minWidth: 0, maxWidth: "100%", overflow: "hidden" }}>
          <TableContainer
            sx={{ width: "100%", maxWidth: "100%", overflowX: "auto", overflowY: "auto" }}
          >
            <Table size="small" sx={{ minWidth: 1000 }}>
              <TableHead>
                <TableRow>
                  <TableCell>{t("billing.rateCardName")}</TableCell>
                  <TableCell>{t("billing.customer")}</TableCell>
                  <TableCell align="right">{t("billing.version")}</TableCell>
                  <TableCell>{t("billing.status")}</TableCell>
                  <TableCell>{t("billing.effectivePeriod")}</TableCell>
                  <TableCell align="right">{t("billing.actions")}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {cards.data?.items.map((card) => (
                  <TableRow
                    key={card.id}
                    hover
                    onClick={() => setSelectedId(card.id)}
                    sx={{ cursor: "pointer" }}
                  >
                    <TableCell>{card.name}</TableCell>
                    <TableCell>{customerName(card.customerId)}</TableCell>
                    <TableCell align="right">v{card.version}</TableCell>
                    <TableCell>
                      <RateCardStatusChip status={card.status} />
                    </TableCell>
                    <TableCell sx={{ whiteSpace: "nowrap" }}>{rateCardPeriod(card)}</TableCell>
                    <TableCell align="right">
                      <Stack direction="row" spacing={0.5} justifyContent="flex-end" flexWrap="wrap" useFlexGap>
                        <RateCardRulesButton onOpen={() => setSelectedId(card.id)} />
                        {canWrite
                          ? rateCardActions(card.status).map((kind) => (
                              <Button
                                key={kind}
                                size="small"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  action.mutate({ card, kind });
                                }}
                                disabled={action.isPending}
                              >
                                {t(ACTION_LABELS[kind])}
                              </Button>
                            ))
                          : null}
                      </Stack>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Card>
      )}

      {action.isError ? <ErrorBlock error={action.error} /> : null}
      {!canWrite ? (
        <Alert severity="info">{t("billing.readOnlyRateCards")}</Alert>
      ) : null}

      <CreateRateCardDialog
        open={createOpen}
        customers={customers.data ?? []}
        onClose={() => setCreateOpen(false)}
        onCreated={(card) => {
          setCreateOpen(false);
          setSelectedId(card.id);
        }}
      />
      <RateCardRulesDialog
        key={selectedId ?? "none"}
        card={selected}
        customerName={selected ? customerName(selected.customerId) : ""}
        canWrite={canWrite}
        onClose={() => setSelectedId(null)}
      />
    </Stack>
  );
}
