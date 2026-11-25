import type { ReactNode } from "react";
import { Box, Button, Card, Stack, Typography } from "@mui/material";
import Inventory2Icon from "@mui/icons-material/Inventory2";
import LocalShippingIcon from "@mui/icons-material/LocalShipping";
import PaymentsIcon from "@mui/icons-material/Payments";
import ReceiptLongIcon from "@mui/icons-material/ReceiptLong";
import RefreshIcon from "@mui/icons-material/Refresh";
import type { GridColDef } from "@mui/x-data-grid";
import type { Order } from "@logistics/contracts";
import DataTable from "./DataTable.tsx";
import EmptyState from "./EmptyState.tsx";
import MetricCard from "./MetricCard.tsx";
import Page from "./Page.tsx";
import StatusChip from "./StatusChip.tsx";
import type { DashboardSummary } from "./dashboard.ts";

export interface DashboardLabels {
  title: string;
  subtitle: string;
  refresh: string;
  orders: string;
  activeWaybills: string;
  availableStock: string;
  charges: string;
  recentOrders: string;
  recentOrdersHint: string;
  noOrders: string;
  noOrdersDescription: string;
  noAccess: string;
  viewAll: string;
  reference: string;
  customer: string;
  status: string;
  createdAt: string;
}

export interface DashboardProps {
  labels: DashboardLabels;
  summary: DashboardSummary;
  locale: string;
  loading?: boolean;
  canViewOrders: boolean;
  error?: ReactNode;
  /** Optional content rendered inside the page, above the KPI grid. */
  children?: ReactNode;
  onRefresh?: () => void;
  onViewAll?: () => void;
  onOpenOrder?: (order: Order) => void;
}

export default function Dashboard({
  labels,
  summary,
  locale,
  loading = false,
  canViewOrders,
  error,
  children,
  onRefresh,
  onViewAll,
  onOpenOrder,
}: DashboardProps) {
  const numberFormat = new Intl.NumberFormat(locale);

  const columns: GridColDef<Order>[] = [
    { field: "reference", headerName: labels.reference, width: 170 },
    { field: "customerName", headerName: labels.customer, flex: 1, minWidth: 180 },
    {
      field: "status",
      headerName: labels.status,
      width: 140,
      renderCell: (params) => <StatusChip status={params.row.status} />,
    },
    {
      field: "createdAt",
      headerName: labels.createdAt,
      width: 200,
      valueGetter: (_value, row) => new Date(row.createdAt).toLocaleString(locale),
    },
  ];

  return (
    <Page
      title={labels.title}
      subtitle={labels.subtitle}
      actions={
        <Button variant="outlined" startIcon={<RefreshIcon />} onClick={onRefresh}>
          {labels.refresh}
        </Button>
      }
    >
      {error}
      {children}

      <Box
        sx={{
          display: "grid",
          gap: 2,
          gridTemplateColumns: {
            xs: "minmax(0, 1fr)",
            sm: "repeat(2, minmax(0, 1fr))",
            lg: "repeat(4, minmax(0, 1fr))",
          },
        }}
      >
        <MetricCard
          label={labels.orders}
          value={numberFormat.format(summary.orderTotal)}
          icon={<ReceiptLongIcon />}
          loading={loading}
        />
        <MetricCard
          label={labels.activeWaybills}
          value={numberFormat.format(summary.activeWaybills)}
          icon={<LocalShippingIcon />}
          loading={loading}
        />
        <MetricCard
          label={labels.availableStock}
          value={numberFormat.format(summary.availableStock)}
          icon={<Inventory2Icon />}
          loading={loading}
        />
        <MetricCard
          label={labels.charges}
          value={numberFormat.format(summary.chargeCount)}
          icon={<PaymentsIcon />}
          loading={loading}
        />
      </Box>

      <Box>
        <Stack
          direction={{ xs: "column", sm: "row" }}
          spacing={1}
          alignItems={{ xs: "flex-start", sm: "center" }}
          justifyContent="space-between"
          sx={{ mb: 1.5 }}
        >
          <Box>
            <Typography variant="h6">{labels.recentOrders}</Typography>
            <Typography variant="body2" color="text.secondary">
              {labels.recentOrdersHint}
            </Typography>
          </Box>
          <Button size="small" onClick={onViewAll} disabled={!canViewOrders}>
            {labels.viewAll}
          </Button>
        </Stack>
        {!canViewOrders ? (
          <Card>
            <EmptyState title={labels.noAccess} />
          </Card>
        ) : !loading && summary.recentOrders.length === 0 ? (
          <Card>
            <EmptyState title={labels.noOrders} description={labels.noOrdersDescription} />
          </Card>
        ) : (
          <DataTable
            rows={summary.recentOrders}
            columns={columns}
            loading={loading}
            height={420}
            onRowClick={onOpenOrder}
          />
        )}
      </Box>
    </Page>
  );
}
