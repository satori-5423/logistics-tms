import { useEffect, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  Snackbar,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { Customer } from "@logistics/contracts";
import { hasPermission, useAuth } from "../../auth.tsx";
import { LoadingBlock } from "../../components.tsx";
import {
  contactFormFrom,
  EMPTY_CONTACT_FORM,
  toCreateContactInput,
  toUpdateContactInput,
  validateContactForm,
  type ContactFormState,
  type CustomerContact,
} from "./contacts.ts";
import { isForbidden } from "./errors.ts";
import MdmErrorAlert from "./MdmErrorAlert.tsx";

export interface CustomerContactsDialogProps {
  customer: Customer | null;
  onClose: () => void;
}

export default function CustomerContactsDialog({ customer, onClose }: CustomerContactsDialogProps) {
  const { t } = useTranslation();
  const { api, principal } = useAuth();
  const queryClient = useQueryClient();
  const canWrite = hasPermission(principal, "mdm:write");

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<CustomerContact | null>(null);
  const [form, setForm] = useState<ContactFormState>(EMPTY_CONTACT_FORM);
  const [formError, setFormError] = useState<"name" | "email" | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CustomerContact | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const customerId = customer?.id;

  useEffect(() => {
    setFormOpen(false);
    setEditing(null);
    setForm(EMPTY_CONTACT_FORM);
    setFormError(null);
    setDeleteTarget(null);
  }, [customerId]);

  const contacts = useQuery({
    queryKey: ["customer-contacts", customerId],
    queryFn: () => api.mdm.listCustomerContacts(customerId!),
    enabled: Boolean(customerId),
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["customer-contacts", customerId] });

  const save = useMutation({
    mutationFn: async () => {
      if (!customerId) throw new Error("customer is required");
      return editing
        ? api.mdm.updateCustomerContact(customerId, editing.id, toUpdateContactInput(form))
        : api.mdm.createCustomerContact(customerId, toCreateContactInput(form));
    },
    onSuccess: async () => {
      setNotice(editing ? "mdm.contacts.updated" : "mdm.contacts.created");
      setFormOpen(false);
      setEditing(null);
      setForm(EMPTY_CONTACT_FORM);
      setFormError(null);
      await refresh();
    },
  });

  const setPrimary = useMutation({
    mutationFn: async (contact: CustomerContact) => {
      if (!customerId) throw new Error("customer is required");
      return api.mdm.updateCustomerContact(customerId, contact.id, { isPrimary: true });
    },
    onSuccess: async () => {
      setNotice("mdm.contacts.primarySet");
      await refresh();
    },
  });

  const remove = useMutation({
    mutationFn: async (contact: CustomerContact) => {
      if (!customerId) throw new Error("customer is required");
      return api.mdm.deleteCustomerContact(customerId, contact.id);
    },
    onSuccess: async () => {
      setDeleteTarget(null);
      setNotice("mdm.contacts.deleted");
      await refresh();
    },
  });

  function startCreate() {
    save.reset();
    setEditing(null);
    setForm(EMPTY_CONTACT_FORM);
    setFormError(null);
    setFormOpen(true);
  }

  function startEdit(contact: CustomerContact) {
    save.reset();
    setEditing(contact);
    setForm(contactFormFrom(contact));
    setFormError(null);
    setFormOpen(true);
  }

  function closeForm() {
    setFormOpen(false);
    setEditing(null);
    setForm(EMPTY_CONTACT_FORM);
    setFormError(null);
    save.reset();
  }

  function submitForm() {
    const error = validateContactForm(form);
    setFormError(error);
    if (error) return;
    save.mutate();
  }

  const items = contacts.data?.items ?? [];

  return (
    <>
      <Dialog open={customer !== null} onClose={onClose} fullWidth maxWidth="sm">
        <DialogTitle>
          {customer ? t("mdm.contacts.title", { customer: customer.name }) : t("mdm.contacts.header")}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {contacts.isError ? (
              isForbidden(contacts.error) ? (
                <Alert severity="warning">{t("common.noPermission")}</Alert>
              ) : (
                <MdmErrorAlert error={contacts.error} />
              )
            ) : null}

            {canWrite ? (
              <Stack direction="row" justifyContent="flex-end">
                <Button variant="contained" size="small" onClick={startCreate} disabled={formOpen}>
                  {t("mdm.contacts.add")}
                </Button>
              </Stack>
            ) : null}

            {formOpen ? (
              <Stack spacing={1.5} sx={{ p: 2, border: 1, borderColor: "divider", borderRadius: 1 }}>
                <Typography variant="subtitle2">
                  {editing ? t("mdm.contacts.editTitle") : t("mdm.contacts.newTitle")}
                </Typography>
                <TextField
                  label={t("mdm.contacts.name")}
                  value={form.name}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                  error={formError === "name"}
                  helperText={formError === "name" ? t("mdm.contacts.requiredName") : undefined}
                  required
                  fullWidth
                />
                <Stack direction="row" spacing={1.5}>
                  <TextField
                    label={t("mdm.contacts.role")}
                    value={form.title}
                    onChange={(event) => setForm({ ...form, title: event.target.value })}
                    fullWidth
                  />
                  <TextField
                    label={t("mdm.contacts.phone")}
                    value={form.phone}
                    onChange={(event) => setForm({ ...form, phone: event.target.value })}
                    fullWidth
                  />
                </Stack>
                <TextField
                  label={t("mdm.contacts.email")}
                  value={form.email}
                  onChange={(event) => setForm({ ...form, email: event.target.value })}
                  error={formError === "email"}
                  helperText={formError === "email" ? t("mdm.contacts.invalidEmail") : undefined}
                  fullWidth
                />
                <FormControlLabel
                  control={
                    <Checkbox
                      checked={form.isPrimary}
                      onChange={(event) => setForm({ ...form, isPrimary: event.target.checked })}
                    />
                  }
                  label={t("mdm.contacts.isPrimary")}
                />
                {save.isError ? <MdmErrorAlert error={save.error} /> : null}
                <Stack direction="row" spacing={1} justifyContent="flex-end">
                  <Button size="small" onClick={closeForm}>
                    {t("actions.cancel")}
                  </Button>
                  <Button size="small" variant="contained" disabled={save.isPending} onClick={submitForm}>
                    {t("mdm.contacts.save")}
                  </Button>
                </Stack>
              </Stack>
            ) : null}

            {contacts.isLoading ? (
              <LoadingBlock height={120} />
            ) : contacts.isError ? null : items.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {t("mdm.contacts.empty")}
              </Typography>
            ) : (
              <Stack divider={<Divider />} spacing={1}>
                {items.map((contact) => (
                  <Stack key={contact.id} direction="row" justifyContent="space-between" alignItems="flex-start">
                    <Box>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <Typography variant="subtitle2">{contact.name}</Typography>
                        {contact.isPrimary ? (
                          <Chip size="small" color="primary" label={t("mdm.contacts.primary")} />
                        ) : null}
                      </Stack>
                      {contact.title ? <Typography variant="body2">{contact.title}</Typography> : null}
                      <Typography variant="body2" color="text.secondary">
                        {contact.email ?? "-"}
                        {contact.phone ? ` / ${contact.phone}` : ""}
                      </Typography>
                    </Box>
                    {canWrite ? (
                      <Stack direction="row" spacing={0.5}>
                        {!contact.isPrimary ? (
                          <Button
                            size="small"
                            disabled={setPrimary.isPending}
                            onClick={() => setPrimary.mutate(contact)}
                          >
                            {t("mdm.contacts.setPrimary")}
                          </Button>
                        ) : null}
                        <Button size="small" onClick={() => startEdit(contact)}>
                          {t("mdm.contacts.edit")}
                        </Button>
                        <Button size="small" color="error" onClick={() => setDeleteTarget(contact)}>
                          {t("mdm.contacts.delete")}
                        </Button>
                      </Stack>
                    ) : null}
                  </Stack>
                ))}
              </Stack>
            )}

            {setPrimary.isError ? <MdmErrorAlert error={setPrimary.error} /> : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>{t("actions.cancel")}</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={deleteTarget !== null} onClose={() => setDeleteTarget(null)} fullWidth maxWidth="xs">
        <DialogTitle>{t("mdm.contacts.deleteTitle")}</DialogTitle>
        <DialogContent>
          <Stack spacing={1}>
            <Typography>
              {deleteTarget ? t("mdm.contacts.deleteBody", { name: deleteTarget.name }) : null}
            </Typography>
            {remove.isError ? <MdmErrorAlert error={remove.error} /> : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteTarget(null)}>{t("actions.cancel")}</Button>
          <Button
            color="error"
            variant="contained"
            disabled={remove.isPending}
            onClick={() => {
              if (deleteTarget) remove.mutate(deleteTarget);
            }}
          >
            {t("mdm.contacts.deleteConfirm")}
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={notice !== null}
        autoHideDuration={4000}
        onClose={() => setNotice(null)}
        message={notice ? t(notice) : ""}
      />
    </>
  );
}
