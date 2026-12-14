import type { ComponentType, CSSProperties, ReactNode } from "react";
import { Box, Chip, Link as MuiLink, Stack, Typography } from "@mui/material";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import type { CustomerStockItem } from "@logistics/api-client";
import { EmptyState } from "@logistics/ui-kit";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { displayBatch, displayItemName, shortId } from "./inventory.ts";

type OrderLinkProps = {
  to: "/orders/$orderId";
  params: { orderId: string };
  title?: string;
  style?: CSSProperties;
  children?: ReactNode;
};

const OrderLink = Link as unknown as ComponentType<OrderLinkProps>;

export interface InventoryListProps {
  items: CustomerStockItem[];
  loading: boolean;
  error: unknown;
}

export default function InventoryList({ items, loading, error }: InventoryListProps) {
  const { t } = useTranslation();

  if (loading) return <LoadingBlock />;
  if (error) return <ErrorBlock error={error} />;
  if (items.length === 0) {
    return <EmptyState title={t("inventory.empty")} minHeight={160} />;
  }

  return (
    <Stack spacing={1.5}>
      {items.map((item, index) => (
        <Box
          key={`${item.orderId}:${item.itemId}:${item.warehouseId}:${item.batch}:${index}`}
          sx={{ p: 1.5, border: 1, borderColor: "divider", borderRadius: 1, minWidth: 0 }}
        >
          <Stack
            direction={{ xs: "column", sm: "row" }}
            spacing={1}
            alignItems={{ xs: "flex-start", sm: "center" }}
            justifyContent="space-between"
            useFlexGap
          >
            <Typography
              variant="subtitle2"
              title={item.itemId}
              sx={{ minWidth: 0, overflowWrap: "anywhere" }}
            >
              {displayItemName(item)}
            </Typography>
            <Chip
              size="small"
              color="primary"
              variant="outlined"
              label={`${t("inventory.allocatedQuantity")}: ${item.allocatedQuantity}`}
            />
          </Stack>

          <Stack
            direction={{ xs: "column", sm: "row" }}
            spacing={{ xs: 0.5, sm: 2 }}
            useFlexGap
            flexWrap="wrap"
            sx={{ mt: 1 }}
          >
            <Typography
              variant="caption"
              color="text.secondary"
              title={item.warehouseId}
              sx={{ overflowWrap: "anywhere" }}
            >
              {t("inventory.warehouse")}: {shortId(item.warehouseId)}
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
              {t("inventory.batch")}: {displayBatch(item.batch)}
            </Typography>
          </Stack>

          <Typography variant="caption" component="div" sx={{ mt: 1 }}>
            <MuiLink
              component={OrderLink}
              to="/orders/$orderId"
              params={{ orderId: item.orderId }}
              title={item.orderId}
              sx={{ overflowWrap: "anywhere" }}
            >
              {t("inventory.orderLink", { id: shortId(item.orderId) })}
            </MuiLink>
          </Typography>
        </Box>
      ))}
    </Stack>
  );
}
