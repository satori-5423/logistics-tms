import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Alert, Box, Button, Card, CardContent, Link as MuiLink, Stack, TextField, Typography } from "@mui/material";
import { Link, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ApiError } from "@logistics/api-client";
import {
  LanguageSwitcher,
  LoadingBlock,
  PASSWORD_MAX_LENGTH,
  confirmPasswordProblem,
  isRequiredText,
  isValidEmail,
  passwordProblem,
} from "@logistics/ui-kit";
import { InternalAccessDeniedError, useAuth } from "../auth.tsx";

type Translate = (key: string) => string;

const LOGIN_TEXT_MAX_LENGTH = 200;

export function loginErrorMessage(error: unknown, t: Translate): string {
  if (error instanceof InternalAccessDeniedError) return t("common.noPermission");
  if (error instanceof ApiError && error.status === 403) return t("auth.tooManyAttempts");
  return t("auth.loginFailed");
}

export interface AcceptInviteInputState {
  token: string | null;
  username: string;
  password: string;
  confirmPassword: string;
}

export function validateAcceptInviteInput(
  input: AcceptInviteInputState,
  t: Translate,
): string | null {
  if (!input.token) return t("auth.inviteLinkInvalid");
  if (
    !isRequiredText(input.username, { max: 32 }) ||
    input.username.length < 3 ||
    !/^[a-zA-Z0-9_.-]+$/.test(input.username)
  ) {
    return t("auth.inviteUsernameInvalid");
  }
  const passwordIssue = passwordProblem(input.password);
  if (passwordIssue === "tooShort") return t("auth.passwordTooShort");
  if (passwordIssue === "tooLong") return t("auth.passwordTooLong");
  if (confirmPasswordProblem(input.password, input.confirmPassword) === "mismatch") {
    return t("auth.passwordMismatch");
  }
  return null;
}

interface InviteTokenCheck {
  status: "valid" | "invalid" | "unverified";
  warning: string | null;
}

type InviteTokenStatus = "missing" | "checking" | InviteTokenCheck["status"];

interface AcceptInviteView {
  loading: boolean;
  showForm: boolean;
  canSubmit: boolean;
  error: string | null;
}

export function acceptInviteView(status: InviteTokenStatus, t: Translate): AcceptInviteView {
  if (status === "checking") {
    return { loading: true, showForm: false, canSubmit: false, error: null };
  }
  if (status === "missing" || status === "invalid") {
    return {
      loading: false,
      showForm: false,
      canSubmit: false,
      error: t("auth.inviteLinkInvalid"),
    };
  }
  return { loading: false, showForm: true, canSubmit: true, error: null };
}

export async function checkInviteToken(
  validate: () => Promise<{ valid: boolean }>,
  t: Translate,
): Promise<InviteTokenCheck> {
  try {
    const result = await validate();
    return result.valid
      ? { status: "valid", warning: null }
      : { status: "invalid", warning: null };
  } catch (cause) {
    return { status: "unverified", warning: acceptInviteErrorMessage(cause, t) };
  }
}

export function acceptInviteErrorMessage(error: unknown, t: Translate): string {
  if (error instanceof ApiError) {
    if (error.status === 403 || error.status === 429) return t("auth.tooManyAttempts");
    if (error.status === 409 || error.code === "CONFLICT") return t("auth.inviteConflict");
    if (error.code === "VALIDATION_FAILED") return t("auth.inviteInvalid");
  }
  return t("auth.acceptInviteFailed");
}

function resetTokenFromLocation(): string | null {
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  return params.get("resetToken") ?? params.get("token");
}

function inviteTokenFromLocation(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("token");
}

function AuthFrame({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <Box sx={{ minHeight: "100vh", display: "grid", placeItems: "center", bgcolor: "background.default" }}>
      <Card sx={{ width: 400, maxWidth: "calc(100vw - 32px)" }}>
        <CardContent sx={{ p: 4 }}>
          <Stack
            direction="row"
            spacing={2}
            alignItems="flex-start"
            justifyContent="space-between"
            sx={{ mb: 3 }}
          >
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="h5" gutterBottom>
                {title}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {subtitle}
              </Typography>
            </Box>
            <LanguageSwitcher />
          </Stack>
          {children}
        </CardContent>
      </Card>
    </Box>
  );
}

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
    setError(null);
    if (
      !isRequiredText(username, { max: LOGIN_TEXT_MAX_LENGTH }) ||
      !isRequiredText(password, { max: PASSWORD_MAX_LENGTH })
    ) {
      setError(t("auth.loginFailed"));
      return;
    }
    setBusy(true);
    try {
      await login(username.trim(), password);
    } catch (error) {
      setError(loginErrorMessage(error, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame title={t("app.name")} subtitle={t("auth.loginTitle")}>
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
          <MuiLink component={Link} to="/forgot-password" variant="body2">
            {t("auth.forgotPassword")}
          </MuiLink>
        </Stack>
      </form>
    </AuthFrame>
  );
}

export function ForgotPasswordPage() {
  const { t } = useTranslation();
  const { requestPasswordReset } = useAuth();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    const normalizedEmail = email.trim();
    if (!isValidEmail(normalizedEmail)) {
      setError(t("auth.emailInvalid"));
      return;
    }
    setBusy(true);
    try {
      await requestPasswordReset(normalizedEmail);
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

export function ResetPasswordPage() {
  const { t } = useTranslation();
  const { confirmPasswordReset } = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [busy, setBusy] = useState(false);
  const resetToken = resetTokenFromLocation();

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    const passwordIssue = passwordProblem(password);
    if (passwordIssue === "tooShort") {
      setError(t("auth.passwordTooShort"));
      return;
    }
    if (passwordIssue === "tooLong") {
      setError(t("auth.passwordTooLong"));
      return;
    }
    if (confirmPasswordProblem(password, confirmPassword) === "mismatch") {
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
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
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

export function AcceptInvitePage() {
  const { t } = useTranslation();
  const { api } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [busy, setBusy] = useState(false);
  const token = inviteTokenFromLocation();
  const [inviteStatus, setInviteStatus] = useState<InviteTokenStatus>(
    token ? "checking" : "missing",
  );
  const [inviteWarning, setInviteWarning] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      setInviteStatus("missing");
      setInviteWarning(null);
      setError(null);
      return;
    }
    let cancelled = false;
    setInviteStatus("checking");
    setInviteWarning(null);
    setError(null);
    void checkInviteToken(() => api.auth.validateInvite(token), t).then((result) => {
      if (cancelled) return;
      setInviteStatus(result.status);
      setInviteWarning(result.warning);
    });
    return () => {
      cancelled = true;
    };
  }, [api, t, token]);

  const view = acceptInviteView(inviteStatus, t);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setInviteWarning(null);
    if (!view.canSubmit) {
      if (view.error) setError(view.error);
      return;
    }
    const validation = validateAcceptInviteInput(
      { token, username, password, confirmPassword },
      t,
    );
    if (validation) {
      setError(validation);
      return;
    }
    if (!token) return;
    setBusy(true);
    try {
      await api.auth.acceptInvite({ token, username, password });
      setSuccess(true);
    } catch (cause) {
      setError(acceptInviteErrorMessage(cause, t));
    } finally {
      setBusy(false);
    }
  }

  if (view.loading) {
    return (
      <AuthFrame title={t("auth.acceptInviteTitle")} subtitle={t("auth.acceptInviteHint")}>
        <LoadingBlock height={160} />
      </AuthFrame>
    );
  }

  if (!view.showForm) {
    return (
      <AuthFrame title={t("auth.acceptInviteTitle")} subtitle={t("auth.acceptInviteHint")}>
        <Stack spacing={2}>
          <Alert severity="error">{view.error}</Alert>
          <MuiLink component={Link} to="/login" variant="body2">
            {t("auth.backToLogin")}
          </MuiLink>
        </Stack>
      </AuthFrame>
    );
  }

  return (
    <AuthFrame title={t("auth.acceptInviteTitle")} subtitle={t("auth.acceptInviteHint")}>
      <form onSubmit={submit}>
        <Stack spacing={2}>
          {inviteWarning ? <Alert severity="warning">{inviteWarning}</Alert> : null}
          {success ? <Alert severity="success">{t("auth.acceptInviteSuccess")}</Alert> : null}
          {error ? <Alert severity="error">{error}</Alert> : null}
          <TextField
            label={t("auth.username")}
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            autoFocus
            autoComplete="username"
            required
            fullWidth
            disabled={success}
          />
          <TextField
            label={t("auth.newPassword")}
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="new-password"
            required
            fullWidth
            disabled={success}
          />
          <TextField
            label={t("auth.confirmPassword")}
            type="password"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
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
            <Button type="submit" variant="contained" size="large" disabled={busy}>
              {t("auth.acceptInviteSubmit")}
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
