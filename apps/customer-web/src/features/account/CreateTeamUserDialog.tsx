import { useState, type FormEvent } from "react";
import {
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Stack,
  TextField,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import type { CustomerTeamUser } from "@logistics/api-client";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock } from "../../components.tsx";
import {
  EMPTY_TEAM_USER_FORM,
  teamUserCreateInput,
  teamUserIssues,
  teamUserIssuesValid,
  type TeamUserForm,
  type TeamUserIssues,
} from "./team-users.ts";

export interface CreateTeamUserDialogProps {
  onClose: () => void;
  onCreated: (user: CustomerTeamUser) => void;
}

const ISSUE_KEYS: Record<string, string> = {
  "username.required": "account.team.usernameRequired",
  "username.invalid": "account.team.usernameInvalid",
  "email.required": "account.team.emailRequired",
  "email.invalid": "account.team.emailInvalid",
  "password.required": "account.team.passwordRequired",
  "password.tooShort": "account.team.passwordTooShort",
  "displayName.tooLong": "account.team.displayNameTooLong",
};

export default function CreateTeamUserDialog({ onClose, onCreated }: CreateTeamUserDialogProps) {
  const { t } = useTranslation();
  const { api } = useAuth();
  const [form, setForm] = useState<TeamUserForm>(EMPTY_TEAM_USER_FORM);
  const [issues, setIssues] = useState<TeamUserIssues | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);

  function setField<Key extends keyof TeamUserForm>(field: Key, value: TeamUserForm[Key]) {
    setForm((current) => ({ ...current, [field]: value }));
    setIssues((current) => (current ? { ...current, [field]: null } : current));
  }

  function helper(field: keyof TeamUserIssues): string | undefined {
    const issue = issues?.[field];
    if (!issue) return undefined;
    return t(ISSUE_KEYS[`${field}.${issue}`] ?? "errors.validation");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const next = teamUserIssues(form);
    setIssues(next);
    if (!teamUserIssuesValid(next)) return;
    setSaving(true);
    setError(null);
    try {
      const user = await api.customer.users.create(teamUserCreateInput(form));
      onCreated(user);
    } catch (value) {
      setError(value);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onClose={saving ? undefined : onClose} maxWidth="sm" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{t("account.team.createTitle")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField
              label={t("account.team.username")}
              value={form.username}
              onChange={(event) => setField("username", event.target.value)}
              error={Boolean(issues?.username)}
              helperText={helper("username")}
              autoFocus
              required
              fullWidth
            />
            <TextField
              label={t("account.team.email")}
              type="email"
              value={form.email}
              onChange={(event) => setField("email", event.target.value)}
              error={Boolean(issues?.email)}
              helperText={helper("email")}
              required
              fullWidth
            />
            <TextField
              label={t("account.team.password")}
              type="password"
              value={form.password}
              onChange={(event) => setField("password", event.target.value)}
              error={Boolean(issues?.password)}
              helperText={helper("password")}
              autoComplete="new-password"
              required
              fullWidth
            />
            <TextField
              label={t("account.team.displayName")}
              value={form.displayName}
              onChange={(event) => setField("displayName", event.target.value)}
              error={Boolean(issues?.displayName)}
              helperText={helper("displayName")}
              fullWidth
            />
            <FormControlLabel
              control={
                <Checkbox
                  checked={form.customerAdmin}
                  onChange={(event) => setField("customerAdmin", event.target.checked)}
                />
              }
              label={t("account.team.customerAdmin")}
            />
            {error ? (
              <ErrorBlock error={error} overrides={{ CONFLICT: "account.team.createConflict" }} />
            ) : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={saving}>
            {t("actions.cancel")}
          </Button>
          <Button type="submit" variant="contained" disabled={saving}>
            {t("actions.create")}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
