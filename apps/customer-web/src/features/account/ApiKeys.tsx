import { useState } from "react";
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { formatDateTime } from "@logistics/i18n";
import { EmptyState } from "@logistics/ui-kit";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { apiKeyProblem, isApiKeyActive, type CustomerApiKey } from "./api-keys.ts";

interface CreatedKey {
  name: string;
  prefix: string;
  token: string;
}

export default function ApiKeys() {
  const { t, i18n } = useTranslation();
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedKey | null>(null);
  const [copied, setCopied] = useState(false);
  const [revoking, setRevoking] = useState<CustomerApiKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const keys = useQuery({
    queryKey: ["customer-api-keys"],
    queryFn: () => api.customer.apiKeys.list(),
  });

  function openCreate() {
    setName("");
    setProblem(null);
    setCreated(null);
    setCopied(false);
    setError(null);
    setSuccess(null);
    setCreateOpen(true);
  }

  function closeCreate() {
    if (busy) return;
    setCreateOpen(false);
    setName("");
    setProblem(null);
    setCreated(null);
    setError(null);
  }

  async function create() {
    const issue = apiKeyProblem(name);
    if (issue === "required") {
      setProblem(t("account.apiKeyNameRequired"));
      return;
    }
    if (issue === "tooLong") {
      setProblem(t("account.apiKeyNameTooLong"));
      return;
    }
    setProblem(null);
    setBusy(true);
    setError(null);
    try {
      const result = await api.customer.apiKeys.create({ name: name.trim() });
      setCreated({ name: result.name, prefix: result.prefix, token: result.token });
      setCopied(false);
      await queryClient.invalidateQueries({ queryKey: ["customer-api-keys"] });
    } catch (value) {
      setError(value);
    } finally {
      setBusy(false);
    }
  }

  async function copyToken() {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.token);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  async function revoke() {
    if (!revoking) return;
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      await api.customer.apiKeys.revoke(revoking.id);
      await queryClient.invalidateQueries({ queryKey: ["customer-api-keys"] });
      setRevoking(null);
      setSuccess("account.apiKeyRevokedNotice");
    } catch (value) {
      setError(value);
    } finally {
      setBusy(false);
    }
  }

  const items = keys.data?.items ?? [];

  return (
    <Card>
      <CardContent>
        <Stack direction="row" alignItems="flex-start" spacing={2} sx={{ mb: 2 }}>
          <Box sx={{ flexGrow: 1 }}>
            <Typography variant="subtitle1">{t("account.apiKeysTitle")}</Typography>
            <Typography variant="body2" color="text.secondary">
              {t("account.apiKeysHint")}
            </Typography>
          </Box>
          <Button variant="outlined" size="small" onClick={openCreate}>
            {t("account.createApiKey")}
          </Button>
        </Stack>

        {success ? (
          <Alert severity="success" sx={{ mb: 2 }}>
            {t(success)}
          </Alert>
        ) : null}
        {error && !createOpen && !revoking ? (
          <Box sx={{ mb: 2 }}>
            <ErrorBlock error={error} />
          </Box>
        ) : null}

        {keys.isLoading ? (
          <LoadingBlock height={140} />
        ) : keys.isError ? (
          <ErrorBlock error={keys.error} />
        ) : items.length === 0 ? (
          <EmptyState title={t("account.apiKeyEmpty")} minHeight={120} />
        ) : (
          <Stack spacing={1}>
            {items.map((key) => {
              const active = isApiKeyActive(key);
              return (
                <Box key={key.id} sx={{ p: 1.5, border: 1, borderColor: "divider", borderRadius: 1 }}>
                  <Stack
                    direction={{ xs: "column", sm: "row" }}
                    spacing={1}
                    alignItems={{ xs: "flex-start", sm: "center" }}
                    flexWrap="wrap"
                    useFlexGap
                  >
                    <Box sx={{ flexGrow: 1, minWidth: 200 }}>
                      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                        <Typography variant="subtitle2">{key.name}</Typography>
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          sx={{ fontFamily: "monospace" }}
                        >
                          {key.prefix}...
                        </Typography>
                        {active ? null : (
                          <Chip size="small" color="default" label={t("account.apiKeyRevoked")} />
                        )}
                      </Stack>
                      <Typography variant="caption" color="text.secondary" display="block">
                        {t("account.apiKeyCreatedAt")}:{" "}
                        {formatDateTime(key.createdAt, { locale: i18n.language })}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" display="block">
                        {t("account.apiKeyLastUsed")}:{" "}
                        {key.lastUsedAt
                          ? formatDateTime(key.lastUsedAt, { locale: i18n.language })
                          : t("account.apiKeyNeverUsed")}
                      </Typography>
                    </Box>
                    {active ? (
                      <Button color="error" size="small" onClick={() => setRevoking(key)}>
                        {t("account.revokeApiKey")}
                      </Button>
                    ) : null}
                  </Stack>
                </Box>
              );
            })}
          </Stack>
        )}
      </CardContent>

      <Dialog open={createOpen} onClose={busy ? undefined : closeCreate} maxWidth="sm" fullWidth>
        <DialogTitle>
          {created ? t("account.apiKeyCreatedTitle") : t("account.createApiKey")}
        </DialogTitle>
        <DialogContent>
          {created ? (
            <Stack spacing={2} sx={{ pt: 1 }}>
              <Alert severity="warning">{t("account.apiKeyCreatedWarning")}</Alert>
              <TextField
                label={t("account.apiKeyToken")}
                value={created.token}
                fullWidth
                multiline
                slotProps={{ input: { readOnly: true, sx: { fontFamily: "monospace" } } }}
              />
              <Button variant="outlined" onClick={() => void copyToken()}>
                {copied ? t("account.copied") : t("account.copyToken")}
              </Button>
            </Stack>
          ) : (
            <Stack spacing={2} sx={{ pt: 1 }}>
              <TextField
                label={t("account.apiKeyName")}
                value={name}
                onChange={(event) => setName(event.target.value)}
                autoFocus
                fullWidth
                required
              />
              {problem ? <Alert severity="error">{problem}</Alert> : null}
              {error ? <ErrorBlock error={error} /> : null}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          {created ? (
            <Button variant="contained" onClick={closeCreate}>
              {t("account.done")}
            </Button>
          ) : (
            <>
              <Button onClick={closeCreate} disabled={busy}>
                {t("actions.cancel")}
              </Button>
              <Button variant="contained" onClick={() => void create()} disabled={busy}>
                {t("account.createApiKey")}
              </Button>
            </>
          )}
        </DialogActions>
      </Dialog>

      <Dialog open={revoking !== null} onClose={busy ? undefined : () => setRevoking(null)}>
        <DialogTitle>{t("account.confirmRevokeTitle")}</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            {t("account.confirmRevokeBody", { name: revoking?.name ?? "" })}
          </Typography>
          {error ? (
            <Box sx={{ mt: 2 }}>
              <ErrorBlock error={error} />
            </Box>
          ) : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRevoking(null)} disabled={busy}>
            {t("actions.cancel")}
          </Button>
          <Button color="error" variant="contained" onClick={() => void revoke()} disabled={busy}>
            {t("account.revokeApiKey")}
          </Button>
        </DialogActions>
      </Dialog>
    </Card>
  );
}
