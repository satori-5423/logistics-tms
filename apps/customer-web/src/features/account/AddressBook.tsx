import { useState } from "react";
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Typography,
} from "@mui/material";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@logistics/ui-kit";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import AddressFormDialog from "./AddressFormDialog.tsx";
import {
  EMPTY_ADDRESS_FORM,
  addressCreateInput,
  addressToForm,
  addressUpdateInput,
  type AddressForm,
  type CustomerAddress,
} from "./address.ts";

type Editing = { mode: "create" } | { mode: "edit"; address: CustomerAddress } | null;

export default function AddressBook() {
  const { t } = useTranslation();
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<Editing>(null);
  const [deleting, setDeleting] = useState<CustomerAddress | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const addresses = useQuery({
    queryKey: ["customer-addresses"],
    queryFn: () => api.customer.addresses.list(),
  });

  function startCreate() {
    setError(null);
    setSuccess(null);
    setEditing({ mode: "create" });
  }

  function startEdit(address: CustomerAddress) {
    setError(null);
    setSuccess(null);
    setEditing({ mode: "edit", address });
  }

  async function save(form: AddressForm) {
    if (!editing) return;
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      if (editing.mode === "edit") {
        await api.customer.addresses.update(editing.address.id, addressUpdateInput(form));
      } else {
        await api.customer.addresses.create(addressCreateInput(form));
      }
      await queryClient.invalidateQueries({ queryKey: ["customer-addresses"] });
      setEditing(null);
      setSuccess("account.addressSaved");
    } catch (value) {
      setError(value);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!deleting) return;
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      await api.customer.addresses.remove(deleting.id);
      await queryClient.invalidateQueries({ queryKey: ["customer-addresses"] });
      setDeleting(null);
      setSuccess("account.addressDeleted");
    } catch (value) {
      setError(value);
    } finally {
      setSaving(false);
    }
  }

  const items = addresses.data?.items ?? [];

  return (
    <Card>
      <CardContent>
        <Stack direction="row" alignItems="flex-start" spacing={2} sx={{ mb: 2 }}>
          <Box sx={{ flexGrow: 1 }}>
            <Typography variant="subtitle1">{t("account.addressBookTitle")}</Typography>
            <Typography variant="body2" color="text.secondary">
              {t("account.addressBookHint")}
            </Typography>
          </Box>
          <Button variant="outlined" size="small" onClick={startCreate}>
            {t("account.addAddress")}
          </Button>
        </Stack>

        {success ? (
          <Alert severity="success" sx={{ mb: 2 }}>
            {t(success)}
          </Alert>
        ) : null}
        {error && !editing && !deleting ? (
          <Box sx={{ mb: 2 }}>
            <ErrorBlock error={error} />
          </Box>
        ) : null}

        {addresses.isLoading ? (
          <LoadingBlock height={140} />
        ) : addresses.isError ? (
          <ErrorBlock error={addresses.error} />
        ) : items.length === 0 ? (
          <EmptyState title={t("account.addressEmpty")} minHeight={120} />
        ) : (
          <Stack spacing={1}>
            {items.map((address) => (
              <Box
                key={address.id}
                sx={{ p: 1.5, border: 1, borderColor: "divider", borderRadius: 1 }}
              >
                <Stack
                  direction={{ xs: "column", sm: "row" }}
                  spacing={1}
                  alignItems={{ xs: "flex-start", sm: "center" }}
                  flexWrap="wrap"
                  useFlexGap
                >
                  <Box sx={{ flexGrow: 1, minWidth: 200 }}>
                    <Typography variant="subtitle2">{address.label}</Typography>
                    <Typography variant="body2">
                      {address.line1}
                      {address.line2 ? `, ${address.line2}` : ""}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {[address.city, address.postalCode, address.country].filter(Boolean).join(", ")}
                    </Typography>
                    {address.latitude !== null && address.longitude !== null ? (
                      <Typography variant="caption" color="text.secondary">
                        {address.latitude}, {address.longitude}
                      </Typography>
                    ) : null}
                  </Box>
                  <Stack direction="row" spacing={1}>
                    <Button size="small" onClick={() => startEdit(address)}>
                      {t("account.editAddress")}
                    </Button>
                    <Button size="small" color="error" onClick={() => setDeleting(address)}>
                      {t("account.deleteAddress")}
                    </Button>
                  </Stack>
                </Stack>
              </Box>
            ))}
          </Stack>
        )}
      </CardContent>

      {editing ? (
        <AddressFormDialog
          title={editing.mode === "edit" ? t("account.editAddress") : t("account.addAddress")}
          initial={editing.mode === "edit" ? addressToForm(editing.address) : EMPTY_ADDRESS_FORM}
          saving={saving}
          error={error}
          onSubmit={(form) => void save(form)}
          onClose={() => setEditing(null)}
        />
      ) : null}

      <Dialog open={deleting !== null} onClose={saving ? undefined : () => setDeleting(null)}>
        <DialogTitle>{t("account.confirmDeleteTitle")}</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            {t("account.confirmDeleteBody", { label: deleting?.label ?? "" })}
          </Typography>
          {error ? (
            <Box sx={{ mt: 2 }}>
              <ErrorBlock error={error} />
            </Box>
          ) : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleting(null)} disabled={saving}>
            {t("actions.cancel")}
          </Button>
          <Button color="error" variant="contained" onClick={() => void remove()} disabled={saving}>
            {t("account.deleteAddress")}
          </Button>
        </DialogActions>
      </Dialog>
    </Card>
  );
}
