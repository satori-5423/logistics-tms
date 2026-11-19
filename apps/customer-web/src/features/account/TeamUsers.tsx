import { useState } from "react";
import { Alert, Box, Button, Card, CardContent, Stack, Typography } from "@mui/material";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ApiError, type CustomerTeamUser } from "@logistics/api-client";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock } from "../../components.tsx";
import CreateTeamUserDialog from "./CreateTeamUserDialog.tsx";
import TeamUserList from "./TeamUserList.tsx";

function isForbidden(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 403 || error.code === "FORBIDDEN");
}

export default function TeamUsers() {
  const { t } = useTranslation();
  const { api, principal } = useAuth();
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const users = useQuery({
    queryKey: ["customer-users"],
    queryFn: () => api.customer.users.list(),
    retry: false,
  });

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["customer-users"] });
  }

  async function toggleAdmin(user: CustomerTeamUser, value: boolean) {
    setBusyId(user.id);
    setError(null);
    setSuccess(null);
    try {
      await api.customer.users.update(user.id, { customerAdmin: value });
      await refresh();
    } catch (value) {
      setError(value);
    } finally {
      setBusyId(null);
    }
  }

  async function toggleActive(user: CustomerTeamUser, value: boolean) {
    setBusyId(user.id);
    setError(null);
    setSuccess(null);
    try {
      if (value) {
        await api.customer.users.update(user.id, { active: true });
      } else {
        await api.customer.users.deactivate(user.id);
      }
      await refresh();
    } catch (value) {
      setError(value);
    } finally {
      setBusyId(null);
    }
  }

  if (users.isLoading) return null;
  if (users.isError) {
    if (isForbidden(users.error)) return null;
    return (
      <Card>
        <CardContent>
          <ErrorBlock error={users.error} />
        </CardContent>
      </Card>
    );
  }

  const items = users.data?.items ?? [];

  return (
    <Card>
      <CardContent>
        <Stack direction="row" alignItems="flex-start" spacing={2} sx={{ mb: 2 }}>
          <Box sx={{ flexGrow: 1 }}>
            <Typography variant="subtitle1">{t("account.team.title")}</Typography>
            <Typography variant="body2" color="text.secondary">
              {t("account.team.hint")}
            </Typography>
          </Box>
          <Button variant="outlined" size="small" onClick={() => setCreating(true)}>
            {t("account.team.addUser")}
          </Button>
        </Stack>

        {success ? (
          <Alert severity="success" sx={{ mb: 2 }}>
            {t(success)}
          </Alert>
        ) : null}
        {error ? (
          <Box sx={{ mb: 2 }}>
            <ErrorBlock error={error} overrides={{ CONFLICT: "account.team.updateConflict" }} />
          </Box>
        ) : null}

        <TeamUserList
          items={items}
          busyId={busyId}
          currentUserId={principal?.userId ?? ""}
          onToggleAdmin={(user, value) => void toggleAdmin(user, value)}
          onToggleActive={(user, value) => void toggleActive(user, value)}
        />

        {creating ? (
          <CreateTeamUserDialog
            onClose={() => setCreating(false)}
            onCreated={() => {
              setCreating(false);
              setSuccess("account.team.created");
              setError(null);
              void refresh();
            }}
          />
        ) : null}
      </CardContent>
    </Card>
  );
}
