import { useEffect, useState } from "react";
import { Alert, Button, Card, CardContent, MenuItem, Snackbar, Stack, TextField, Typography } from "@mui/material";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { SUPPORTED_LANGUAGES } from "@logistics/i18n";
import { TimezoneSelect } from "@logistics/ui-kit";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { isForbidden } from "../orders/lib.ts";
import ChangeRequestsPanel from "./ChangeRequestsPanel.tsx";
import InvitationsPanel from "./InvitationsPanel.tsx";
import UserRolesPanel from "./UserRolesPanel.tsx";
import {
  BRAND_NAME_MAX,
  buildTenantUpdate,
  isTenantFormValid,
  LOGO_URL_MAX,
  SUPPORT_NOTE_MAX,
  tenantBrandingErrors,
  tenantFormFrom,
  type TenantFormState,
} from "./tenant.ts";

const CURRENCIES = ["CNY", "USD", "EUR", "JPY"] as const;

const EMPTY_FORM: TenantFormState = {
  name: "",
  timezone: "",
  currency: "CNY",
  locale: "en",
  brandName: "",
  logoUrl: "",
  primaryColor: "",
  supportNote: "",
};

/** Tenant profile and system defaults; only platform admins can reach it. */
export default function TenantSettingsPanel() {
  const { t } = useTranslation();
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const tenant = useQuery({ queryKey: ["tenant"], queryFn: () => api.platform.tenant() });
  const [form, setForm] = useState<TenantFormState>(() =>
    tenant.data ? tenantFormFrom(tenant.data) : EMPTY_FORM,
  );
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (tenant.data) setForm(tenantFormFrom(tenant.data));
  }, [tenant.data?.id]);

  const save = useMutation({
    mutationFn: () => {
      const update = tenant.data ? buildTenantUpdate(tenant.data, form) : null;
      if (!update) throw new Error("tenant update is incomplete");
      return api.platform.updateTenant(update);
    },
    onSuccess: async (updated) => {
      setForm(tenantFormFrom(updated));
      setNotice("settings.saved");
      await queryClient.invalidateQueries({ queryKey: ["tenant"] });
    },
  });

  if (tenant.isError) {
    return isForbidden(tenant.error) ? (
      <Alert severity="warning">{t("common.noPermission")}</Alert>
    ) : (
      <ErrorBlock error={tenant.error} />
    );
  }
  if (tenant.isLoading || !tenant.data) return <LoadingBlock />;

  const update = buildTenantUpdate(tenant.data, form);
  const brandingErrors = tenantBrandingErrors(form);
  const logoUrlError = brandingErrors.logoUrl
    ? form.logoUrl.trim().length > LOGO_URL_MAX
      ? t("settings.logoUrlTooLong", { max: LOGO_URL_MAX })
      : t("settings.logoUrlInvalid")
    : undefined;

  return (
    <>
      <Card>
        <CardContent>
          <Stack spacing={2}>
            <Stack>
              <Typography variant="h6">{t("settings.title")}</Typography>
              <Typography variant="body2" color="text.secondary">
                {t("settings.subtitle")}
              </Typography>
            </Stack>
            <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
              <TextField
                label={t("settings.tenantName")}
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
                error={form.name.trim() === ""}
                helperText={form.name.trim() === "" ? t("settings.nameRequired") : undefined}
                required
                fullWidth
              />
              <TextField label={t("settings.slug")} value={tenant.data.slug} disabled fullWidth />
            </Stack>
            <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
              <TimezoneSelect
                value={form.timezone}
                onChange={(timezone) => setForm({ ...form, timezone })}
                label={t("settings.timezone")}
                fullWidth
              />
              <TextField
                select
                label={t("settings.currency")}
                value={form.currency}
                onChange={(event) => setForm({ ...form, currency: event.target.value })}
                fullWidth
              >
                {CURRENCIES.map((currency) => (
                  <MenuItem key={currency} value={currency}>
                    {currency}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                select
                label={t("settings.locale")}
                value={form.locale}
                onChange={(event) => setForm({ ...form, locale: event.target.value })}
                fullWidth
              >
                {SUPPORTED_LANGUAGES.map((language) => (
                  <MenuItem key={language.code} value={language.code}>
                    {language.label}
                  </MenuItem>
                ))}
              </TextField>
            </Stack>
            <Stack spacing={1}>
              <Typography variant="subtitle2">{t("settings.brandingTitle")}</Typography>
              <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
                <TextField
                  label={t("settings.brandName")}
                  value={form.brandName}
                  onChange={(event) => setForm({ ...form, brandName: event.target.value })}
                  error={brandingErrors.brandName}
                  helperText={
                    brandingErrors.brandName
                      ? t("settings.brandNameTooLong", { max: BRAND_NAME_MAX })
                      : undefined
                  }
                  fullWidth
                  sx={{ flexGrow: 1 }}
                />
                <TextField
                  label={t("settings.primaryColor")}
                  value={form.primaryColor}
                  onChange={(event) => setForm({ ...form, primaryColor: event.target.value })}
                  placeholder="#1565C0"
                  error={brandingErrors.primaryColor}
                  helperText={
                    brandingErrors.primaryColor
                      ? t("settings.primaryColorInvalid")
                      : t("settings.primaryColorHint")
                  }
                  sx={{ width: { xs: "100%", sm: 260 }, flexShrink: 0 }}
                />
              </Stack>
              <TextField
                label={t("settings.logoUrl")}
                value={form.logoUrl}
                onChange={(event) => setForm({ ...form, logoUrl: event.target.value })}
                error={brandingErrors.logoUrl}
                helperText={logoUrlError ?? t("settings.logoUrlHint")}
                fullWidth
              />
              <TextField
                label={t("settings.supportNote")}
                value={form.supportNote}
                onChange={(event) => setForm({ ...form, supportNote: event.target.value })}
                multiline
                minRows={2}
                error={brandingErrors.supportNote}
                helperText={
                  brandingErrors.supportNote
                    ? t("settings.supportNoteTooLong", { max: SUPPORT_NOTE_MAX })
                    : t("settings.supportNoteHint")
                }
                fullWidth
              />
            </Stack>
            {save.isError ? <ErrorBlock error={save.error} /> : null}
            <Stack direction="row" justifyContent="flex-end">
              <Button
                variant="contained"
                disabled={!update || !isTenantFormValid(form) || save.isPending}
                onClick={() => save.mutate()}
              >
                {t("settings.save")}
              </Button>
            </Stack>
          </Stack>
        </CardContent>
      </Card>

      <InvitationsPanel />
      <ChangeRequestsPanel />
      <UserRolesPanel />

      <Snackbar
        open={notice !== null}
        autoHideDuration={4000}
        onClose={() => setNotice(null)}
        message={notice ? t(notice) : ""}
      />
    </>
  );
}
