import { useRef, useState, type FocusEvent } from "react";
import {
  Alert,
  Button,
  Card,
  CardContent,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  Snackbar,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { formatDateTime } from "@logistics/i18n";
import { hasPermission, useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { isForbidden } from "../orders/lib.ts";
import { roleLabelKey } from "./users.ts";
import {
  beginOptimisticInviteRevoke,
  buildInviteInput,
  canRevokeInvite,
  copyText,
  createRevokeInviteGuard,
  INVITE_ROLES,
  INVITES_QUERY_KEY,
  inviteStatusColor,
  resolveInviteUrl,
  rollbackInviteRevoke,
} from "./invites.ts";

export interface InviteLinkBannerProps {
  email: string;
  url: string;
  onClose: () => void;
  onCopyResult?: (copied: boolean) => void;
}

/** Shows the non-production invitation link with a copy action. */
export function InviteLinkBanner({ email, url, onClose, onCopyResult }: InviteLinkBannerProps) {
  const { t } = useTranslation();
  return (
    <Alert severity="info" onClose={onClose}>
      <Stack spacing={1}>
        <Typography variant="body2">{t("settings.invites.linkHint", { email })}</Typography>
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
          <TextField
            size="small"
            label={t("settings.invites.linkLabel")}
            value={url}
            slotProps={{
              htmlInput: {
                readOnly: true,
                onFocus: (event: FocusEvent<HTMLInputElement>) => event.currentTarget.select(),
              },
            }}
            sx={{ flexGrow: 1 }}
          />
          <Button
            size="small"
            variant="outlined"
            onClick={async () => {
              const copied = await copyText(url);
              onCopyResult?.(copied);
            }}
          >
            {t("settings.invites.copyLink")}
          </Button>
        </Stack>
      </Stack>
    </Alert>
  );
}

/** Invitation management for platform admins; lives under the settings page. */
export default function InvitationsPanel() {
  const { t, i18n } = useTranslation();
  const { api, principal } = useAuth();
  const queryClient = useQueryClient();
  const isAdmin = hasPermission(principal, "platform:admin");

  const [createOpen, setCreateOpen] = useState(false);
  const [emailInput, setEmailInput] = useState("");
  const [selectedRoles, setSelectedRoles] = useState<string[]>([]);
  const [attempted, setAttempted] = useState(false);
  const [created, setCreated] = useState<{ email: string; inviteUrl: string } | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const revokeGuard = useRef(createRevokeInviteGuard()).current;

  const invites = useQuery({
    queryKey: INVITES_QUERY_KEY,
    queryFn: () => api.platform.listInvites(),
    enabled: isAdmin,
  });

  const create = useMutation({
    mutationFn: (input: { email: string; roles: string[] }) => api.platform.createInvite(input),
    onSuccess: async (invite) => {
      setCreateOpen(false);
      setCreated(
        invite.inviteUrl ? { email: invite.email, inviteUrl: invite.inviteUrl } : null,
      );
      setNotice("settings.invites.createdNotice");
      await queryClient.invalidateQueries({ queryKey: INVITES_QUERY_KEY });
    },
  });

  const revoke = useMutation({
    mutationFn: (id: string) => api.platform.revokeInvite(id),
    onMutate: (id: string) => beginOptimisticInviteRevoke(queryClient, id),
    onError: (_error, _id, context) => {
      // Restore the snapshot; the error hint stays visible until the next try.
      rollbackInviteRevoke(queryClient, context?.previous);
    },
    onSuccess: () => {
      setNotice("settings.invites.revokedNotice");
    },
    onSettled: async (_data, _error, id) => {
      revokeGuard.finish(id);
      setRevokingId((current) => (current === id ? null : current));
      await queryClient.invalidateQueries({ queryKey: INVITES_QUERY_KEY });
    },
  });

  function handleRevoke(id: string) {
    if (!revokeGuard.tryStart(id)) return;
    setRevokingId(id);
    revoke.reset();
    revoke.mutate(id);
  }

  if (!isAdmin) return null;

  const rows = invites.data?.items ?? [];
  const validation = buildInviteInput({ email: emailInput, roles: selectedRoles });
  const draftErrors = validation.errors;

  function openCreate() {
    create.reset();
    setEmailInput("");
    setSelectedRoles([]);
    setAttempted(false);
    setCreateOpen(true);
  }

  function toggleRole(role: string) {
    setSelectedRoles((current) =>
      current.includes(role) ? current.filter((value) => value !== role) : [...current, role],
    );
  }

  const origin = typeof window === "undefined" ? "" : window.location.origin;

  return (
    <>
      <Card>
        <CardContent>
          <Stack spacing={2}>
            <Stack
              direction={{ xs: "column", sm: "row" }}
              spacing={1}
              justifyContent="space-between"
              alignItems={{ xs: "flex-start", sm: "center" }}
            >
              <Stack>
                <Typography variant="h6">{t("settings.invites.title")}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {t("settings.invites.subtitle")}
                </Typography>
              </Stack>
              <Button variant="contained" size="small" onClick={openCreate}>
                {t("settings.invites.new")}
              </Button>
            </Stack>

            {created ? (
              <InviteLinkBanner
                email={created.email}
                url={resolveInviteUrl(created.inviteUrl, origin)}
                onClose={() => setCreated(null)}
                onCopyResult={(copied) =>
                  setNotice(copied ? "settings.invites.linkCopied" : "settings.invites.copyFailed")
                }
              />
            ) : null}

            {revoke.isError ? <ErrorBlock error={revoke.error} /> : null}

            {invites.isError ? (
              isForbidden(invites.error) ? (
                <Alert severity="warning">{t("common.noPermission")}</Alert>
              ) : (
                <ErrorBlock error={invites.error} />
              )
            ) : invites.isLoading ? (
              <LoadingBlock height={120} />
            ) : rows.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {t("settings.invites.empty")}
              </Typography>
            ) : (
              <Stack divider={<Divider />} spacing={1.5}>
                {rows.map((invite) => {
                  const revokingRow = revokingId === invite.id;
                  return (
                  <Stack
                    key={invite.id}
                    direction={{ xs: "column", md: "row" }}
                    spacing={1}
                    justifyContent="space-between"
                    alignItems={{ xs: "flex-start", md: "center" }}
                  >
                    <Stack spacing={0.5} sx={{ minWidth: 0 }}>
                      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>
                          {invite.email}
                        </Typography>
                        <Chip
                          size="small"
                          color={inviteStatusColor(invite.status)}
                          label={t(`settings.invites.status.${invite.status}`)}
                        />
                        {invite.roles.map((role) => (
                          <Chip
                            key={role}
                            size="small"
                            variant="outlined"
                            label={t(roleLabelKey(role), { defaultValue: role })}
                          />
                        ))}
                      </Stack>
                      <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
                        <Typography variant="caption" color="text.secondary">
                          {t("settings.invites.expires")}:{" "}
                          {formatDateTime(invite.expiresAt, { locale: i18n.language })}
                        </Typography>
                        {invite.acceptedAt ? (
                          <Typography variant="caption" color="text.secondary">
                            {t("settings.invites.accepted")}:{" "}
                            {formatDateTime(invite.acceptedAt, { locale: i18n.language })}
                          </Typography>
                        ) : null}
                      </Stack>
                    </Stack>
                    {canRevokeInvite(invite) || revokingRow ? (
                      <Button
                        size="small"
                        color="error"
                        disabled={revoke.isPending || revokingRow}
                        aria-busy={revokingRow || undefined}
                        onClick={() => handleRevoke(invite.id)}
                      >
                        {t("settings.invites.revoke")}
                      </Button>
                    ) : null}
                  </Stack>
                  );
                })}
              </Stack>
            )}
          </Stack>
        </CardContent>
      </Card>

      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>{t("settings.invites.dialogTitle")}</DialogTitle>
        <DialogContent>
          <Stack spacing={1.5} sx={{ mt: 1 }}>
            <TextField
              label={t("settings.invites.email")}
              type="email"
              value={emailInput}
              onChange={(event) => setEmailInput(event.target.value)}
              error={attempted && draftErrors.email}
              helperText={attempted && draftErrors.email ? t("settings.invites.emailInvalid") : undefined}
              slotProps={{ htmlInput: { maxLength: 200 } }}
              required
              fullWidth
            />
            <Typography variant="subtitle2">{t("settings.invites.roles")}</Typography>
            <Stack spacing={0.5}>
              {INVITE_ROLES.map((role) => (
                <FormControlLabel
                  key={role}
                  control={
                    <Checkbox
                      checked={selectedRoles.includes(role)}
                      onChange={() => toggleRole(role)}
                    />
                  }
                  label={t(roleLabelKey(role), { defaultValue: role })}
                />
              ))}
            </Stack>
            {attempted && draftErrors.roles ? (
              <Typography variant="body2" color="error">
                {t("settings.invites.rolesRequired")}
              </Typography>
            ) : null}
            {create.isError ? (
              isForbidden(create.error) ? (
                <Alert severity="warning">{t("common.noPermission")}</Alert>
              ) : (
                <ErrorBlock error={create.error} />
              )
            ) : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCreateOpen(false)} disabled={create.isPending}>
            {t("actions.cancel")}
          </Button>
          <Button
            variant="contained"
            disabled={create.isPending}
            onClick={() => {
              setAttempted(true);
              if (validation.input) create.mutate(validation.input);
            }}
          >
            {t("settings.invites.create")}
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={notice !== null}
        autoHideDuration={4000}
        onClose={() => setNotice(null)}
        message={notice ? t(notice) : ""}
      />
    </>
  );
}
