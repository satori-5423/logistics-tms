import { useState } from "react";
import { Alert, Button, Stack } from "@mui/material";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { RateCard } from "@logistics/contracts";
import { EmptyState } from "@logistics/ui-kit";
import { hasPermission, useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { fetchAllCustomers } from "./aging.ts";
import CreateRateCardDialog from "./CreateRateCardDialog.tsx";
import { customerLabel } from "./lookup.ts";
import type { RateCardAction } from "./rate-cards.ts";
import RateCardRulesDialog from "./RateCardRulesDialog.tsx";
import RateCardsTable from "./RateCardsTable.tsx";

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
        <RateCardsTable
          cards={cards.data?.items ?? []}
          customerName={customerName}
          canWrite={canWrite}
          busy={action.isPending}
          onOpen={(card) => setSelectedId(card.id)}
          onAction={(card, kind) => action.mutate({ card, kind })}
        />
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
