import { useState, type FormEvent } from "react";
import { Alert, Button, Link as MuiLink, Stack, TextField } from "@mui/material";
import { Link, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth.tsx";
import { passwordProblem, resetTokenFromLocation } from "../features/auth/reset.ts";
import AuthFrame from "./AuthFrame.tsx";

export default function ResetPasswordPage() {
  const { t } = useTranslation();
  const { confirmPasswordReset } = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [busy, setBusy] = useState(false);
  const resetToken = resetTokenFromLocation();

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    const problem = passwordProblem(password, confirmation);
    if (problem === "tooShort") {
      setError(t("auth.passwordTooShort"));
      return;
    }
    if (problem === "mismatch") {
      setError(t("auth.passwordMismatch"));
      return;
    }
    if (!resetToken) {
      setError(t("auth.missingResetToken"));
      return;
    }
    setBusy(true);
    try {
      await confirmPasswordReset(resetToken, password);
      setSuccess(true);
    } catch {
      setError(t("auth.resetFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame title={t("auth.resetTitle")} subtitle={t("auth.resetHint")}>
      <form onSubmit={submit}>
        <Stack spacing={2}>
          {!resetToken ? <Alert severity="warning">{t("auth.missingResetToken")}</Alert> : null}
          {success ? <Alert severity="success">{t("auth.resetSuccess")}</Alert> : null}
          {error ? <Alert severity="error">{error}</Alert> : null}
          <TextField
            label={t("auth.newPassword")}
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoFocus
            autoComplete="new-password"
            required
            fullWidth
            disabled={success}
          />
          <TextField
            label={t("auth.confirmPassword")}
            type="password"
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
            autoComplete="new-password"
            required
            fullWidth
            disabled={success}
          />
          {success ? (
            <Button
              variant="contained"
              size="large"
              onClick={() => void navigate({ to: "/login", search: {}, replace: true })}
            >
              {t("auth.backToLogin")}
            </Button>
          ) : (
            <Button type="submit" variant="contained" size="large" disabled={busy || !resetToken}>
              {t("auth.resetPassword")}
            </Button>
          )}
          <MuiLink component={Link} to="/login" variant="body2">
            {t("auth.backToLogin")}
          </MuiLink>
        </Stack>
      </form>
    </AuthFrame>
  );
}
