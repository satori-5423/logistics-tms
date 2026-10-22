import { useState, type FormEvent } from "react";
import { Alert, Button, Link as MuiLink, Stack, TextField, Typography } from "@mui/material";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth.tsx";
import { formatApiError } from "../features/errors/messages.ts";
import AuthFrame from "./AuthFrame.tsx";

export default function RegisterPage() {
  const { t } = useTranslation();
  const { register } = useAuth();
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (password.length < 8) {
      setError(t("auth.passwordTooShort"));
      return;
    }
    setBusy(true);
    try {
      await register({ username, email, password });
    } catch (value) {
      setError(
        formatApiError(value, (key) => t(key), {
          CONFLICT: "auth.registerConflict",
          VALIDATION_FAILED: "auth.registerValidation",
        }),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame title={t("auth.registerTitle")} subtitle={t("auth.registerHint")}>
      <form onSubmit={submit}>
        <Stack spacing={2}>
          <TextField
            label={t("auth.username")}
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            autoComplete="username"
            required
            autoFocus
            fullWidth
          />
          <TextField
            label={t("auth.email")}
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoComplete="email"
            required
            fullWidth
          />
          <TextField
            label={t("auth.password")}
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="new-password"
            required
            fullWidth
            helperText={t("auth.passwordTooShort")}
          />
          {error ? <Alert severity="error">{error}</Alert> : null}
          <Button type="submit" variant="contained" size="large" disabled={busy}>
            {t("actions.register")}
          </Button>
          <Typography variant="body2" color="text.secondary">
            {t("auth.haveAccount")}{" "}
            <MuiLink component={Link} to="/login">
              {t("actions.login")}
            </MuiLink>
          </Typography>
        </Stack>
      </form>
    </AuthFrame>
  );
}
