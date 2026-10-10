import { useState, type FormEvent } from "react";
import { Alert, Box, Button, Card, CardContent, Link as MuiLink, Stack, TextField, Typography } from "@mui/material";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth.tsx";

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
    setBusy(true);
    setError(null);
    try {
      await register({ username, email, password });
    } catch (value) {
      setError(value instanceof Error && value.message ? value.message : t("auth.registerFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Box sx={{ minHeight: "100vh", display: "grid", placeItems: "center", bgcolor: "background.default" }}>
      <Card sx={{ width: 430 }}>
        <CardContent sx={{ p: 4 }}>
          <Typography variant="h5" gutterBottom>
            {t("auth.registerTitle")}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
            {t("auth.registerHint")}
          </Typography>
          <form onSubmit={submit}>
            <Stack spacing={2}>
              <TextField label={t("auth.username")} value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus />
              <TextField label={t("auth.email")} type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
              <TextField
                label={t("auth.password")}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                helperText="min. 8 characters"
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
        </CardContent>
      </Card>
    </Box>
  );
}
