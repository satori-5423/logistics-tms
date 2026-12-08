import { useState, type FormEvent } from "react";
import { Alert, Button, Link as MuiLink, Stack, TextField } from "@mui/material";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth.tsx";
import AuthFrame from "./AuthFrame.tsx";

export default function ForgotPasswordPage() {
  const { t } = useTranslation();
  const { requestPasswordReset } = useAuth();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await requestPasswordReset(email);
      setSent(true);
    } catch {
      setError(t("auth.requestResetFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame title={t("auth.forgotTitle")} subtitle={t("auth.forgotHint")}>
      <form onSubmit={submit}>
        <Stack spacing={2}>
          <TextField
            label={t("auth.email")}
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoFocus
            autoComplete="email"
            required
            fullWidth
          />
          {sent ? <Alert severity="success">{t("auth.resetSent")}</Alert> : null}
          {error ? <Alert severity="error">{error}</Alert> : null}
          <Button type="submit" variant="contained" size="large" disabled={busy || sent}>
            {t("auth.requestReset")}
          </Button>
          <MuiLink component={Link} to="/login" variant="body2">
            {t("auth.backToLogin")}
          </MuiLink>
        </Stack>
      </form>
    </AuthFrame>
  );
}
