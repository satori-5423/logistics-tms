import { useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import { ErrorBlock } from "../../components.tsx";
import {
  addressProblem,
  isRequiredAddressField,
  missingAddressFields,
  type AddressForm,
  type RequiredAddressField,
} from "./address.ts";

export interface AddressFormDialogProps {
  title: string;
  initial: AddressForm;
  saving: boolean;
  error: unknown;
  onSubmit: (form: AddressForm) => void;
  onClose: () => void;
}

export default function AddressFormDialog({
  title,
  initial,
  saving,
  error,
  onSubmit,
  onClose,
}: AddressFormDialogProps) {
  const { t } = useTranslation();
  const [form, setForm] = useState<AddressForm>(initial);
  const [problem, setProblem] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<RequiredAddressField, boolean>>>({});

  function set<K extends keyof AddressForm>(field: K, value: AddressForm[K]) {
    setForm((current) => ({ ...current, [field]: value }));
    setProblem(null);
    if (isRequiredAddressField(field)) {
      setFieldErrors((current) => (current[field] ? { ...current, [field]: false } : current));
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const missing = missingAddressFields(form);
    if (missing.length > 0) {
      setProblem(null);
      setFieldErrors(Object.fromEntries(missing.map((field) => [field, true])));
      return;
    }
    const issue = addressProblem(form);
    if (issue === "latitude") {
      setProblem(t("account.addressLatitudeInvalid"));
      return;
    }
    if (issue === "longitude") {
      setProblem(t("account.addressLongitudeInvalid"));
      return;
    }
    setProblem(null);
    setFieldErrors({});
    onSubmit(form);
  }

  function fieldErrorProps(field: RequiredAddressField) {
    return fieldErrors[field]
      ? { error: true, helperText: t("account.addressRequiredField") }
      : {};
  }

  return (
    <Dialog open onClose={saving ? undefined : onClose} maxWidth="sm" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{title}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField
              label={t("account.addressLabel")}
              value={form.label}
              onChange={(event) => set("label", event.target.value)}
              required
              autoFocus
              fullWidth
              {...fieldErrorProps("label")}
            />
            <TextField
              label={t("account.addressLine1")}
              value={form.line1}
              onChange={(event) => set("line1", event.target.value)}
              required
              fullWidth
              {...fieldErrorProps("line1")}
            />
            <TextField
              label={t("account.addressLine2")}
              value={form.line2}
              onChange={(event) => set("line2", event.target.value)}
              fullWidth
            />
            <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
              <TextField
                label={t("account.addressCity")}
                value={form.city}
                onChange={(event) => set("city", event.target.value)}
                required
                fullWidth
                {...fieldErrorProps("city")}
              />
              <TextField
                label={t("account.addressPostal")}
                value={form.postalCode}
                onChange={(event) => set("postalCode", event.target.value)}
                fullWidth
              />
            </Stack>
            <TextField
              label={t("account.addressCountry")}
              value={form.country}
              onChange={(event) => set("country", event.target.value)}
              required
              fullWidth
              {...fieldErrorProps("country")}
            />
            <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
              <TextField
                label={t("account.addressLatitude")}
                value={form.latitude}
                onChange={(event) => set("latitude", event.target.value)}
                slotProps={{ htmlInput: { inputMode: "decimal" } }}
                fullWidth
              />
              <TextField
                label={t("account.addressLongitude")}
                value={form.longitude}
                onChange={(event) => set("longitude", event.target.value)}
                slotProps={{ htmlInput: { inputMode: "decimal" } }}
                fullWidth
              />
            </Stack>
            {problem ? <Alert severity="error">{problem}</Alert> : null}
            {error ? <ErrorBlock error={error} /> : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={saving}>
            {t("actions.cancel")}
          </Button>
          <Button type="submit" variant="contained" disabled={saving}>
            {t("actions.save")}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
