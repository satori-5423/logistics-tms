import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  MenuItem,
  Snackbar,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { ChangeRequest } from "@logistics/api-client";
import { formatDateTime } from "@logistics/i18n";
import { hasPermission, useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { isForbidden } from "../orders/lib.ts";
import {
  buildRejectNoteInput,
  canReviewChangeRequest,
  changeEntries,
  CHANGE_REQUEST_FILTERS,
  changeRequestStatusColor,
  handleRejectEscape,
  listChangeRequestsQuery,
  REJECT_NOTE_MAX,
  shouldCloseRejectDialog,
  userLabel,
  type ChangeRequestStatusFilter,
} from "./changeRequests.ts";

function ErrorHint({ error }: { error: unknown }) {
  const { t } = useTranslation();
  if (isForbidden(error)) {
    return <Alert severity="warning">{t("common.noPermission")}</Alert>;
  }
  return <ErrorBlock error={error} />;
}

/** Master data change requests awaiting platform admin review. */
export default function ChangeRequestsPanel() {
  const { t, i18n } = useTranslation();
  const { api, principal } = useAuth();
  const queryClient = useQueryClient();
  const isAdmin = hasPermission(principal, "platform:admin");

  const [statusFilter, setStatusFilter] = useState<ChangeRequestStatusFilter>("all");
  const [rejectTarget, setRejectTarget] = useState<ChangeRequest | null>(null);
  const [note, setNote] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  const requests = useQuery({
    queryKey: ["mdm-change-requests", statusFilter],
    queryFn: () => api.mdm.listChangeRequests(listChangeRequestsQuery(statusFilter)),
    enabled: isAdmin,
  });
  const users = useQuery({
    queryKey: ["platform-users", "change-requests"],
    queryFn: () => api.platform.listUsers(),
    enabled: isAdmin,
  });

  async function refreshRequests() {
    await queryClient.invalidateQueries({ queryKey: ["mdm-change-requests"] });
  }

  const approve = useMutation({
    mutationFn: (id: string) => api.mdm.approveChangeRequest(id),
    onSuccess: async () => {
      setNotice("settings.changeRequests.approvedNotice");
      await refreshRequests();
    },
    onError: async () => {
      // A conflict or 404 means the row is stale; refresh it next to the error.
      await refreshRequests();
    },
  });

  const reject = useMutation({
    mutationFn: (input: { id: string; note: string }) => {
      const validation = buildRejectNoteInput(input.note);
      if (!validation.input) throw new Error("reject note is too long");
      return api.mdm.rejectChangeRequest(input.id, validation.input);
    },
    onSuccess: async () => {
      setRejectTarget(null);
      setNotice("settings.changeRequests.rejectedNotice");
      await refreshRequests();
    },
    onError: async () => {
      await refreshRequests();
    },
  });

  const rejecting = rejectTarget !== null;

  useEffect(() => {
    if (!rejecting) return;
    function onKeyDown(event: KeyboardEvent) {
      handleRejectEscape(event, reject.isPending, () => setRejectTarget(null));
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [rejecting, reject.isPending]);

  if (!isAdmin) return null;

  const rows = requests.data?.items ?? [];
  const usernames = new Map((users.data?.items ?? []).map((user) => [user.id, user.username]));
  const noteValidation = buildRejectNoteInput(note);
  const busy = approve.isPending || reject.isPending;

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
                <Typography variant="h6">{t("settings.changeRequests.title")}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {t("settings.changeRequests.subtitle")}
                </Typography>
              </Stack>
              <TextField
                select
                size="small"
                label={t("settings.changeRequests.filterLabel")}
                value={statusFilter}
                onChange={(event) =>
                  setStatusFilter(event.target.value as ChangeRequestStatusFilter)
                }
                sx={{ minWidth: 180 }}
              >
                {CHANGE_REQUEST_FILTERS.map((value) => (
                  <MenuItem key={value} value={value}>
                    {t(`settings.changeRequests.filter.${value}`)}
                  </MenuItem>
                ))}
              </TextField>
            </Stack>

            {approve.isError ? <ErrorHint error={approve.error} /> : null}

            {requests.isError ? (
              <ErrorHint error={requests.error} />
            ) : requests.isLoading ? (
              <LoadingBlock height={120} />
            ) : rows.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {t("settings.changeRequests.empty")}
              </Typography>
            ) : (
              <Stack divider={<Divider />} spacing={1.5}>
                {rows.map((request) => (
                  <Stack
                    key={request.id}
                    direction={{ xs: "column", md: "row" }}
                    spacing={1}
                    justifyContent="space-between"
                    alignItems={{ xs: "flex-start", md: "center" }}
                  >
                    <Stack spacing={0.75} sx={{ minWidth: 0, flexGrow: 1 }}>
                      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                        <Chip
                          size="small"
                          variant="outlined"
                          label={t(`settings.changeRequests.entity.${request.entityType}`)}
                        />
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          sx={{ fontFamily: "monospace", wordBreak: "break-all" }}
                        >
                          {request.entityId}
                        </Typography>
                        <Chip
                          size="small"
                          color={changeRequestStatusColor(request.status)}
                          label={t(`settings.changeRequests.status.${request.status}`)}
                        />
                      </Stack>

                      <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
                        <Typography variant="caption" color="text.secondary">
                          {t("settings.changeRequests.proposedBy")}:{" "}
                          {userLabel(request.proposedBy, usernames)}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {t("settings.changeRequests.createdAt")}:{" "}
                          {formatDateTime(request.createdAt, { locale: i18n.language })}
                        </Typography>
                        {request.reviewedAt ? (
                          <Typography variant="caption" color="text.secondary">
                            {t("settings.changeRequests.reviewedBy")}:{" "}
                            {userLabel(request.reviewedBy, usernames)}
                          </Typography>
                        ) : null}
                        {request.reviewedAt ? (
                          <Typography variant="caption" color="text.secondary">
                            {t("settings.changeRequests.reviewedAt")}:{" "}
                            {formatDateTime(request.reviewedAt, { locale: i18n.language })}
                          </Typography>
                        ) : null}
                      </Stack>
                      {request.reviewNote ? (
                        <Typography variant="caption" color="text.secondary" sx={{ wordBreak: "break-word" }}>
                          {t("settings.changeRequests.reviewNote")}: {request.reviewNote}
                        </Typography>
                      ) : null}

                      <Stack spacing={0.25}>
                        {changeEntries(request.changes).map((entry) => (
                          <Stack
                            key={entry.key}
                            direction="row"
                            spacing={1}
                            flexWrap="wrap"
                            useFlexGap
                          >
                            <Typography variant="caption" color="text.secondary">
                              {t(`settings.changeRequests.fields.${entry.key}`, {
                                defaultValue: entry.key,
                              })}
                              :
                            </Typography>
                            <Typography variant="body2" sx={{ wordBreak: "break-word" }}>
                              {entry.value}
                            </Typography>
                          </Stack>
                        ))}
                      </Stack>
                    </Stack>

                    {canReviewChangeRequest(request) ? (
                      <Stack direction="row" spacing={1}>
                        <Button
                          size="small"
                          variant="contained"
                          disabled={busy}
                          onClick={() => {
                            approve.reset();
                            approve.mutate(request.id);
                          }}
                        >
                          {t("settings.changeRequests.approve")}
                        </Button>
                        <Button
                          size="small"
                          color="error"
                          variant="outlined"
                          disabled={busy}
                          onClick={() => {
                            reject.reset();
                            setNote("");
                            setRejectTarget(request);
                          }}
                        >
                          {t("settings.changeRequests.reject")}
                        </Button>
                      </Stack>
                    ) : null}
                  </Stack>
                ))}
              </Stack>
            )}
          </Stack>
        </CardContent>
      </Card>

      <Dialog
        open={rejecting}
        onClose={(_event, reason) => {
          if (shouldCloseRejectDialog(reason, reject.isPending)) setRejectTarget(null);
        }}
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle>{t("settings.changeRequests.rejectTitle")}</DialogTitle>
        <DialogContent>
          <Stack spacing={1.5} sx={{ mt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {t("settings.changeRequests.rejectHint")}
            </Typography>
            <TextField
              label={t("settings.changeRequests.rejectNote")}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              multiline
              minRows={3}
              error={!noteValidation.valid}
              helperText={
                noteValidation.valid
                  ? t("settings.changeRequests.rejectNoteHint", { max: REJECT_NOTE_MAX })
                  : t("settings.changeRequests.rejectNoteTooLong", { max: REJECT_NOTE_MAX })
              }
              slotProps={{ htmlInput: { maxLength: REJECT_NOTE_MAX } }}
              fullWidth
            />
            {reject.isError ? <ErrorHint error={reject.error} /> : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button
            onClick={() => {
              if (shouldCloseRejectDialog("cancel", reject.isPending)) setRejectTarget(null);
            }}
            disabled={reject.isPending}
          >
            {t("actions.cancel")}
          </Button>
          <Button
            variant="contained"
            color="error"
            disabled={!noteValidation.valid || reject.isPending}
            onClick={() => {
              if (rejectTarget) reject.mutate({ id: rejectTarget.id, note });
            }}
          >
            {t("settings.changeRequests.rejectSubmit")}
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
