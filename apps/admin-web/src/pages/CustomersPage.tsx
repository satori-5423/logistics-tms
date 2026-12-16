import { useState } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Tab,
  Tabs,
  TextField,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { GridColDef } from "@mui/x-data-grid";
import type { Customer } from "@logistics/contracts";
import { DataTable, Page } from "@logistics/ui-kit";
import { hasPermission, useAuth } from "../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../components.tsx";
import CarrierRatesPanel from "../features/mdm/CarrierRatesPanel.tsx";
import { orderCustomerColumns } from "../features/mdm/columns.ts";
import CustomerContactsDialog from "../features/mdm/CustomerContactsDialog.tsx";
import DuplicatesPanel from "../features/mdm/DuplicatesPanel.tsx";
import ItemsPanel from "../features/mdm/ItemsPanel.tsx";
import MdmExportMenu from "../features/mdm/MdmExportMenu.tsx";
import MdmImportMenu from "../features/mdm/MdmImportMenu.tsx";
import PendingAccountsPanel from "../features/mdm/PendingAccountsPanel.tsx";
import { visibleMdmTabs, type MdmTab } from "../features/mdm/tabs.ts";
import { isForbidden } from "../features/orders/lib.ts";

export default function CustomersPage() {
  const { t } = useTranslation();
  const { api, principal } = useAuth();
  const queryClient = useQueryClient();
  const theme = useTheme();
  const compact = useMediaQuery(theme.breakpoints.down("sm"));
  const [tab, setTab] = useState<MdmTab>("customers");
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [city, setCity] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [contactsTarget, setContactsTarget] = useState<Customer | null>(null);

  const customers = useQuery({ queryKey: ["customers"], queryFn: () => api.mdm.listCustomers() });
  const create = useMutation({
    mutationFn: () =>
      api.mdm.createCustomer({
        name,
        ...(city ? { city } : {}),
        ...(contactPhone ? { contactPhone } : {}),
      }),
    onSuccess: async () => {
      setOpen(false);
      setName("");
      setCity("");
      setContactPhone("");
      await queryClient.invalidateQueries({ queryKey: ["customers"] });
    },
  });

  const baseColumns: GridColDef<Customer>[] = [
    { field: "code", headerName: t("mdm.code"), width: 150 },
    { field: "name", headerName: t("mdm.name"), flex: 1, minWidth: 200 },
    { field: "city", headerName: t("mdm.city"), width: 140 },
    { field: "contactName", headerName: t("mdm.contact"), width: 160 },
    { field: "contactPhone", headerName: t("mdm.phone"), width: 180 },
    { field: "email", headerName: t("auth.email"), width: 220 },
  ];
  const contactsColumn: GridColDef<Customer> = {
    field: "actions",
    headerName: t("mdm.contacts.header"),
    width: 120,
    sortable: false,
    renderCell: (params) => (
      <Button size="small" onClick={() => setContactsTarget(params.row)}>
        {t("mdm.contacts.open")}
      </Button>
    ),
  };
  const columns = orderCustomerColumns(baseColumns, contactsColumn, compact);

  const itemsTab = tab === "items";
  const ratesTab = tab === "rates";
  const accountsTab = tab === "accounts";
  const duplicatesTab = tab === "duplicates";
  const canAdmin = hasPermission(principal, "platform:admin");
  const heading: Record<MdmTab, { title: string; subtitle: string }> = {
    customers: { title: t("mdm.title"), subtitle: t("mdm.subtitle") },
    items: { title: t("mdm.items.title"), subtitle: t("mdm.items.subtitle") },
    rates: { title: t("mdm.rates.title"), subtitle: t("mdm.rates.subtitle") },
    duplicates: { title: t("mdm.duplicates.title"), subtitle: t("mdm.duplicates.subtitle") },
    accounts: { title: t("mdm.accounts.title"), subtitle: t("mdm.accounts.subtitle") },
  };

  return (
    <Page
      title={heading[tab].title}
      subtitle={heading[tab].subtitle}
      actions={
        accountsTab || duplicatesTab ? null : (
          <Stack direction="row" spacing={1}>
            <MdmImportMenu />
            <MdmExportMenu />
            {tab === "customers" ? (
              <Button
                variant="contained"
                startIcon={<AddIcon />}
                disabled={customers.isError}
                onClick={() => setOpen(true)}
              >
                {t("mdm.newCustomer")}
              </Button>
            ) : null}
          </Stack>
        )
      }
    >
      <Tabs value={tab} onChange={(_event, value: MdmTab) => setTab(value)} sx={{ borderBottom: 1, borderColor: "divider" }}>
        {visibleMdmTabs(canAdmin).map((value) => (
          <Tab key={value} value={value} label={t(`mdm.tabs.${value}`)} />
        ))}
      </Tabs>

      {accountsTab && canAdmin ? (
        <PendingAccountsPanel />
      ) : duplicatesTab ? (
        <DuplicatesPanel />
      ) : itemsTab ? (
        <ItemsPanel />
      ) : ratesTab ? (
        <CarrierRatesPanel />
      ) : (
        <>
          {customers.isError ? (
            isForbidden(customers.error) ? (
              <Alert severity="warning">{t("common.noPermission")}</Alert>
            ) : (
              <ErrorBlock error={customers.error} />
            )
          ) : customers.isLoading ? (
            <LoadingBlock />
          ) : (
            <DataTable rows={customers.data?.items ?? []} columns={columns} />
          )}

          <CustomerContactsDialog customer={contactsTarget} onClose={() => setContactsTarget(null)} />

          <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="sm">
            <DialogTitle>{t("mdm.newCustomer")}</DialogTitle>
            <DialogContent>
              <Stack spacing={2} sx={{ mt: 1 }}>
                <TextField label={t("mdm.name")} value={name} onChange={(e) => setName(e.target.value)} required />
                <TextField label={t("mdm.city")} value={city} onChange={(e) => setCity(e.target.value)} />
                <TextField
                  label={t("mdm.phone")}
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                />
                {create.isError ? <ErrorBlock error={create.error} /> : null}
              </Stack>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setOpen(false)}>{t("actions.cancel")}</Button>
              <Button variant="contained" disabled={!name || create.isPending} onClick={() => create.mutate()}>
                {t("actions.save")}
              </Button>
            </DialogActions>
          </Dialog>
        </>
      )}
    </Page>
  );
}
