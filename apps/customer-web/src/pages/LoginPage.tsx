import { useState, type FormEvent } from "react";
import { Alert, Box, Button, Card, CardContent, Link as MuiLink, Stack, TextField, Typography } from "@mui/material";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth.tsx";

export default function LoginPage() {
  const { t } = useTranslation();
  const { login } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(username, password);
    } catch {
      setError(t("auth.loginFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Box sx={{ minHeight: "100vh", display: "grid", placeItems: "center", bgcolor: "background.default" }}>
      <Card sx={{ width: 400 }}>
        <CardContent sx={{ p: 4 }}>
          <Typography variant="h5">{t("app.customerPortal")}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
            {t("auth.loginTitle")}
          </Typography>
          <form onSubmit={submit}>
            <Stack spacing={2}>
              <TextField label={t("auth.username")} value={username} onChange={(e) => setUsername(e.target.value)} autoFocus required />
              <TextField
                label={t("auth.password")}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              {error ? <Alert severity="error">{error}</Alert> : null}
              <Button type="submit" variant="contained" size="large" disabled={busy}>
                {t("actions.login")}
              </Button>
              <Typography variant="body2" color="text.secondary">
                {t("auth.noAccount")}{" "}
                <MuiLink component={Link} to="/register">
                  {t("actions.register")}
                </MuiLink>
              </Typography>
              <MuiLink component={Link} to="/track">
                {t("tracking.publicLink")}
              </MuiLink>
            </Stack>
          </form>
        </CardContent>
      </Card>
    </Box>
  );
}
