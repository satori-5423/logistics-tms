import { useRef, useState } from "react";
import {
  Alert,
  AlertTitle,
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
import type {
  DuplicateCustomer,
  DuplicateCustomerGroup,
} from "@logistics/api-client";
import { hasPermission, useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { isForbidden } from "./errors.ts";
import MdmErrorAlert from "./MdmErrorAlert.tsx";
import {
  createMergeGuard,
  defaultMergeSelection,
  duplicateGroupId,
  DUPLICATES_QUERY_KEY,
  mergePayload,
  mergeReferences,
  refreshAfterCustomerMerge,
  updateMergeSelection,
  type MergePayload,
  type MergeSelection,
  type SelectionSlot,
} from "./duplicates.ts";

/** Renders 409 reference conflicts, 403 and generic errors for a merge attempt. */
export function MergeErrorView({ error }: { error: unknown }) {
  const { t } = useTranslation();
  if (!error) return null;
  const references = mergeReferences(error);
  if (references.length > 0) {
    return (
      <Alert severity="error">
        <AlertTitle>{t("mdm.duplicates.conflictTitle")}</AlertTitle>
        <Stack spacing={0.75}>
          <Typography variant="body2">{t("mdm.duplicates.conflictHint")}</Typography>
          <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
            {references.map((reference) => (
              <Chip
                key={reference}
                size="small"
                color="error"
                variant="outlined"
                label={t(`mdm.duplicates.references.${reference}`, { defaultValue: reference })}
              />
            ))}
          </Stack>
        </Stack>
      </Alert>
    );
  }
  if (isForbidden(error)) {
    return <Alert severity="warning">{t("common.noPermission")}</Alert>;
  }
  return <MdmErrorAlert error={error} />;
}

interface ConfirmState {
  groupId: string;
  source: DuplicateCustomer;
  target: DuplicateCustomer;
  payload: MergePayload;
}

interface MergeVariables {
  payload: MergePayload;
  groupId: string;
}

function customerLine(customer: DuplicateCustomer): string {
  return `${customer.code} - ${customer.name}`;
}

/** Detects duplicate customers and merges unreferenced sources into a target. */
export default function DuplicatesPanel() {
  const { t } = useTranslation();
  const { api, principal } = useAuth();
  const queryClient = useQueryClient();
  const canWrite = hasPermission(principal, "mdm:write");
  const guard = useRef(createMergeGuard()).current;

  const [selections, setSelections] = useState<Record<string, MergeSelection>>({});
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [notice, setNotice] = useState<{ key: string; name: string } | null>(null);

  const duplicates = useQuery({
    queryKey: DUPLICATES_QUERY_KEY,
    queryFn: () => api.mdm.duplicateCustomers(),
  });

  const merge = useMutation({
    mutationFn: (variables: MergeVariables) =>
      api.mdm.mergeCustomer(
        variables.payload.sourceCustomerId,
        variables.payload.targetCustomerId,
      ),
    onSuccess: async (target, variables) => {
      setConfirm(null);
      setSelections((current) => {
        if (!(variables.groupId in current)) return current;
        const next = { ...current };
        delete next[variables.groupId];
        return next;
      });
      setNotice({ key: "mdm.duplicates.mergedNotice", name: target.name });
      await refreshAfterCustomerMerge(queryClient);
    },
    onSettled: () => {
      guard.finish();
    },
  });

  const groups = duplicates.data?.items ?? [];

  function selectionFor(group: DuplicateCustomerGroup): MergeSelection | null {
    return selections[duplicateGroupId(group)] ?? defaultMergeSelection(group);
  }

  function changeSelection(
    group: DuplicateCustomerGroup,
    current: MergeSelection | null,
    slot: SelectionSlot,
    customerId: string,
  ) {
    if (!current) return;
    const groupId = duplicateGroupId(group);
    setSelections((all) => ({
      ...all,
      [groupId]: updateMergeSelection(current, slot, customerId),
    }));
  }

  function openConfirm(group: DuplicateCustomerGroup, selection: MergeSelection | null) {
    const payload = mergePayload(selection);
    if (!selection || !payload) return;
    const source = group.customers.find((customer) => customer.id === selection.sourceId);
    const target = group.customers.find((customer) => customer.id === selection.targetId);
    if (!source || !target) return;
    merge.reset();
    setConfirm({ groupId: duplicateGroupId(group), source, target, payload });
  }

  function submitMerge() {
    if (!confirm || !canWrite) return;
    if (!guard.tryStart()) return;
    merge.mutate({ payload: confirm.payload, groupId: confirm.groupId });
  }

  return (
    <>
      <Stack spacing={2}>
        <Typography variant="body2" color="text.secondary">
          {t("mdm.duplicates.hint")}
        </Typography>

        {duplicates.isError ? (
          isForbidden(duplicates.error) ? (
            <Alert severity="warning">{t("common.noPermission")}</Alert>
          ) : (
            <ErrorBlock error={duplicates.error} />
          )
        ) : duplicates.isLoading ? (
          <LoadingBlock />
        ) : groups.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            {t("mdm.duplicates.empty")}
          </Typography>
        ) : (
          groups.map((group) => {
            const groupId = duplicateGroupId(group);
            const selection = selectionFor(group);
            const payload = mergePayload(selection);
            return (
              <Card key={groupId}>
                <CardContent>
                  <Stack spacing={1.5}>
                    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                      <Chip
                        size="small"
                        variant="outlined"
                        color="info"
                        label={t(`mdm.duplicates.matchType.${group.matchType}`)}
                      />
                      <Typography variant="body2" sx={{ fontFamily: "monospace", wordBreak: "break-all" }}>
                        {group.key}
                      </Typography>
                    </Stack>

                    <Stack divider={<Divider />} spacing={1}>
                      {group.customers.map((customer) => (
                        <Stack
                          key={customer.id}
                          direction={{ xs: "column", sm: "row" }}
                          spacing={1}
                          justifyContent="space-between"
                          alignItems={{ xs: "flex-start", sm: "center" }}
                        >
                          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                            <Typography variant="body2" sx={{ fontFamily: "monospace" }}>
                              {customer.code}
                            </Typography>
                            <Typography variant="body2" sx={{ fontWeight: 600 }}>
                              {customer.name}
                            </Typography>
                          </Stack>
                          <Stack direction={{ xs: "column", sm: "row" }} spacing={{ xs: 0.25, sm: 2 }}>
                            <Typography variant="caption" color="text.secondary">
                              {t("auth.email")}: {customer.email ?? "-"}
                            </Typography>
                            <Typography variant="caption" color="text.secondary">
                              {t("mdm.phone")}: {customer.phone ?? "-"}
                            </Typography>
                          </Stack>
                        </Stack>
                      ))}
                    </Stack>

                    {selection ? (
                      <Stack spacing={1}>
                        <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
                          <TextField
                            select
                            size="small"
                            label={t("mdm.duplicates.source")}
                            value={selection.sourceId}
                            onChange={(event) =>
                              changeSelection(group, selection, "source", event.target.value)
                            }
                            disabled={!canWrite}
                            sx={{ flexGrow: 1 }}
                          >
                            {group.customers.map((customer) => (
                              <MenuItem key={customer.id} value={customer.id}>
                                {customerLine(customer)}
                              </MenuItem>
                            ))}
                          </TextField>
                          <TextField
                            select
                            size="small"
                            label={t("mdm.duplicates.target")}
                            value={selection.targetId}
                            onChange={(event) =>
                              changeSelection(group, selection, "target", event.target.value)
                            }
                            disabled={!canWrite}
                            sx={{ flexGrow: 1 }}
                          >
                            {group.customers.map((customer) => (
                              <MenuItem key={customer.id} value={customer.id}>
                                {customerLine(customer)}
                              </MenuItem>
                            ))}
                          </TextField>
                        </Stack>
                        <Stack
                          direction={{ xs: "column", sm: "row" }}
                          spacing={1}
                          justifyContent="space-between"
                          alignItems={{ xs: "flex-start", sm: "center" }}
                        >
                          {!canWrite ? (
                            <Typography variant="caption" color="text.secondary">
                              {t("mdm.duplicates.readOnly")}
                            </Typography>
                          ) : (
                            <span />
                          )}
                          <Button
                            size="small"
                            color="error"
                            variant="contained"
                            disabled={!canWrite || !payload || merge.isPending}
                            onClick={() => openConfirm(group, selection)}
                          >
                            {t("mdm.duplicates.merge")}
                          </Button>
                        </Stack>
                      </Stack>
                    ) : null}
                  </Stack>
                </CardContent>
              </Card>
            );
          })
        )}
      </Stack>

      <Dialog
        open={confirm !== null}
        onClose={() => {
          if (!merge.isPending) setConfirm(null);
        }}
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle>{t("mdm.duplicates.confirmTitle")}</DialogTitle>
        <DialogContent>
          <Stack spacing={1.5} sx={{ mt: 1 }}>
            <Typography variant="body2">
              {confirm
                ? t("mdm.duplicates.confirmBody", {
                    source: confirm.source.name,
                    target: confirm.target.name,
                  })
                : null}
            </Typography>
            {confirm ? (
              <Stack spacing={0.5}>
                <Typography variant="caption" color="text.secondary">
                  {t("mdm.duplicates.confirmDeleteLabel")}: {customerLine(confirm.source)}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {t("mdm.duplicates.confirmKeepLabel")}: {customerLine(confirm.target)}
                </Typography>
              </Stack>
            ) : null}
            <Typography variant="caption" color="text.secondary">
              {t("mdm.duplicates.confirmWarning")}
            </Typography>
            <MergeErrorView error={merge.isError ? merge.error : null} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button
            onClick={() => setConfirm(null)}
            disabled={merge.isPending}
          >
            {t("actions.cancel")}
          </Button>
          <Button
            color="error"
            variant="contained"
            disabled={merge.isPending}
            onClick={submitMerge}
          >
            {t("mdm.duplicates.confirmAction")}
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={notice !== null}
        autoHideDuration={4000}
        onClose={() => setNotice(null)}
        message={notice ? t(notice.key, { name: notice.name }) : ""}
      />
    </>
  );
}
