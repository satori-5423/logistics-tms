import { useState } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Snackbar,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { GridColDef } from "@mui/x-data-grid";
import type { PlatformUser } from "@logistics/api-client";
import { formatDateTime } from "@logistics/i18n";
import { DataTable } from "@logistics/ui-kit";
import { useAuth } from "../../auth.tsx";
import { formatRoles, PENDING_ACCOUNT_LIMIT, toPendingUsersQuery } from "./accounts.ts";
import { isForbidden } from "./errors.ts";
import MdmErrorAlert from "./MdmErrorAlert.tsx";

export default function PendingAccountsPanel() {
  const { t, i18n } = useTranslation();
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [searchInput, setSearchInput] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [bindTarget, setBindTarget] = useState<PlatformUser | null>(null);
  const [customerId, setCustomerId] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  const users = useQuery({
    queryKey: ["platform-users", { status: "pending", q: searchTerm }],
    queryFn: () => api.platform.listUsers(toPendingUsersQuery(searchTerm)),
  });
  const customers = useQuery({
    queryKey: ["customers"],
    queryFn: () => api.mdm.listCustomers(),
    enabled: bindTarget !== null,
  });

  const bind = useMutation({
    mutationFn: ({ userId, customerId: target }: { userId: string; customerId: string }) =>
      api.platform.bindCustomer(userId, { customerId: target }),
    onSuccess: async () => {
      setBindTarget(null);
      setCustomerId("");
      setNotice("mdm.accounts.bound");
      await queryClient.invalidateQueries({ queryKey: ["platform-users"] });
    },
  });

  const rows = users.data?.items ?? [];

  const columns: GridColDef<PlatformUser>[] = [
    { field: "username", headerName: t("mdm.accounts.username"), width: 180 },
    { field: "email", headerName: t("mdm.accounts.email"), flex: 1, minWidth: 220 },
    {
      field: "roles",
      headerName: t("mdm.accounts.roles"),
      width: 160,
      valueGetter: (_value, row) => formatRoles(row.roles),
    },
    {
      field: "createdAt",
      headerName: t("mdm.accounts.registeredAt"),
      width: 200,
      valueGetter: (_value, row) => formatDateTime(row.createdAt, { locale: i18n.language }),
    },
    {
      field: "actions",
      headerName: t("mdm.accounts.actions"),
      width: 160,
      sortable: false,
      renderCell: (params) => {
        const openBind = () => {
          bind.reset();
          setCustomerId("");
          setBindTarget(params.row);
        };
        return (
          <Button size="small" onClick={openBind}>
            {t("mdm.accounts.bind")}
          </Button>
        );
      },
    },
  ];

  function applySearch() {
    setSearchTerm(searchInput);
  }

  function resetSearch() {
    setSearchInput("");
    setSearchTerm("");
  }

  function closeBind() {
    setBindTarget(null);
    setCustomerId("");
    bind.reset();
  }

  return (
    <Stack spacing={2}>
      <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
        <TextField
          size="small"
          label={t("mdm.accounts.search")}
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") applySearch();
          }}
          sx={{ minWidth: 260 }}
        />
        <Button size="small" variant="contained" onClick={applySearch} disabled={searchTerm === searchInput.trim()}>
          {t("actions.search")}
        </Button>
        <Button size="small" onClick={resetSearch} disabled={!searchTerm && !searchInput}>
          {t("mdm.accounts.reset")}
        </Button>
      </Stack>

      {users.isError ? (
        isForbidden(users.error) ? (
          <Alert severity="warning">{t("common.noPermission")}</Alert>
        ) : (
          <MdmErrorAlert error={users.error} />
        )
      ) : null}
      {rows.length >= PENDING_ACCOUNT_LIMIT ? (
        <Typography variant="caption" color="text.secondary">
          {t("mdm.accounts.limitHint", { shown: rows.length })}
        </Typography>
      ) : null}

      {users.isError ? null : (
        <DataTable rows={rows} columns={columns} loading={users.isLoading || users.isFetching} />
      )}

      <Dialog open={bindTarget !== null} onClose={closeBind} fullWidth maxWidth="xs">
        <DialogTitle>{t("mdm.accounts.bindTitle")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography>
              {bindTarget ? t("mdm.accounts.bindBody", { username: bindTarget.username }) : null}
            </Typography>
            <TextField
              select
              label={t("mdm.accounts.customer")}
              value={customerId}
              onChange={(event) => setCustomerId(event.target.value)}
              helperText={
                !customers.isLoading && (customers.data?.items.length ?? 0) === 0
                  ? t("mdm.accounts.noCustomers")
                  : undefined
              }
              required
              fullWidth
            >
              {(customers.data?.items ?? []).map((customer) => (
                <MenuItem key={customer.id} value={customer.id}>
                  {customer.code} - {customer.name}
                </MenuItem>
              ))}
            </TextField>
            {bind.isError ? <MdmErrorAlert error={bind.error} /> : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={closeBind}>{t("actions.cancel")}</Button>
          <Button
            variant="contained"
            disabled={!customerId || bind.isPending}
            onClick={() => {
              if (bindTarget) bind.mutate({ userId: bindTarget.id, customerId });
            }}
          >
            {t("mdm.accounts.bindConfirm")}
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={notice !== null}
        autoHideDuration={4000}
        onClose={() => setNotice(null)}
        message={notice ? t(notice) : ""}
      />
    </Stack>
  );
}
