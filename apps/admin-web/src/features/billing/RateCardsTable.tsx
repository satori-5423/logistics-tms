import {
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
import { useTranslation } from "react-i18next";
import type { RateCard } from "@logistics/contracts";
import { rateCardActions, rateCardPeriod, type RateCardAction } from "./rate-cards.ts";
import RateCardStatusChip from "./RateCardStatusChip.tsx";

const ACTION_LABELS: Record<RateCardAction, string> = {
  submit: "billing.rateCardAction.submit",
  approve: "billing.rateCardAction.approve",
  activate: "billing.rateCardAction.activate",
  newVersion: "billing.rateCardAction.newVersion",
};

export interface RateCardsTableProps {
  cards: readonly RateCard[];
  customerName: (customerId: string | null) => string;
  canWrite: boolean;
  busy: boolean;
  onOpen: (card: RateCard) => void;
  onAction: (card: RateCard, action: RateCardAction) => void;
}

export default function RateCardsTable({
  cards,
  customerName,
  canWrite,
  busy,
  onOpen,
  onAction,
}: RateCardsTableProps) {
  const { t } = useTranslation();

  return (
    <Card sx={{ minWidth: 0, maxWidth: "100%", overflow: "hidden" }}>
      <TableContainer
        sx={{ width: "100%", maxWidth: "100%", overflowX: "auto", overflowY: "auto" }}
      >
        <Table size="small" sx={{ minWidth: 1000 }} aria-label={t("billing.tabs.rateCards")}>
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
            {cards.map((card) => (
              <TableRow
                key={card.id}
                hover
                tabIndex={0}
                onClick={() => onOpen(card)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onOpen(card);
                  }
                }}
                sx={{
                  cursor: "pointer",
                  "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main" },
                }}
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
                    <Button
                      size="small"
                      onClick={(event) => {
                        event.stopPropagation();
                        onOpen(card);
                      }}
                    >
                      {t("billing.rateRules")}
                    </Button>
                    {canWrite
                      ? rateCardActions(card.status).map((kind) => (
                          <Button
                            key={kind}
                            size="small"
                            onClick={(event) => {
                              event.stopPropagation();
                              onAction(card, kind);
                            }}
                            disabled={busy}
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
  );
}
