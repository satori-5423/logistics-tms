import { useState, type FormEvent } from "react";
import { Alert, Button, Link as MuiLink, Stack, TextField, Typography } from "@mui/material";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth.tsx";
import { resetTokenFromLocation } from "../features/auth/reset.ts";
import { loginErrorKey } from "../features/auth/login-error.ts";
import AuthFrame from "./AuthFrame.tsx";
import ResetPasswordPage from "./ResetPasswordPage.tsx";

export default function LoginPage() {
  const { t } = useTranslation();
  const { login } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (resetTokenFromLocation()) return <ResetPasswordPage />;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(username, password);
    } catch (value) {
      setError(t(loginErrorKey(value)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame title={t("app.customerPortal")} subtitle={t("auth.loginTitle")}>
      <form onSubmit={submit}>
        <Stack spacing={2}>
          <TextField
            label={t("auth.username")}
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            autoFocus
            autoComplete="username"
            required
            fullWidth
          />
          <TextField
            label={t("auth.password")}
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
            required
            fullWidth
          />
          {error ? <Alert severity="error">{error}</Alert> : null}
          <Button type="submit" variant="contained" size="large" disabled={busy}>
            {t("actions.login")}
          </Button>
          <Stack direction="row" justifyContent="space-between">
            <MuiLink component={Link} to="/forgot-password" variant="body2">
              {t("auth.forgotPassword")}
            </MuiLink>
            <MuiLink component={Link} to="/track" variant="body2">
              {t("tracking.publicLink")}
            </MuiLink>
          </Stack>
          <Typography variant="body2" color="text.secondary">
            {t("auth.noAccount")}{" "}
            <MuiLink component={Link} to="/register">
              {t("actions.register")}
            </MuiLink>
          </Typography>
        </Stack>
      </form>
    </AuthFrame>
  );
}
