import { Box, Card, CardActionArea, Chip, Stack, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { Waybill } from "@logistics/contracts";
import { StatusChip } from "@logistics/ui-kit";
import { groupWaybillsForBoard, WAYBILL_BOARD_COLUMNS } from "./board.ts";

export interface WaybillBoardProps {
  waybills: readonly Waybill[];
  onOpen: (waybill: Waybill) => void;
}

export default function WaybillBoard({ waybills, onOpen }: WaybillBoardProps) {
  const { t } = useTranslation();
  const groups = groupWaybillsForBoard(waybills);

  return (
    <Box sx={{ display: "flex", gap: 2, overflowX: "auto", pb: 1, minWidth: 0 }}>
      {WAYBILL_BOARD_COLUMNS.map((column) => {
        const items = groups[column.key];
        return (
          <Box key={column.key} sx={{ flex: "0 0 260px", minWidth: 0 }}>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
              <Typography variant="subtitle2">{t(`transport.board.${column.key}`)}</Typography>
              <Chip size="small" label={items.length} />
            </Stack>
            <Stack spacing={1}>
              {items.length === 0 ? (
                <Box
                  sx={{
                    border: 1,
                    borderColor: "divider",
                    borderRadius: 1,
                    p: 2,
                    textAlign: "center",
                  }}
                >
                  <Typography variant="body2" color="text.secondary">
                    {t("transport.boardEmpty")}
                  </Typography>
                </Box>
              ) : (
                items.map((waybill) => (
                  <Card key={waybill.id} variant="outlined">
                    <CardActionArea onClick={() => onOpen(waybill)} sx={{ p: 1.5 }}>
                      <Stack spacing={0.5}>
                        <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                          <Typography variant="subtitle2" noWrap>
                            {waybill.waybillNo}
                          </Typography>
                          <StatusChip status={waybill.status} />
                        </Stack>
                        <Typography variant="body2" noWrap>
                          {waybill.carrierName}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" noWrap>
                          {t("transport.routeValue", {
                            origin: waybill.originCity,
                            destination: waybill.destinationCity,
                          })}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {t("transport.estimated")}: {waybill.estimatedDelivery ?? "-"}
                        </Typography>
                      </Stack>
                    </CardActionArea>
                  </Card>
                ))
              )}
            </Stack>
          </Box>
        );
      })}
    </Box>
  );
}
