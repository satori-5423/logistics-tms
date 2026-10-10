import { useState } from "react";
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { GridColDef } from "@mui/x-data-grid";
import type { Customer } from "@logistics/contracts";
import { DataTable, Page } from "@logistics/ui-kit";
import { useAuth } from "../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../components.tsx";

export default function CustomersPage() {
  const { t } = useTranslation();
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [city, setCity] = useState("");
  const [contactPhone, setContactPhone] = useState("");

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

  const columns: GridColDef<Customer>[] = [
    { field: "code", headerName: t("mdm.code"), width: 150 },
    { field: "name", headerName: t("mdm.name"), flex: 1, minWidth: 200 },
    { field: "city", headerName: t("mdm.city"), width: 140 },
    { field: "contactName", headerName: t("mdm.contact"), width: 160 },
    { field: "contactPhone", headerName: t("mdm.phone"), width: 180 },
    { field: "email", headerName: t("auth.email"), width: 220 },
  ];

  return (
    <Page
      title={t("mdm.title")}
      subtitle={t("mdm.subtitle")}
      actions={
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setOpen(true)}>
          {t("mdm.newCustomer")}
        </Button>
      }
    >
      {customers.isError ? <ErrorBlock error={customers.error} /> : null}
      {customers.isLoading ? <LoadingBlock /> : <DataTable rows={customers.data?.items ?? []} columns={columns} />}

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>{t("mdm.newCustomer")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label={t("mdm.name")} value={name} onChange={(e) => setName(e.target.value)} required />
            <TextField label={t("mdm.city")} value={city} onChange={(e) => setCity(e.target.value)} />
            <TextField label={t("mdm.phone")} value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} />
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
    </Page>
  );
}
